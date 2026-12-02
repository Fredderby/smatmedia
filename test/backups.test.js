import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createPool, ensureSchema, closePool, insertMember, TABLES, tableFor } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import {
  backupName,
  createBackup,
  listBackups,
  pruneBackups,
  readBackup,
  escapeSqlLiteral,
  isSafeBackupName,
  startBackupScheduler,
} from '../src/backups.js';

const cfg = loadConfig();
let pool;
let mediaResult;
const tempDirs = [];

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zonal-hub-backup-'));
  tempDirs.push(dir);
  return dir;
}

before(async () => {
  pool = createPool(cfg.db);
  await ensureSchema(pool);
  mediaResult = await insertMember(pool, {
    member_type: 'media',
    name: "O'Brien",
    country: 'Ghana',
    region: 'Greater Accra',
    city: 'Accra',
    phone: '233240070001',
    email: 'backup.obrien@example.test',
    skills: ['Video Editing'],
    languages: [],
  });
});

after(async () => {
  if (mediaResult) {
    await pool.execute(`DELETE FROM \`${tableFor('media')}\` WHERE id = ?`, [mediaResult.id]);
    await pool.execute(
      `DELETE FROM \`${TABLES.registry}\` WHERE member_id = ? AND member_type = ?`, [mediaResult.id, 'media'],
    );
  }
  await closePool(pool);
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('escapes SQL literals safely', () => {
  assert.equal(escapeSqlLiteral(null), 'NULL');
  assert.equal(escapeSqlLiteral(42), '42');
  assert.equal(escapeSqlLiteral("O'Brien"), "'O''Brien'");
  assert.equal(escapeSqlLiteral('a\\b'), "'a\\\\b'");
  assert.equal(escapeSqlLiteral(new Date('2026-12-02T14:30:00.000Z')), "'2026-12-02T14:30:00.000Z'");
  assert.equal(escapeSqlLiteral({ a: 1 }), "'{\"a\":1}'");
});

test('builds safe UTC backup names', () => {
  const name = backupName(new Date('2026-12-02T14:30:00.000Z'));
  assert.equal(name, 'zonal-hub-20261202T143000Z.sql');
  assert.equal(isSafeBackupName(name), true);
});

test('rejects unsafe backup names', async () => {
  assert.equal(isSafeBackupName('../evil.sql'), false);
  assert.equal(isSafeBackupName('zonal-hub-20261202T143000Z.sql'), true);
  assert.equal(isSafeBackupName('zonal-hub-20261202T143000Z-1.sql'), true);
  await assert.rejects(() => readBackup(os.tmpdir(), '../evil.sql'));
});

test('creates a SQL backup of every table and reads it back', async () => {
  const dir = tempDir();
  const result = await createBackup(pool, {
    dir,
    now: new Date('2026-12-02T14:30:00.000Z'),
    keep: 30,
  });
  assert.equal(result.name, 'zonal-hub-20261202T143000Z.sql');
  assert.ok(result.bytes > 0);

  const sql = (await readBackup(dir, result.name)).toString('utf8');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS `zonal_hub_media`'));
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS `zonal_hub_membership`'));
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS `zonal_hub_interpreters`'));
  assert.ok(sql.includes("'O''Brien'"));
  assert.ok(sql.includes('INSERT INTO `zonal_hub_media`'));

  const files = await listBackups(dir);
  assert.equal(files.length, 1);
  assert.equal(files[0].name, result.name);
  assert.ok(files[0].size > 0);
  assert.equal(path.isAbsolute(files[0].name), false);
});

test('prunes oldest backups and keeps the newest', async () => {
  const dir = tempDir();
  for (const stamp of ['20261201T010000Z', '20261202T010000Z', '20261203T010000Z']) {
    fs.writeFileSync(path.join(dir, `zonal-hub-${stamp}.sql`), '-- backup\n');
  }
  const removed = await pruneBackups(dir, 2);
  assert.equal(removed.length, 1);
  assert.deepEqual(removed, ['zonal-hub-20261201T010000Z.sql']);
  const names = (await listBackups(dir)).map((file) => file.name);
  assert.deepEqual(names, [
    'zonal-hub-20261203T010000Z.sql',
    'zonal-hub-20261202T010000Z.sql',
  ]);
});

test('orders same-second backups so retention keeps the newest', async () => {
  const dir = tempDir();
  const older = 'zonal-hub-20261202T143000Z.sql';
  const newer = 'zonal-hub-20261202T143000Z-1.sql';
  fs.writeFileSync(path.join(dir, older), '-- older\n');
  fs.writeFileSync(path.join(dir, newer), '-- newer\n');

  const names = (await listBackups(dir)).map((file) => file.name);
  assert.deepEqual(names, [newer, older]);

  await pruneBackups(dir, 1);
  assert.deepEqual(fs.readdirSync(dir).sort(), [newer]);
});

test('scheduler creates one startup backup for today and stops', async () => {
  const dir = tempDir();
  const scheduler = startBackupScheduler({
    pool,
    config: { backup: { dir, keep: 30, intervalHours: 24 } },
    logger: { error: () => {} },
  });
  await scheduler.ready;
  scheduler.stop();
  const files = await listBackups(dir);
  assert.equal(files.length, 1);
  assert.match(files[0].name, /^zonal-hub-\d{8}T\d{6}Z\.sql$/);

  const second = startBackupScheduler({
    pool,
    config: { backup: { dir, keep: 30, intervalHours: 24 } },
    logger: { error: () => {} },
  });
  await second.ready;
  second.stop();
  assert.equal((await listBackups(dir)).length, 1);
});
