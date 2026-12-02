// Create one database backup from the command line: npm run backup
import { loadConfig } from './config.js';
import { createPool, ensureSchema, closePool } from './db.js';
import { createBackup } from './backups.js';

const config = loadConfig();
const pool = createPool(config.db);

try {
  await ensureSchema(pool);
  const result = await createBackup(pool, config.backup);
  console.log(`Backup created: ${result.name} (${result.bytes} bytes)`);
} catch (err) {
  console.error('Backup failed:', err && err.code ? err.code : 'error');
  process.exitCode = 1;
} finally {
  try { await closePool(pool); } catch { /* ignore */ }
}
