import { test } from 'node:test';
import assert from 'node:assert/strict';

import { formatName, identityKey, maskPhone } from '../src/format.js';

test('formats names to display title case', () => {
  assert.equal(formatName('ama mensah'), 'Ama Mensah');
  assert.equal(formatName('  AMA   MENSAH  '), 'Ama Mensah');
  assert.equal(formatName("o'brien"), "O'Brien");
  assert.equal(formatName('mccarthy'), 'McCarthy');
  assert.equal(formatName('macdonald'), 'MacDonald');
  assert.equal(formatName('jean-luc picard'), 'Jean-Luc Picard');
  assert.equal(formatName('van der berg'), 'Van der Berg');
});

test('identity key ignores case and spacing', () => {
  const a = identityKey({ name: 'Ama Mensah', email: 'Ama.Mensah@Example.COM', phone: '233241234567' });
  const b = identityKey({ name: '  AMA   MENSAH ', email: ' ama.mensah@example.com ', phone: '+233 24 123 4567' });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('identity key changes when any component changes', () => {
  const base = { name: 'Ama Mensah', email: 'ama@example.com', phone: '233241234567' };
  assert.notEqual(identityKey(base), identityKey({ ...base, name: 'Ama Mensa' }));
  assert.notEqual(identityKey(base), identityKey({ ...base, email: 'other@example.com' }));
  assert.notEqual(identityKey(base), identityKey({ ...base, phone: '233241234568' }));
});

test('masks phone but keeps the last four digits', () => {
  assert.equal(maskPhone('233241234567'), '•••• 4567');
  assert.equal(maskPhone('123'), '••••');
});
