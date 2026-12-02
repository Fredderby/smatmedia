import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  createPool,
  ensureSchema,
  closePool,
  insertMember,
  DuplicateMemberError,
  recordDuplicateAttempt,
  TABLES,
  tableFor,
} from '../src/db.js';
import { loadConfig } from '../src/config.js';

const cfg = loadConfig();
let pool;
let seq = 0;
const created = [];
const duplicateAttemptIds = [];

before(async () => {
  pool = createPool(cfg.db);
  await ensureSchema(pool);
});

after(async () => {
  for (const id of duplicateAttemptIds) {
    await pool.execute(`DELETE FROM \`${TABLES.duplicateAttempts}\` WHERE id = ?`, [id]);
  }
  for (const { id, type } of created) {
    await pool.execute(`DELETE FROM \`${tableFor(type)}\` WHERE id = ?`, [id]);
    await pool.execute(
      `DELETE FROM \`${TABLES.registry}\` WHERE member_id = ? AND member_type = ?`, [id, type],
    );
  }
  await closePool(pool);
});

function makeMedia() {
  seq += 1;
  return {
    member_type: 'media',
    name: `Test Media ${seq}`,
    country: 'Ghana',
    region: 'Greater Accra',
    city: 'Accra',
    phone: `23324${String(seq).padStart(6, '0')}`,
    email: `media.db.${seq}@example.test`,
    skills: ['Video Editing'],
    languages: [],
  };
}

function makeInterpreter() {
  seq += 1;
  return {
    member_type: 'interpreters',
    name: `Test Interpreter ${seq}`,
    country: 'Sierra Leone',
    region: 'Western',
    city: 'Freetown',
    phone: `23276${String(seq).padStart(6, '0')}`,
    email: `interp.db.${seq}@example.test`,
    skills: [],
    languages: ['Krio', 'English'],
  };
}

function track(result, type) {
  created.push({ id: result.id, type });
  return result;
}

const parseJson = (value) => (typeof value === 'string' ? JSON.parse(value) : value);

test('creates every application table', async () => {
  const [rows] = await pool.query('SHOW TABLES');
  const names = rows.map((row) => Object.values(row)[0]);
  for (const table of Object.values(TABLES)) {
    assert.ok(names.includes(table), `missing ${table}`);
  }
});

test('routes media and interpreters to separate tables', async () => {
  const media = makeMedia();
  const interp = makeInterpreter();
  const mediaResult = track(await insertMember(pool, media), 'media');
  const interpResult = track(await insertMember(pool, interp), 'interpreters');
  assert.equal(mediaResult.memberType, 'media');
  assert.equal(interpResult.memberType, 'interpreters');

  const [[mediaRow]] = await pool.execute(`SELECT * FROM \`${TABLES.media}\` WHERE id = ?`, [mediaResult.id]);
  const [[interpRow]] = await pool.execute(`SELECT * FROM \`${TABLES.interpreters}\` WHERE id = ?`, [interpResult.id]);
  assert.deepEqual(parseJson(mediaRow.skills), ['Video Editing']);
  assert.equal(mediaRow.languages, undefined);
  assert.deepEqual(parseJson(interpRow.languages), ['Krio', 'English']);
  assert.equal(interpRow.skills, undefined);
});

test('rejects the same identity in the same form', async () => {
  const media = makeMedia();
  const first = track(await insertMember(pool, media), 'media');
  await assert.rejects(
    () => insertMember(pool, { ...media, name: `  ${media.name.toUpperCase()} `, email: ` ${media.email.toUpperCase()} ` }),
    (err) => err instanceof DuplicateMemberError,
  );
  const [[row]] = await pool.execute(`SELECT * FROM \`${TABLES.media}\` WHERE id = ?`, [first.id]);
  assert.equal(row.email, media.email);
  const [[count]] = await pool.execute(
    `SELECT COUNT(*) AS c FROM \`${TABLES.media}\` WHERE email = ?`, [media.email],
  );
  assert.equal(count.c, 1);
});

test('rejects the same identity across forms', async () => {
  const media = makeMedia();
  const first = track(await insertMember(pool, media), 'media');
  const interp = {
    ...makeInterpreter(),
    name: media.name,
    email: media.email,
    phone: media.phone,
  };
  await assert.rejects(
    () => insertMember(pool, interp),
    (err) => err instanceof DuplicateMemberError,
  );
  await pool.execute(`DELETE FROM \`${TABLES.media}\` WHERE id = ?`, [first.id]);
  await pool.execute(
    `DELETE FROM \`${TABLES.registry}\` WHERE member_id = ? AND member_type = ?`, [first.id, 'media'],
  );
  const index = created.findIndex((item) => item.id === first.id && item.type === 'media');
  if (index >= 0) created.splice(index, 1);
});

test('concurrent duplicate inserts create exactly one row', async () => {
  const media = makeMedia();
  const results = await Promise.allSettled([
    insertMember(pool, media),
    insertMember(pool, { ...media, name: `  ${media.name.toLowerCase()} `, email: ` ${media.email.toUpperCase()} ` }),
  ]);
  const fulfilled = results.find((result) => result.status === 'fulfilled');
  const rejected = results.find((result) => result.status === 'rejected');
  assert.ok(fulfilled);
  assert.ok(rejected);
  assert.equal(rejected.reason instanceof DuplicateMemberError, true);
  track(fulfilled.value, 'media');
  const [[count]] = await pool.execute(
    `SELECT COUNT(*) AS c FROM \`${TABLES.media}\` WHERE email = ?`, [media.email],
  );
  assert.equal(count.c, 1);
});

test('logs a duplicate attempt without storing PII', async () => {
  const id = await recordDuplicateAttempt(pool, {
    member_type: 'media',
    identity_key: 'a'.repeat(64),
    country: 'Ghana',
  });
  duplicateAttemptIds.push(id);
  assert.ok(id > 0);
  const [[row]] = await pool.execute(`SELECT * FROM \`${TABLES.duplicateAttempts}\` WHERE id = ?`, [id]);
  assert.equal(row.identity_key, 'a'.repeat(64));
  assert.equal(row.email, undefined);
  assert.equal(row.name, undefined);
});
