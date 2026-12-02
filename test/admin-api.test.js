import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../src/server.js';
import { createAuth } from '../src/auth.js';
import { createPool, ensureSchema, closePool, insertMember, TABLES, tableFor } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import { formatName, identityKey } from '../src/format.js';

const cfg = loadConfig();
let pool;
let server;
let base;
const auth = createAuth({ user: 'testadmin', password: 'testpass' });
let mediaResult;
let interpResult;
let mediaSeed;
let interpSeed;

before(async () => {
  pool = createPool(cfg.db);
  await ensureSchema(pool);
  const app = createApp({ pool, auth, config: cfg });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;

  mediaSeed = {
    member_type: 'media',
    name: 'Admin API Media',
    country: 'Liberia',
    region: 'Montserrado',
    city: 'Monrovia',
    phone: '231770090002',
    email: 'admin.api.media@example.test',
    skills: ['Audio Editing'],
    languages: [],
  };
  interpSeed = {
    member_type: 'interpreters',
    name: 'Admin API Interpreter',
    country: 'Ghana',
    region: 'Ashanti',
    city: 'Kumasi',
    phone: '233240090002',
    email: 'admin.api.interp@example.test',
    skills: [],
    languages: ['Asante Twi'],
  };
  mediaResult = await insertMember(pool, mediaSeed);
  interpResult = await insertMember(pool, interpSeed);
});

after(async () => {
  for (const { result, type, seed } of [
    { result: mediaResult, type: 'media', seed: mediaSeed },
    { result: interpResult, type: 'interpreters', seed: interpSeed },
  ]) {
    if (!result) continue;
    await pool.execute(`DELETE FROM \`${tableFor(type)}\` WHERE id = ?`, [result.id]);
    await pool.execute(
      `DELETE FROM \`${TABLES.registry}\` WHERE member_id = ? AND member_type = ?`, [result.id, type],
    );
    const key = identityKey({ name: formatName(seed.name), email: seed.email, phone: seed.phone });
    await pool.execute(`DELETE FROM \`${TABLES.duplicateAttempts}\` WHERE identity_key = ?`, [key]);
  }
  await new Promise((resolve) => server.close(resolve));
  await closePool(pool);
});

async function request(path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    redirect: 'manual',
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  const text = await res.text();
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function login() {
  const res = await request('/admin/api/login', {
    method: 'POST',
    body: { username: 'testadmin', password: 'testpass' },
  });
  assert.equal(res.status, 200, res.text);
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie && setCookie.includes('HttpOnly'));
  assert.ok(setCookie.includes('SameSite=Strict'));
  return setCookie.split(';')[0];
}

test('GET /admin without a cookie redirects to login', async () => {
  const res = await request('/admin');
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/admin/login');
});

test('login rejects wrong credentials and accepts the configured pair', async () => {
  const wrong = await request('/admin/api/login', {
    method: 'POST',
    body: { username: 'testadmin', password: 'wrong' },
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.error, 'unauthorized');
  const cookie = await login();
  assert.ok(cookie.startsWith('zh_session='));
});

test('session cookie Secure attribute follows explicit config', async () => {
  for (const cookieSecure of [true, false]) {
    const app = createApp({
      pool,
      auth,
      config: { ...cfg, nodeEnv: 'production', cookieSecure },
    });
    const s = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    const b = `http://127.0.0.1:${s.address().port}`;
    try {
      const res = await fetch(b + '/admin/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'testadmin', password: 'testpass' }),
      });
      assert.equal(res.status, 200);
      const setCookie = res.headers.get('set-cookie') || '';
      assert.equal(setCookie.includes('Secure'), cookieSecure, `cookieSecure=${cookieSecure}`);
    } finally {
      await new Promise((resolve) => s.close(resolve));
    }
  }
});

test('session and overview require and accept the cookie', async () => {
  const noCookie = await request('/admin/api/overview');
  assert.equal(noCookie.status, 401);
  const cookie = await login();
  const session = await request('/admin/api/session', { cookie });
  assert.equal(session.status, 200);
  assert.equal(session.json.user, 'testadmin');
  const overview = await request('/admin/api/overview', { cookie });
  assert.equal(overview.status, 200);
  assert.equal(overview.json.ok, true);
  assert.equal(typeof overview.json.totals.all, 'number');
});

test('breakdown, submissions, masking and CSV work with a cookie', async () => {
  const cookie = await login();
  const breakdown = await request('/admin/api/breakdown/media', { cookie });
  assert.equal(breakdown.status, 200);
  assert.ok(Array.isArray(breakdown.json.skills));

  const submissions = await request('/admin/api/submissions/media?q=admin.api.media%40example.test', { cookie });
  assert.equal(submissions.status, 200);
  const row = submissions.json.rows.find((item) => item.id === mediaResult.id);
  assert.ok(row);
  assert.equal(row.phone.includes(mediaSeed.phone), false);
  assert.match(row.phone, /^•••• /);

  const csv = await request('/admin/api/export/media.csv?q=admin.api.media%40example.test', { cookie });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/i);
  assert.ok(csv.text.includes('id,name,country'));
  assert.ok(csv.text.includes('Admin Api Media'));
});

