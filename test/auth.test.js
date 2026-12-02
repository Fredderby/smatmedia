import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createAuth, SESSION_COOKIE } from '../src/auth.js';
import { loadConfig } from '../src/config.js';

test('verifies credentials and manages sessions', () => {
  let clock = 1_000;
  const auth = createAuth({ user: 'admin', password: 'correct horse', now: () => clock });
  assert.equal(auth.configured, true);
  assert.equal(createAuth({ user: '', password: '' }).configured, false);
  assert.equal(auth.verifyCredentials('admin', 'correct horse'), true);
  assert.equal(auth.verifyCredentials('admin', 'wrong'), false);
  assert.equal(auth.verifyCredentials('other', 'correct horse'), false);
  const { token, expiresAt } = auth.createSession();
  assert.ok(token.length >= 32);
  assert.equal(auth.getSession(token).user, 'admin');
  assert.equal(expiresAt, clock + 8 * 60 * 60 * 1000);
  auth.destroySession(token);
  assert.equal(auth.getSession(token), null);
});

test('expires sessions', () => {
  let clock = 1_000;
  const auth = createAuth({ user: 'admin', password: 'pw', ttlMs: 100, now: () => clock });
  const { token } = auth.createSession();
  clock += 101;
  assert.equal(auth.getSession(token), null);
});

test('throttles repeated failures per IP', () => {
  let clock = 1_000;
  const auth = createAuth({ user: 'admin', password: 'pw', maxFailures: 2, windowMs: 100, now: () => clock });
  assert.equal(auth.allowAttempt('1.2.3.4'), true);
  auth.recordFailure('1.2.3.4');
  auth.recordFailure('1.2.3.4');
  assert.equal(auth.allowAttempt('1.2.3.4'), false);
  assert.equal(auth.allowAttempt('5.6.7.8'), true);
  clock += 101;
  assert.equal(auth.allowAttempt('1.2.3.4'), true);
});

test('config exposes admin and backup settings without printing secrets', () => {
  const cfg = loadConfig({ DB_NAME: 'smatmedia', ADMIN_USER: 'u', ADMIN_PASSWORD: 'p', BACKUP_KEEP: '7' });
  assert.equal(cfg.admin.user, 'u');
  assert.equal(cfg.admin.password, 'p');
  assert.equal(cfg.backup.keep, 7);
  assert.equal(JSON.stringify(cfg).includes('DB_PASSWORD'), false);
  assert.equal(SESSION_COOKIE, 'zh_session');
});
