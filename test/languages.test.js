import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LANGUAGES, COUNTRIES, ALWAYS, SOURCES, languagesForApi } from '../src/data/languages.js';

test('COUNTRIES are exactly Ghana, Liberia, Sierra Leone', () => {
  assert.deepEqual(COUNTRIES, ['Ghana', 'Liberia', 'Sierra Leone']);
});

test('ALWAYS includes English and French', () => {
  assert.ok(ALWAYS.includes('English'));
  assert.ok(ALWAYS.includes('French'));
});

test('every entry has non-empty trimmed name and valid country', () => {
  assert.ok(LANGUAGES.length > 30);
  for (const l of LANGUAGES) {
    assert.equal(typeof l.name, 'string');
    assert.equal(l.name.trim(), l.name);
    assert.ok(l.name.length > 0);
    assert.ok(COUNTRIES.includes(l.country), `bad country for ${l.name}: ${l.country}`);
  }
});

test('no case-insensitive duplicate names within a country', () => {
  for (const c of COUNTRIES) {
    const names = LANGUAGES.filter((l) => l.country === c).map((l) => l.name.toLowerCase());
    assert.equal(new Set(names).size, names.length, `dup in ${c}`);
  }
});

test('English/French are not buried inside country lists', () => {
  assert.equal(LANGUAGES.some((l) => l.name === 'English'), false);
  assert.equal(LANGUAGES.some((l) => l.name === 'French'), false);
});

test('local languages from Ghana are present', () => {
  const gh = LANGUAGES.filter((l) => l.country === 'Ghana').map((l) => l.name);
  for (const n of ['Akan', 'Ewe', 'Ga', 'Dangme', 'Dagbani', 'Dagaare', 'Gonja', 'Kasem', 'Nzema', 'Fante', 'Kusaal', 'Mampruli', 'Sisaala', 'Bimoba', 'Buli', 'Konkomba', 'Wali', 'Hausa']) {
    assert.ok(gh.includes(n), `Ghana missing ${n}`);
  }
});

test('local languages from Liberia are present', () => {
  const lr = LANGUAGES.filter((l) => l.country === 'Liberia').map((l) => l.name);
  for (const n of ['Kpelle', 'Bassa', 'Vai', 'Klao', 'Gio', 'Mano', 'Krahn', 'Loma', 'Gola', 'Kissi', 'Grebo', 'Mende', 'Mandingo', 'Kreyol', 'Bandi', 'Sapo', 'Gbandi', 'Jabo']) {
    assert.ok(lr.includes(n), `Liberia missing ${n}`);
  }
});

test('local languages from Sierra Leone are present', () => {
  const sl = LANGUAGES.filter((l) => l.country === 'Sierra Leone').map((l) => l.name);
  for (const n of ['Krio', 'Temne', 'Mende', 'Limba', 'Kono', 'Kuranko', 'Kissi', 'Mandingo', 'Susu', 'Fula', 'Loko', 'Sherbro', 'Krim', 'Yalunka']) {
    assert.ok(sl.includes(n), `Sierra Leone missing ${n}`);
  }
});

test('SOURCES documents provenance (non-empty strings)', () => {
  assert.ok(Array.isArray(SOURCES) && SOURCES.length > 0);
  for (const s of SOURCES) assert.equal(typeof s, 'string');
});

test('languagesForApi returns public shape without secrets', () => {
  const api = languagesForApi();
  assert.deepEqual(api.countries, COUNTRIES);
  assert.deepEqual(api.always, ALWAYS);
  assert.ok(Array.isArray(api.languages));
  assert.equal(api.languages.length, LANGUAGES.length);
  const json = JSON.stringify(api);
  assert.equal(json.includes('DB_'), false);
});
