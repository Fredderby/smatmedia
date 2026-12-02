// `npm run migrate` — create all application tables if missing. Additive only.
import { loadConfig } from './config.js';
import { createPool, ensureSchema, closePool } from './db.js';

const config = loadConfig();
const pool = createPool(config.db);
try {
  await ensureSchema(pool);
  console.log(
    `Schema ready: \`${config.db.database}\` has zonal_hub_membership (legacy), ` +
    'zonal_hub_media, zonal_hub_interpreters, zonal_hub_identity_registry, ' +
    'and zonal_hub_duplicate_attempts (CREATE TABLE IF NOT EXISTS; additive only).',
  );
} catch (err) {
  console.error('[migrate] failed:', err && err.code ? err.code : err.message);
  process.exitCode = 1;
} finally {
  await closePool(pool).catch(() => {});
}
