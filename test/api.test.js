import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../src/server.js';
import { createPool, ensureSchema, closePool, TABLES, tableFor } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import { formatName, identityKey } from '../src/format.js';

const cfg = loadConfig(); // reads real .env DB_* ; smatmedia
let pool;
let server;
let base;

before(async () => {
  pool = createPool(cfg.db);
  await ensureSchema(pool);
  const app = createApp({ pool });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool(pool);
});

async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json', ...headers } : headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* no body */ }
  return { status: res.status, json };
}

async function cleanup(id, type) {
  if (!id) return;
  const table = tableFor(type);
  const [[row]] = await pool.execute(
    `SELECT \`name\`,\`email\`,\`phone\` FROM \`${table}\` WHERE id = ?`, [id],
  );
  await pool.execute(`DELETE FROM \`${table}\` WHERE id = ?`, [id]);
  await pool.execute(
    `DELETE FROM \`${TABLES.registry}\` WHERE \`member_id\` = ? AND \`member_type\` = ?`, [id, type],
  );
  if (row) {
    const key = identityKey({ name: formatName(row.name), email: row.email, phone: row.phone });
    await pool.execute(`DELETE FROM \`${TABLES.duplicateAttempts}\` WHERE \`identity_key\` = ?`, [key]);
  }
}

async function countRows(table) {
  const [[row]] = await pool.query(`SELECT COUNT(*) AS c FROM \`${table}\``);
  return Number(row.c);
}

async function appCounts() {
  return {
    media: await countRows(TABLES.media),
    interpreters: await countRows(TABLES.interpreters),
  };
}

const media = {
  member_type: 'media', name: 'API Media Tester', country: 'Liberia',
  region: 'Montserrado', city: 'Monrovia', phone: '+231 77 123 4567',
  email: 'Media.Tester@Example.com', skills: ['Video Editing', 'On-Air Presentation'],
};

const interp = {
  member_type: 'interpreters', name: 'API Interpreter Tester', country: 'Ghana',
  region: 'Ashanti', city: 'Kumasi', phone: '+233 24 123 4567',
  email: 'interp@example.com', languages: ['Asante Twi', 'English', 'French'],
};

test('GET /api/health returns ok + db up', async () => {
  const { status, json } = await call('GET', '/api/health');
  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.db, 'up');
});

test('GET /api/languages returns public curated shape', async () => {
  const { status, json } = await call('GET', '/api/languages');
  assert.equal(status, 200);
  assert.deepEqual(json.countries, ['Ghana', 'Liberia', 'Sierra Leone']);
  assert.ok(json.always.includes('English') && json.always.includes('French'));
  assert.ok(Array.isArray(json.languages) && json.languages.length > 0);
  assert.equal(JSON.stringify(json).includes('DB_'), false);
});

test('POST valid media -> 201, stored correctly, cleanup', async () => {
  const { status, json } = await call('POST', '/api/members', media);
  assert.equal(status, 201, JSON.stringify(json));
  assert.equal(json.ok, true);
  assert.equal(typeof json.id, 'number');
  try {
    const [rows] = await pool.execute(`SELECT * FROM \`${TABLES.media}\` WHERE id = ?`, [json.id]);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row.member_type, undefined);
    assert.equal(row.name, 'Api Media Tester');
    assert.equal(row.country, 'Liberia');
    assert.equal(row.region, 'Montserrado');
    assert.equal(row.city, 'Monrovia');
    assert.equal(row.phone, '231771234567'); // canonical digits
    assert.equal(row.email, 'media.tester@example.com'); // lowercased
    const skills = typeof row.skills === 'string' ? JSON.parse(row.skills) : row.skills;
    assert.deepEqual(skills, ['Video Editing', 'On-Air Presentation']);
    assert.equal(row.languages, undefined);
  } finally { await cleanup(json.id, 'media'); }
});

test('POST valid interpreter -> 201, languages stored, skills column absent, cleanup', async () => {
  const { status, json } = await call('POST', '/api/members', interp);
  assert.equal(status, 201, JSON.stringify(json));
  try {
    const [rows] = await pool.execute(`SELECT * FROM \`${TABLES.interpreters}\` WHERE id = ?`, [json.id]);
    const row = rows[0];
    assert.equal(row.name, 'Api Interpreter Tester');
    assert.equal(row.skills, undefined);
    const langs = typeof row.languages === 'string' ? JSON.parse(row.languages) : row.languages;
    assert.deepEqual(langs, ['Asante Twi', 'English', 'French']);
  } finally { await cleanup(json.id, 'interpreters'); }
});

test('SQL-injection payload -> 201 inert, table intact, cleanup', async () => {
  const evil = "X'); DROP TABLE zonal_hub_membership;--";
  const { status, json } = await call('POST', '/api/members', { ...media, name: evil, region: evil, city: evil });
  assert.equal(status, 201, JSON.stringify(json));
  try {
    const [rows] = await pool.execute(`SELECT * FROM \`${TABLES.media}\` WHERE id = ?`, [json.id]);
    assert.equal(rows[0].name, "X'); Drop Table Zonal_hub_membership;--");
    assert.ok((await countRows(TABLES.media)) >= 1);
  } finally { await cleanup(json.id, 'media'); }
});

