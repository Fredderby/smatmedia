// Express app wiring + HTTP server.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';

import { loadConfig } from './config.js';
import { createPool, ensureSchema, closePool } from './db.js';
import { createAuth } from './auth.js';
import { startBackupScheduler } from './backups.js';
import { adminRouter } from './routes/admin.js';
import { membersRouter } from './routes/members.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

/** Create an Express app bound to an existing mysql2 pool. */
export function createApp({ pool, auth: providedAuth, config = loadConfig() }) {
  const app = express();
  const auth = providedAuth ?? createAuth(config.admin);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));

  // Mount admin routes before static so /admin cannot be shadowed by public files.
  app.use('/admin', adminRouter({ pool, auth, config }));
  app.use(membersRouter({ pool }));
  app.use(express.static(PUBLIC_DIR));

  // JSON 404 for unknown routes (API-friendly; no HTML error pages).
  app.use((req, res) => {
    res.status(404).json({ ok: false, error: 'not_found' });
  });

  // Final error-handling middleware (4-arg). Never leak stack/secrets.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err && err.type === 'entity.too.large' ? 413
      : err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError) ? 400
      : 500;
    const code = status === 413 ? 'payload_too_large' : status === 400 ? 'bad_request' : 'server_error';
    if (status === 500) console.error('[server] error:', err && err.code ? err.code : 'error');
    if (res.headersSent) return next(err);
    res.status(status).json({ ok: false, error: code });
  });

  return app;
}

export async function start() {
  const config = loadConfig();
  const pool = createPool(config.db);

  await ensureSchema(pool);

  const auth = createAuth(config.admin);
  const app = createApp({ pool, auth, config });
  const server = app.listen(config.port, () => {
    // No secrets in logs.
    console.log(`Zonal Hub Membership listening on http://localhost:${config.port}`);
  });

  const scheduler = startBackupScheduler({ pool, config });

  const shutdown = async (signal) => {
    console.log(`\n${signal} received, shutting down...`);
    scheduler.stop();
    server.close(async () => {
      try { await closePool(pool); } catch { /* ignore */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return { app, server, pool };
}

// Process-level safety nets.
process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandledRejection:', reason && reason.code ? reason.code : 'error');
});
process.on('uncaughtException', (err) => {
  console.error('[server] uncaughtException:', err && err.code ? err.code : 'error');
});

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  start().catch((err) => {
    console.error('[server] failed to start:', err && err.code ? err.code : err.message);
    process.exit(1);
  });
}
