import { test } from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig } from '../src/config.js';
import { INSERT_SQL, CREATE_SCHEMA_SQL, insertMember, ensureSchema, healthCheck, createPool } from '../src/db.js';

test('loadConfig reads DB_* with safe defaults', () => {
  const cfg = loadConfig({});
  assert.equal(cfg.db.port, 3306);
  assert.equal(cfg.db.database, 'smatmedia');
  assert.equal(cfg.port, 3000);
  assert.equal(typeof cfg.db.host, 'string');
});

test('loadConfig maps provided env', () => {
  const cfg = loadConfig({
    DB_HOST: 'db.example.internal',
    DB_PORT: '3307',
    DB_USER: 'appuser',
    DB_PASSWORD: 'not-a-real-secret',
    DB_NAME: 'smatmedia',
    PORT: '8080',
  });
  assert.equal(cfg.db.host, 'db.example.internal');
  assert.equal(cfg.db.port, 3307);
  assert.equal(cfg.db.user, 'appuser');
  assert.equal(cfg.db.password, 'not-a-real-secret');
  assert.equal(cfg.db.database, 'smatmedia');
  assert.equal(cfg.port, 8080);
});

test('loadConfig coerces numeric strings and rejects NaN', () => {
  assert.equal(loadConfig({ DB_PORT: 'abc' }).db.port, 3306);
  assert.equal(loadConfig({ PORT: 'abc' }).port, 3000);
});

test('INSERT_SQL uses ? placeholders only (no inlined values)', () => {
  assert.match(INSERT_SQL, /\?/);
  // nine bound params: member_type,name,country,region,city,phone,email,skills,languages
  const placeholders = (INSERT_SQL.match(/\?/g) || []).length;
  assert.equal(placeholders, 9);
  assert.match(INSERT_SQL, /zonal_hub_membership/i);
  assert.equal(/VALUES\s*\([^?]/.test(INSERT_SQL), false);
});

test('CREATE_SCHEMA_SQL is additive + correct', () => {
  assert.match(CREATE_SCHEMA_SQL, /CREATE TABLE IF NOT EXISTS/i);
  assert.match(CREATE_SCHEMA_SQL, /zonal_hub_membership/i);
  assert.match(CREATE_SCHEMA_SQL, /ENGINE=InnoDB/i);
  assert.match(CREATE_SCHEMA_SQL, /utf8mb4/i);
  assert.match(CREATE_SCHEMA_SQL, /member_type/i);
  assert.match(CREATE_SCHEMA_SQL, /ENUM\('media','interpreters'\)/i);
  assert.match(CREATE_SCHEMA_SQL, /ENUM\('Ghana','Liberia','Sierra Leone'\)/i);
  assert.equal(/\bDROP\b/i.test(CREATE_SCHEMA_SQL), false);
  assert.equal(/\bALTER\b/i.test(CREATE_SCHEMA_SQL), false);
});

test('insertMember binds params (no interpolation); type-specific JSON column', async () => {
  const calls = [];
  const connection = {
    beginTransaction: async () => {},
    execute: async (sql, params) => { calls.push({ sql, params }); return [{ insertId: 42, affectedRows: 1 }, []]; },
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };
  const stub = { getConnection: async () => connection };

  const result = await insertMember(stub, {
    member_type: 'media', name: "Robert'); DROP TABLE x;--", country: 'Ghana',
    region: 'R', city: 'C', phone: '233241234567', email: 'a@b.com',
    skills: ['Video Editing'], languages: [],
  });
  assert.equal(result.id, 42);
  assert.equal(result.memberType, 'media');
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /zonal_hub_media/);
  // injection string stays a bound param; display formatting only changes case
  assert.equal(calls[0].params[0], "Robert'); Drop Table X;--");
  assert.equal(calls[0].sql.includes('Robert'), false);
  assert.equal(calls[0].params[6], JSON.stringify(['Video Editing'])); // skills JSON for media
  assert.match(calls[1].sql, /zonal_hub_identity_registry/);
  assert.equal(calls[1].params[1], 'media');

  const calls2 = [];
  const connection2 = {
    beginTransaction: async () => {},
    execute: async (sql, params) => { calls2.push({ sql, params }); return [{ insertId: 7 }, []]; },
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  };
  await insertMember({ getConnection: async () => connection2 }, {
    member_type: 'interpreters', name: 'N', country: 'Liberia',
    region: 'R', city: 'C', phone: '23276123456', email: 'a@b.com',
    skills: [], languages: ['Krio', 'English'],
  });
  assert.match(calls2[0].sql, /zonal_hub_interpreters/);
  assert.equal(calls2[0].params[6], JSON.stringify(['Krio', 'English']));
});

test('ensureSchema runs additive DDL for every table', async () => {
  const calls = [];
  const stub = { query: async (sql) => { calls.push(sql); return [[], []]; } };
  await ensureSchema(stub);
  assert.equal(calls[0], CREATE_SCHEMA_SQL);
  assert.equal(calls.length, 5);
  for (const sql of calls) {
    assert.match(sql, /CREATE TABLE IF NOT EXISTS/i);
    assert.equal(/\bDROP\b/i.test(sql), false);
    assert.equal(/\bALTER\b/i.test(sql), false);
    assert.match(sql, /ENGINE=InnoDB/i);
    assert.match(sql, /utf8mb4/i);
  }
  assert.match(calls.join('\n'), /zonal_hub_media/i);
  assert.match(calls.join('\n'), /zonal_hub_interpreters/i);
  assert.match(calls.join('\n'), /zonal_hub_identity_registry/i);
});

test('healthCheck returns true on success, false on error', async () => {
  assert.equal(await healthCheck({ query: async () => [[{ 1: 1 }], []] }), true);
  assert.equal(await healthCheck({ query: async () => { throw new Error('down'); } }), false);
});

test('createPool returns a pool-like object with execute/query/end', () => {
  const pool = createPool(loadConfig({ DB_HOST: 'localhost', DB_NAME: 'smatmedia' }).db);
  assert.equal(typeof pool.execute, 'function');
  assert.equal(typeof pool.query, 'function');
  assert.equal(typeof pool.end, 'function');
  // do not actually connect here
  return pool.end().catch(() => {});
});