test('POST invalid -> 422 + no row inserted', async () => {
  const markerEmails = [media.email, interp.email, 'nope'];
  const countMarkers = async () => {
    const [[row]] = await pool.query(
      `SELECT
        (SELECT COUNT(*) FROM \`${TABLES.media}\` WHERE email IN (?,?,?)) +
        (SELECT COUNT(*) FROM \`${TABLES.interpreters}\` WHERE email IN (?,?,?)) AS c`,
      [...markerEmails, ...markerEmails],
    );
    return Number(row.c);
  };
  const beforeCount = await countMarkers();

  const cases = [
    { ...media, phone: 'abc' },
    { ...media, phone: '231771234567' },
    { ...media, country: 'Ghana', phone: '+231 77 123 4567' },
    { ...media, email: 'nope' },
    { ...media, country: 'Nigeria' },
    { ...media, member_type: 'admin' },
    { ...media, skills: [] },
    { ...media, name: '' },
    { ...interp, languages: [] },
    { ...interp, member_type: 'interpreters', languages: ['ok', ''] },
  ];
  for (const body of cases) {
    const { status, json } = await call('POST', '/api/members', body);
    assert.equal(status, 422, `body=${JSON.stringify(body)} -> ${status} ${JSON.stringify(json)}`);
    assert.equal(json.ok, false);
    assert.equal(typeof json.errors, 'object');
  }
  assert.equal(await countMarkers(), beforeCount);
});

test('POST unknown fields ignored', async () => {
  const { status, json } = await call('POST', '/api/members', { ...media, admin: true, role: 'admin', id: 999 });
  assert.equal(status, 201, JSON.stringify(json));
  try {
    const [rows] = await pool.execute(`SELECT * FROM \`${TABLES.media}\` WHERE id = ?`, [json.id]);
    assert.equal(rows[0].name, 'Api Media Tester');
  } finally { await cleanup(json.id, 'media'); }
});

test('POST duplicate media -> 409 and only one row', async () => {
  const first = await call('POST', '/api/members', media);
  assert.equal(first.status, 201, JSON.stringify(first.json));
  try {
    const second = await call('POST', '/api/members', {
      ...media, name: '  api   media   tester ', email: ' MEDIA.TESTER@example.COM ',
    });
    assert.equal(second.status, 409, JSON.stringify(second.json));
    assert.equal(second.json.error, 'duplicate');
    const [[count]] = await pool.execute(
      `SELECT COUNT(*) AS c FROM \`${TABLES.media}\` WHERE email = ?`, ['media.tester@example.com'],
    );
    assert.equal(count.c, 1);
  } finally {
    await cleanup(first.json.id, 'media');
  }
});

test('POST duplicate across media and interpreters -> 409', async () => {
  const first = await call('POST', '/api/members', media);
  assert.equal(first.status, 201, JSON.stringify(first.json));
  try {
    const second = await call('POST', '/api/members', {
      ...interp,
      name: media.name,
      country: media.country,
      region: media.region,
      city: media.city,
      phone: media.phone,
      email: media.email,
    });
    assert.equal(second.status, 409, JSON.stringify(second.json));
    assert.equal(second.json.error, 'duplicate');
  } finally {
    await cleanup(first.json.id, 'media');
  }
});

test('POST missing content-type/JSON -> not 500', async () => {
  const res = await fetch(base + '/api/members', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'not json' });
  assert.ok(res.status === 400 || res.status === 422, `status=${res.status}`);
});

test('unknown route -> JSON 404', async () => {
  const { status } = await call('GET', '/api/nope');
  assert.equal(status, 404);
});

test('DB failure -> 500 {ok:false,error:"server_error"}, no stack/secret leak', async () => {
  const broken = {
    getConnection: async () => { throw new Error('connect ECONNREFUSED secret-host:3306'); },
    execute: async () => { throw new Error('connect ECONNREFUSED secret-host:3306'); },
    query: async () => { throw new Error('connect ECONNREFUSED secret-host:3306'); },
    end: async () => {},
  };
  const app = createApp({ pool: broken });
  const s = await new Promise((resolve) => { const x = app.listen(0, '127.0.0.1', () => resolve(x)); });
  const b = `http://127.0.0.1:${s.address().port}`;
  try {
    const res = await fetch(b + '/api/members', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(media) });
    const body = await res.text();
    assert.equal(res.status, 500);
    assert.deepEqual(JSON.parse(body), { ok: false, error: 'server_error' });
    assert.equal(body.includes('ECONNREFUSED'), false);
    assert.equal(body.includes('secret-host'), false);
    assert.equal(/stack|at \//i.test(body), false);

    const h = await fetch(b + '/api/health');
    assert.equal(h.status, 503);
  } finally { await new Promise((r) => s.close(r)); }
});
