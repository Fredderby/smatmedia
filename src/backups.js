// Pure-Node SQL backup engine. No mysqldump; dumps only this app's tables.
import fs from 'node:fs/promises';
import path from 'node:path';

import { TABLES, CREATE_STATEMENTS } from './db.js';

const SAFE_BACKUP_NAME = /^zonal-hub-([0-9]{8}T[0-9]{6}Z)(?:-([0-9]+))?\.sql$/;

function quoteIdentifier(name) {
  return `\`${String(name).replace(/`/g, '``')}\``;
}

export function backupName(now = new Date()) {
  const stamp = now.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
  return `zonal-hub-${stamp}.sql`;
}

export function isSafeBackupName(name) {
  return typeof name === 'string' && SAFE_BACKUP_NAME.test(name);
}

export function escapeSqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (value instanceof Date) return escapeSqlLiteral(value.toISOString());
  if (Buffer.isBuffer(value)) return `X'${value.toString('hex')}'`;
  if (typeof value === 'object') return escapeSqlLiteral(JSON.stringify(value));

  const text = String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\u001a/g, '\\Z')
    .replace(/'/g, "''");
  return `'${text}'`;
}

async function nextAvailableName(dir, baseName) {
  for (let index = 0; index < 1000; index += 1) {
    const name = index === 0
      ? baseName
      : baseName.replace(/\.sql$/, `-${index}.sql`);
    try {
      await fs.access(path.join(dir, name));
    } catch {
      return name;
    }
  }
  throw new Error('Could not allocate a backup filename');
}

async function dumpTable(pool, table) {
  const [columns] = await pool.query(`SHOW COLUMNS FROM ${quoteIdentifier(table)}`);
  const [rows] = await pool.query(`SELECT * FROM ${quoteIdentifier(table)}`);
  if (rows.length === 0) return '';
  const names = columns.map((column) => column.Field);
  const columnsSql = names.map(quoteIdentifier).join(',');
  return rows.map((row) => {
    const values = names.map((name) => escapeSqlLiteral(row[name])).join(',');
    return `INSERT INTO ${quoteIdentifier(table)} (${columnsSql}) VALUES (${values});`;
  }).join('\n');
}

export async function createBackup(pool, { dir, now = new Date(), keep = 30 } = {}) {
  if (!dir) throw new Error('Backup directory is required');
  await fs.mkdir(dir, { recursive: true });

  const baseName = backupName(now);
  const name = await nextAvailableName(dir, baseName);
  const finalPath = path.join(dir, name);
  const tempPath = `${finalPath}.tmp`;

  const sections = [
    '-- Zonal Hub Membership backup',
    `-- Generated at ${now.toISOString()}`,
    'SET NAMES utf8mb4;',
    CREATE_STATEMENTS.map((statement) => `${statement};`).join('\n\n'),
  ];
  for (const table of Object.values(TABLES)) {
    const insertSql = await dumpTable(pool, table);
    if (insertSql) sections.push(insertSql);
  }
  const sql = `${sections.join('\n\n')}\n`;

  try {
    await fs.writeFile(tempPath, sql, 'utf8');
    await fs.rename(tempPath, finalPath);
  } catch (err) {
    try { await fs.unlink(tempPath); } catch { /* ignore */ }
    throw err;
  }

  await pruneBackups(dir, keep);
  const stat = await fs.stat(finalPath);
  return { name, path: finalPath, bytes: stat.size };
}

export async function listBackups(dir) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw err;
  }
  const files = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isSafeBackupName(entry.name)) continue;
    const stat = await fs.stat(path.join(dir, entry.name));
    files.push({
      name: entry.name,
      size: stat.size,
      createdAt: stat.mtime.toISOString(),
    });
  }
  return files.sort((a, b) => {
    const left = SAFE_BACKUP_NAME.exec(a.name);
    const right = SAFE_BACKUP_NAME.exec(b.name);
    const stampOrder = (right?.[1] || '').localeCompare(left?.[1] || '');
    if (stampOrder !== 0) return stampOrder;
    return Number(right?.[2] || 0) - Number(left?.[2] || 0);
  });
}

export async function pruneBackups(dir, keep = 30) {
  const limit = Math.max(1, Number.parseInt(String(keep), 10) || 30);
  const files = await listBackups(dir);
  const doomed = files.slice(limit);
  const removed = [];
  for (const file of doomed) {
    try {
      await fs.unlink(path.join(dir, file.name));
      removed.push(file.name);
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
  }
  return removed;
}

export async function readBackup(dir, name) {
  if (!isSafeBackupName(name)) throw new Error('Unsafe backup name');
  return fs.readFile(path.join(dir, name));
}

function todayPrefix(now = new Date()) {
  return backupName(now).slice(0, 'zonal-hub-YYYYMMDDT'.length);
}

export function startBackupScheduler({ pool, config, logger = console } = {}) {
  const settings = {
    dir: config?.backup?.dir || path.join(process.cwd(), 'backups'),
    keep: config?.backup?.keep || 30,
    intervalHours: config?.backup?.intervalHours || 24,
  };

  const run = async () => {
    try {
      const files = await listBackups(settings.dir);
      const prefix = todayPrefix();
      if (!files.some((file) => file.name.startsWith(prefix))) {
        await createBackup(pool, settings);
      }
    } catch (err) {
      logger.error?.('[backups] scheduled backup failed:', err && err.code ? err.code : 'error');
    }
  };

  const ready = run();
  const intervalMs = Math.max(1, settings.intervalHours) * 60 * 60 * 1000;
  const timer = setInterval(() => { void run(); }, intervalMs);
  timer.unref?.();

  return {
    stop() {
      clearInterval(timer);
    },
    ready,
  };
}
