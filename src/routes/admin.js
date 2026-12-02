// Admin HTML + authenticated JSON API.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Router } from 'express';

import { getOverview, getBreakdown, searchMembers, toCsv } from '../analytics.js';
import { SESSION_COOKIE } from '../auth.js';
import { createBackup, listBackups, readBackup } from '../backups.js';
import { maskPhone } from '../format.js';
import { deleteMember } from '../db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VIEWS_DIR = path.join(__dirname, '..', '..', 'views');
const TYPES = new Set(['media', 'interpreters']);

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      return part.slice(index + 1).trim();
    }
  }
  return '';
}

function queryValue(value) {
  if (Array.isArray(value)) return String(value[0] ?? '');
  return value === undefined || value === null ? '' : String(value);
}

function maskRows(rows) {
  return rows.map((row) => ({ ...row, phone: maskPhone(row.phone) }));
}

function normaliseType(raw, { allowCsv = false } = {}) {
  let type = String(raw || '');
  if (allowCsv && type.endsWith('.csv')) type = type.slice(0, -4);
  return TYPES.has(type) ? type : null;
}

/**
 * @param {{pool: import('mysql2/promise').Pool, auth: ReturnType<typeof import('../auth.js').createAuth>, config: any}} options
 */
export function adminRouter({ pool, auth, config }) {
  const router = Router();
  const cookieSecure = typeof config?.cookieSecure === 'boolean'
    ? config.cookieSecure
    : config?.nodeEnv === 'production';

  function sessionFromRequest(req) {
    return auth.getSession(readCookie(req, SESSION_COOKIE));
  }

  function requireAuth(req, res, next) {
    const session = sessionFromRequest(req);
    if (!session) return res.status(401).json({ ok: false, error: 'unauthorized' });
    req.adminSession = session;
    return next();
  }

  function csrfGuard(req, res, next) {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (req.get('x-requested-with') !== 'XMLHttpRequest') {
      return res.status(403).json({ ok: false, error: 'missing_csrf_header' });
    }
    return next();
  }

  router.get('/login', (req, res, next) => {
    if (sessionFromRequest(req)) return res.redirect('/admin');
    return res.sendFile(path.join(VIEWS_DIR, 'admin-login.html'), (err) => {
      if (err) next(err);
    });
  });

  router.post('/api/login', (req, res) => {
    if (!auth.configured) {
      return res.status(503).json({ ok: false, error: 'admin_not_configured' });
    }
    if (!auth.allowAttempt(req.ip)) {
      return res.status(429).json({ ok: false, error: 'too_many_attempts' });
    }
    const username = typeof req.body?.username === 'string' ? req.body.username : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!auth.verifyCredentials(username, password)) {
      auth.recordFailure(req.ip);
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    auth.clearFailures(req.ip);
    const { token, expiresAt } = auth.createSession();
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'strict',
      // Explicit COOKIE_SECURE keeps Docker HTTP working while HTTPS deployments stay secure.
      secure: cookieSecure,
      path: '/',
      maxAge: Math.max(0, expiresAt - Date.now()),
    });
    return res.status(200).json({ ok: true, user: auth.user });
  });

  router.get('/', (req, res, next) => {
    if (!sessionFromRequest(req)) return res.redirect('/admin/login');
    return res.sendFile(path.join(VIEWS_DIR, 'admin.html'), (err) => {
      if (err) next(err);
    });
  });

  router.use(requireAuth);
  router.use(csrfGuard);

  router.get('/api/session', (req, res) => {
    res.status(200).json({ ok: true, user: req.adminSession.user, expiresAt: req.adminSession.expiresAt });
  });

  router.post('/api/logout', (req, res) => {
    auth.destroySession(readCookie(req, SESSION_COOKIE));
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.status(200).json({ ok: true });
  });

  router.get('/api/overview', async (_req, res) => {
    const overview = await getOverview(pool);
    res.status(200).json({ ok: true, ...overview, recent: maskRows(overview.recent) });
  });

  function backupSettings() {
    return {
      dir: config?.backup?.dir || path.join(process.cwd(), 'backups'),
      keep: config?.backup?.keep || 30,
      intervalHours: config?.backup?.intervalHours || 24,
    };
  }

  router.get('/api/backups', async (_req, res) => {
    const backups = await listBackups(backupSettings().dir);
    res.status(200).json({ ok: true, backups });
  });

  router.post('/api/backups', async (_req, res) => {
    const backup = await createBackup(pool, backupSettings());
    res.status(201).json({
      ok: true,
      backup: { name: backup.name, size: backup.bytes, createdAt: new Date().toISOString() },
    });
  });

  router.get('/api/backups/:name', async (req, res) => {
    try {
      const contents = await readBackup(backupSettings().dir, req.params.name);
      res.setHeader('Content-Type', 'application/sql; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${req.params.name}"`);
      return res.status(200).send(contents);
    } catch {
      return res.status(404).json({ ok: false, error: 'backup_not_found' });
    }
  });

  router.get('/api/breakdown/:type', async (req, res) => {
    const type = normaliseType(req.params.type);
    if (!type) return res.status(400).json({ ok: false, error: 'invalid_type' });
    const breakdown = await getBreakdown(pool, type);
    return res.status(200).json({ ok: true, ...breakdown, recent: maskRows(breakdown.recent) });
  });

  router.delete('/api/submissions/:type/:id', async (req, res, next) => {
    const type = normaliseType(req.params.type);
    if (!type) return res.status(400).json({ ok: false, error: 'invalid_type' });
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ ok: false, error: 'invalid_id' });
    try {
      const deleted = await deleteMember(pool, type, id);
      if (!deleted) return res.status(404).json({ ok: false, error: 'not_found' });
      return res.status(200).json({ ok: true, type, id });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/api/submissions/:type', async (req, res) => {
    const type = normaliseType(req.params.type);
    if (!type) return res.status(400).json({ ok: false, error: 'invalid_type' });
    const result = await searchMembers(pool, {
      memberType: type,
      q: queryValue(req.query.q),
      country: queryValue(req.query.country),
      from: queryValue(req.query.from),
      to: queryValue(req.query.to),
      page: queryValue(req.query.page) || 1,
      pageSize: queryValue(req.query.pageSize) || 25,
    });
    return res.status(200).json({ ok: true, ...result, rows: maskRows(result.rows) });
  });

  router.get('/api/export/:type', async (req, res) => {
    const type = normaliseType(req.params.type, { allowCsv: true });
    if (!type) return res.status(400).json({ ok: false, error: 'invalid_type' });

    const filters = {
      memberType: type,
      q: queryValue(req.query.q),
      country: queryValue(req.query.country),
      from: queryValue(req.query.from),
      to: queryValue(req.query.to),
    };
    const rows = [];
    for (let page = 1; page <= 10000; page += 1) {
      const result = await searchMembers(pool, { ...filters, page, pageSize: 100 });
      rows.push(...result.rows);
      if (rows.length >= result.total || result.rows.length === 0) break;
    }

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="zonal-hub-${type}-${stamp}.csv"`);
    return res.status(200).send(toCsv(rows));
  });

  return router;
}