test('invalid types are rejected', async () => {
  const cookie = await login();
  const invalid = await request('/admin/api/submissions/notatype', { cookie });
  assert.equal(invalid.status, 400);
});

test('DELETE removes a submission and its identity registry entry; CSRF is required', async () => {
  const seed = {
    member_type: 'media',
    name: 'Admin Delete Tester',
    country: 'Ghana',
    region: 'Ashanti',
    city: 'Kumasi',
    phone: '233241111111',
    email: 'admin.delete.test@example.test',
    skills: ['Video Editing'],
    languages: [],
  };
  const key = identityKey({ name: formatName(seed.name), email: seed.email, phone: seed.phone });
  await pool.execute(`DELETE FROM \`${TABLES.media}\` WHERE email = ?`, [seed.email]);
  await pool.execute(`DELETE FROM \`${TABLES.registry}\` WHERE identity_key = ?`, [key]);
  const created = await insertMember(pool, seed);
  const cookie = await login();
  const blocked = await request(`/admin/api/submissions/media/${created.id}`, { method: 'DELETE', cookie });
  assert.equal(blocked.status, 403);

  const deleted = await request(`/admin/api/submissions/media/${created.id}`, {
    method: 'DELETE',
    cookie,
    headers: { 'x-requested-with': 'XMLHttpRequest' },
  });
  assert.equal(deleted.status, 200, deleted.text);
  assert.equal(deleted.json.ok, true);

  const [[memberCount]] = await pool.execute(`SELECT COUNT(*) AS c FROM \`${TABLES.media}\` WHERE id = ?`, [created.id]);
  const [[registryCount]] = await pool.execute(
    `SELECT COUNT(*) AS c FROM \`${TABLES.registry}\` WHERE member_type = 'media' AND member_id = ?`, [created.id],
  );
  assert.equal(Number(memberCount.c), 0);
  assert.equal(Number(registryCount.c), 0);
});

test('state-changing calls require the CSRF header', async () => {
  const cookie = await login();
  const blocked = await request('/admin/api/logout', { method: 'POST', cookie });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.json.error, 'missing_csrf_header');
});

test('backup endpoints create, list and download a file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zonal-admin-backup-'));
  const app = createApp({
    pool,
    auth,
    config: { ...cfg, backup: { dir, keep: 30, intervalHours: 24 } },
  });
  const s = await new Promise((resolve) => { const x = app.listen(0, '127.0.0.1', () => resolve(x)); });
  const b = `http://127.0.0.1:${s.address().port}`;
  try {
    const loginRes = await fetch(b + '/admin/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'testadmin', password: 'testpass' }),
    });
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    const created = await fetch(b + '/admin/api/backups', {
      method: 'POST',
      headers: { cookie, 'x-requested-with': 'XMLHttpRequest' },
    });
    assert.equal(created.status, 201);
    const createdJson = await created.json();
    assert.match(createdJson.backup.name, /^zonal-hub-\d{8}T\d{6}Z\.sql$/);

    const list = await fetch(b + '/admin/api/backups', { headers: { cookie } });
    const listJson = await list.json();
    assert.ok(listJson.backups.some((file) => file.name === createdJson.backup.name));
    assert.equal(JSON.stringify(listJson).includes(dir), false);

    const download = await fetch(b + `/admin/api/backups/${createdJson.backup.name}`, { headers: { cookie } });
    assert.equal(download.status, 200);
    assert.match(download.headers.get('content-type'), /application\/sql/i);
    const text = await download.text();
    assert.ok(text.includes('CREATE TABLE IF NOT EXISTS `zonal_hub_media`'));
  } finally {
    await new Promise((resolve) => s.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('login throttles repeated failures', async () => {
  const throttleAuth = createAuth({ user: 'throttle', password: 'right' });
  const app = createApp({ pool, auth: throttleAuth, config: cfg });
  const s = await new Promise((resolve) => { const x = app.listen(0, '127.0.0.1', () => resolve(x)); });
  const b = `http://127.0.0.1:${s.address().port}`;
  try {
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(b + '/admin/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'throttle', password: 'wrong' }),
      });
      assert.equal(res.status, 401);
    }
    const blocked = await fetch(b + '/admin/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'throttle', password: 'right' }),
    });
    assert.equal(blocked.status, 429);
  } finally {
    await new Promise((resolve) => s.close(resolve));
  }
});

test('unconfigured admin fails closed', async () => {
  const app = createApp({ pool, auth: createAuth({ user: '', password: '' }), config: cfg });
  const s = await new Promise((resolve) => { const x = app.listen(0, '127.0.0.1', () => resolve(x)); });
  const b = `http://127.0.0.1:${s.address().port}`;
  try {
    const res = await fetch(b + '/admin/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'any', password: 'any' }),
    });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { ok: false, error: 'admin_not_configured' });
  } finally {
    await new Promise((resolve) => s.close(resolve));
  }
});
