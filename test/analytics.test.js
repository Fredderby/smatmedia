import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { createPool, ensureSchema, closePool, insertMember, TABLES, tableFor } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import {
  getOverview,
  getBreakdown,
  searchMembers,
  toCsv,
} from '../src/analytics.js';

const cfg = loadConfig();
let pool;
let mediaResult;
let interpResult;
let mediaSeed;
let interpSeed;

before(async () => {
  pool = createPool(cfg.db);
  await ensureSchema(pool);
  mediaSeed = {
    member_type: 'media',
    name: 'Analytics Media One',
    country: 'Ghana',
    region: 'Greater Accra',
    city: 'Accra',
    phone: '233240090001',
    email: 'analytics.media.one@example.test',
    skills: ['Video Editing'],
    languages: [],
  };
  interpSeed = {
    member_type: 'interpreters',
    name: 'Analytics Interpreter One',
    country: 'Sierra Leone',
    region: 'Western',
    city: 'Freetown',
    phone: '232760090001',
    email: 'analytics.interp.one@example.test',
    skills: [],
    languages: ['Krio', 'English'],
  };
  mediaResult = await insertMember(pool, mediaSeed);
  interpResult = await insertMember(pool, interpSeed);
});

after(async () => {
  for (const { result, type } of [
    { result: mediaResult, type: 'media' },
    { result: interpResult, type: 'interpreters' },
  ]) {
    if (!result) continue;
    await pool.execute(`DELETE FROM \`${tableFor(type)}\` WHERE id = ?`, [result.id]);
    await pool.execute(
      `DELETE FROM \`${TABLES.registry}\` WHERE member_id = ? AND member_type = ?`, [result.id, type],
    );
  }
  await closePool(pool);
});

test('overview reports totals, series and recent activity', async () => {
  const overview = await getOverview(pool);
  assert.ok(overview.totals.all >= 2);
  assert.ok(overview.totals.media >= 1);
  assert.ok(overview.totals.interpreters >= 1);
  assert.equal(overview.series.length, 30);
  assert.ok(Array.isArray(overview.countries));
  assert.ok(Array.isArray(overview.duplicateAttempts));
  assert.ok(overview.recent.length >= 2);
  assert.ok(overview.recent.every((row) => row.member_type === 'media' || row.member_type === 'interpreters'));
});

test('media breakdown aggregates skills and places', async () => {
  const breakdown = await getBreakdown(pool, 'media');
  assert.equal(breakdown.series.length, 30);
  assert.ok(breakdown.totals.all >= 1);
  assert.ok(breakdown.countries.some((row) => row.country === 'Ghana' && row.count >= 1));
  assert.ok(breakdown.regions.some((row) => row.region === 'Greater Accra' && row.count >= 1));
  assert.ok(breakdown.cities.some((row) => row.city === 'Accra' && row.count >= 1));
  const video = breakdown.skills.find((row) => row.name === 'Video Editing');
  assert.ok(video && video.count >= 1);
});

test('interpreter breakdown aggregates top languages', async () => {
  const breakdown = await getBreakdown(pool, 'interpreters');
  const krio = breakdown.languages.find((row) => row.name === 'Krio');
  assert.ok(krio && krio.count >= 1);
  assert.equal(breakdown.skills, undefined);
});

test('search filters, paginates and parses arrays', async () => {
  const media = await searchMembers(pool, { memberType: 'media', q: 'analytics.media.one@example.test' });
  assert.ok(media.total >= 1);
  assert.ok(media.rows.some((row) => row.id === mediaResult.id));
  assert.equal(media.page, 1);
  assert.ok(media.pageSize >= 1);
  const skills = media.rows.find((row) => row.id === mediaResult.id).skills;
  assert.ok(Array.isArray(skills));
  assert.ok(skills.includes('Video Editing'));

  const interp = await searchMembers(pool, { memberType: 'interpreters', q: 'Analytics Interpreter One' });
  assert.ok(interp.total >= 1);
  assert.ok(interp.rows.some((row) => row.id === interpResult.id));
  assert.ok(Array.isArray(interp.rows.find((row) => row.id === interpResult.id).languages));

  const clamped = await searchMembers(pool, { memberType: 'media', page: -5, pageSize: 500 });
  assert.equal(clamped.page, 1);
  assert.equal(clamped.pageSize, 100);

  await assert.rejects(() => searchMembers(pool, { memberType: 'notatype' }));
});

test('csv escapes quotes, commas and prefixes a BOM', () => {
  const csv = toCsv([{ name: 'Ama, "The Great"', email: 'ama@example.com' }]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"Ama, ""The Great"""'));
  assert.ok(csv.includes('ama@example.com'));
});
