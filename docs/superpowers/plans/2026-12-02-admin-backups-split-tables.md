# Split Tables, Backups, Dedupe & Admin Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split each membership form into its own table, format applicant names, reject duplicates across both forms, add scheduled/on-demand SQL backups, and ship a single-login admin dashboard with Overview / Media / Interpreters / Backups tabs.

**Architecture:** New `zonal_hub_media` and `zonal_hub_interpreters` tables hold each form, with a shared `zonal_hub_identity_registry` unique key that makes cross-form duplicate rejection atomic inside one MySQL transaction. A pure-Node SQL exporter writes timestamped backups, env-based scrypt auth protects admin routes, and vanilla HTML/CSS/JS renders the dashboard from JSON endpoints.

**Tech Stack:** Node 22, Express 5, `mysql2/promise`, MySQL 8.0.26, vanilla HTML/CSS/JS, `node:test`, built-in `node:crypto`, local Lucide bundle. No build step, no new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-12-02-admin-backups-split-tables-design.md`

## Global Constraints

- Node `>=22`; Express `^5.3.0`; `mysql2 ^3.26.0`; no new dependencies.
- Schema changes are additive only: `CREATE TABLE IF NOT EXISTS`; never `DROP`, `ALTER`, or `TRUNCATE`.
- Never hardcode, print, or log `.env` secrets. Reuse the existing `ADMIN_USER`, `ADMIN_PASSWORD`, `SECRET_KEY`.
- Phone stays international: leading `+`, country code must match Country (`Ghana +233`, `Liberia +231`, `Sierra Leone +232`), 8–15 digits including code, stored as canonical digits.
- Applicant names are stored in the formatted display form; identity comparison is case-insensitive and whitespace-normalized.
- Duplicate key is name + email + contact number across both forms; duplicate submissions return `409`.
- Public page stays white with navy/slate/sky accents; mobile-compatible down to 320px; “Zonal Hub Membership” stays on one line.
- One admin login page; one dashboard with Overview / Media / Interpreters / Backups tabs.
- No VCS is initialized in this workspace: each task ends with a test checkpoint instead of a commit.

## Review Focus

- **Concurrent duplicate submissions:** two requests with the same identity at the same moment must produce exactly one row; the registry unique key must reject the loser.
- **Names with `'`, `-`, `Mc`, `Mac`, or repeated spaces:** display formatting must not corrupt identity matching, and the same name typed in different case/spacing must dedupe.
- **Phone/email variants:** `+233 24 123 4567`, `233241234567`, and an upper-case email with spaces must resolve to the same identity.
- **Admin access control:** missing/expired cookie, missing `X-Requested-With` on writes, and repeated wrong passwords must all be denied.
- **Backup safety:** data containing quotes, backslashes, or newlines must be escaped; `../` filenames must be rejected; retention must never delete the newest file.
- **Missing admin env:** the public form still works when `ADMIN_USER`/`ADMIN_PASSWORD` are blank; admin routes fail closed with a clear setup error.
- **Admin mobile layout:** login and dashboard tabs must not overflow at 320px.
- **Legacy table:** new submissions never write to `zonal_hub_membership`, but backups still include it.

---

### Task 1: Name formatting and identity key

**Files:**
- Create: `src/format.js`
- Test: `test/format.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `formatName(raw: string): string`
  - `identityKey(input: { name: string, email: string, phone: string }): string` — 64-char lowercase SHA-256 hex.
  - `maskPhone(phone: string): string` — `'•••• ' + last4`, or `'••••'` when shorter than 4.

- [ ] **Step 1: Write the failing test**

```js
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test test/format.test.js`
Expected: FAIL — `Cannot find module '../src/format.js'`.

- [ ] **Step 3: Implement `src/format.js`**

Use `node:crypto` for SHA-256. `formatName` normalizes NFC, trims, collapses whitespace, splits on spaces/hyphens/apostrophes, capitalizes each word, special-cases `o'`, `mc`, `mac`, and lowercases small particles (`de, da, van, von, der, den, bin, al, el`) unless first. `identityKey` uses NFKC + trim + collapse internal whitespace + lowercase for the name, NFKC + trim + lowercase for email, and phone with `[+\s().-]` removed, joined by `\u0000`.

- [ ] **Step 4: Run it to verify it passes**

Run: `node --test test/format.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 5: Checkpoint**

Run: `node --test test/format.test.js` and confirm 0 failures. No commit (no VCS).

---

### Task 2: Split schema, registry, transactional insert

**Files:**
- Modify: `src/db.js`
- Test: `test/db.test.js`

**Interfaces:**
- Consumes: `formatName`, `identityKey` from `src/format.js`.
- Produces:
  - `TABLES = { legacy, media, interpreters, registry, duplicateAttempts }` with exact names:
    `zonal_hub_membership`, `zonal_hub_media`, `zonal_hub_interpreters`, `zonal_hub_identity_registry`, `zonal_hub_duplicate_attempts`.
  - `ensureSchema(pool): Promise<void>` creates all five tables.
  - `insertMember(pool, value): Promise<{ id: number, memberType: 'media'|'interpreters' }>`
  - `DuplicateMemberError` class with `code === 'DUPLICATE_MEMBER'` and `identityKey` property; constructor is `new DuplicateMemberError(identityKey: string)`.
  - `recordDuplicateAttempt(pool, { member_type, identity_key, country }): Promise<number>`
  - `closePool(pool)`, `healthCheck(pool)` unchanged.
  - `CREATE_STATEMENTS` array of `CREATE TABLE IF NOT EXISTS` strings for backups.

- [ ] **Step 1: Write the failing test**

```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createPool, ensureSchema, closePool, insertMember, DuplicateMemberError, TABLES } from '../src/db.js';
import { loadConfig } from '../src/config.js';

const cfg = loadConfig();
let pool;

before(async () => { pool = createPool(cfg.db); await ensureSchema(pool); });
after(async () => { await closePool(pool); });
beforeEach(async () => {
  for (const t of [TABLES.media, TABLES.interpreters, TABLES.registry, TABLES.duplicateAttempts]) {
    await pool.query(`DELETE FROM \`${t}\``);
  }
});

const media = {
  member_type: 'media', name: 'Test Media', country: 'Ghana', region: 'Greater Accra',
  city: 'Accra', phone: '233241234567', email: 'media@example.com',
  skills: ['Video Editing'], languages: [],
};
const interp = {
  member_type: 'interpreters', name: 'Test Interpreter', country: 'Sierra Leone',
  region: 'Western', city: 'Freetown', phone: '23276123456', email: 'interp@example.com',
  skills: [], languages: ['Krio', 'English'],
};

test('creates every application table', async () => {
  const [rows] = await pool.query('SHOW TABLES');
  const names = rows.map((r) => Object.values(r)[0]);
  for (const t of Object.values(TABLES)) assert.ok(names.includes(t), `missing ${t}`);
});

test('routes media and interpreters to separate tables', async () => {
  const m = await insertMember(pool, media);
  const i = await insertMember(pool, interp);
  assert.equal(m.memberType, 'media');
  assert.equal(i.memberType, 'interpreters');
  const [[mRow]] = await pool.execute(`SELECT * FROM \`${TABLES.media}\` WHERE id = ?`, [m.id]);
  const [[iRow]] = await pool.execute(`SELECT * FROM \`${TABLES.interpreters}\` WHERE id = ?`, [i.id]);
  const parseJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
  assert.deepEqual(parseJson(mRow.skills), ['Video Editing']);
  assert.equal(mRow.languages, undefined);
  assert.deepEqual(parseJson(iRow.languages), ['Krio', 'English']);
  assert.equal(iRow.skills, undefined);
  const [[mCount]] = await pool.query(`SELECT COUNT(*) AS c FROM \`${TABLES.media}\``);
  const [[iCount]] = await pool.query(`SELECT COUNT(*) AS c FROM \`${TABLES.interpreters}\``);
  assert.equal(mCount.c, 1);
  assert.equal(iCount.c, 1);
});

test('rejects the same identity in the same form', async () => {
  await insertMember(pool, media);
  await assert.rejects(() => insertMember(pool, { ...media, name: '  TEST   MEDIA ' }), (err) => err instanceof DuplicateMemberError);
  const [[count]] = await pool.query(`SELECT COUNT(*) AS c FROM \`${TABLES.media}\``);
  assert.equal(count.c, 1);
});

test('rejects the same identity across forms', async () => {
  await insertMember(pool, media);
  await assert.rejects(
    () => insertMember(pool, { ...interp, name: media.name, email: media.email, phone: media.phone }),
    (err) => err instanceof DuplicateMemberError,
  );
});

test('concurrent duplicate inserts create exactly one row', async () => {
  const results = await Promise.allSettled([
    insertMember(pool, media),
    insertMember(pool, { ...media, name: '  test   media ', email: 'MEDIA@example.com' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter((r) => r.status === 'rejected' && r.reason instanceof DuplicateMemberError).length, 1);
  const [[count]] = await pool.query(`SELECT COUNT(*) AS c FROM \`${TABLES.media}\``);
  assert.equal(count.c, 1);
});

test('logs a duplicate attempt without storing PII', async () => {
  const id = await recordDuplicateAttempt(pool, {
    member_type: 'media', identity_key: 'a'.repeat(64), country: 'Ghana',
  });
  assert.ok(id > 0);
  const [[row]] = await pool.execute(`SELECT * FROM \`${TABLES.duplicateAttempts}\` WHERE id = ?`, [id]);
  assert.equal(row.identity_key, 'a'.repeat(64));
  assert.equal(row.email, undefined);
  assert.equal(row.name, undefined);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test test/db.test.js`
Expected: FAIL — missing exports / tables.

- [ ] **Step 3: Implement `src/db.js`**

Replace the single-table constants with `TABLES` and `CREATE_STATEMENTS`. Define:
- media/interpreter tables with `skills JSON NOT NULL` or `languages JSON NOT NULL`, `identity_key CHAR(64) NOT NULL`, unique `idx_identity`, plus country/region/city/created indexes.
- registry table: `identity_key CHAR(64) PRIMARY KEY`, `member_type ENUM(...)`, `member_id BIGINT UNSIGNED NOT NULL`, `created_at`.
- duplicate attempts table: `id`, `member_type`, `identity_key`, `country`, `created_at`; no name/email/phone columns.
- keep `TABLE = TABLES.legacy` and `CREATE_SCHEMA_SQL` for compatibility if imported elsewhere.

`insertMember` computes `const name = formatName(value.name)` and stores that; the identity key uses the formatted name. It uses one connection: `beginTransaction`, insert into the correct table with `JSON.stringify` for the applicable array and `null` for the other, insert registry with the new id, `commit`. On `err.code === 'ER_DUP_ENTRY'`, rollback and throw `new DuplicateMemberError(identityKey)`; any other error rolls back and rethrows; always release.

- [ ] **Step 4: Run it to verify it passes**

Run: `node --test test/db.test.js`
Expected: PASS, 5 tests; leaves no test rows because `beforeEach` clears the four new tables.

- [ ] **Step 5: Checkpoint**

Run: `node --test test/db.test.js` and confirm 0 failures.

---

### Task 3: Submission API — formatted names and 409 duplicates

**Files:**
- Modify: `src/validation.js`
- Modify: `src/routes/members.js`
- Modify: `public/js/app.js`
- Modify: `test/validation.test.js`
- Modify: `test/api.test.js`

**Interfaces:**
- Consumes: `formatName` from `src/format.js`; `insertMember`, `DuplicateMemberError`, `TABLES`, `recordDuplicateAttempt` from `src/db.js`.
- Produces: `validateMember` returns `value.name` already formatted; `POST /api/members` returns `409 { ok:false, error:'duplicate', message:'This name, email and contact number are already registered.' }`.

- [ ] **Step 1: Write failing validation test**

Add to `test/validation.test.js`:

```js
test('formats applicant names for display', () => {
  const r = validateMember({ ...validMedia, name: "  ama   o'brien-mensah " });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.name, "Ama O'Brien-Mensah");
});
```

- [ ] **Step 2: Write failing API tests**

Update `test/api.test.js` cleanup to delete from the new table + registry, and add:

```js
test('POST duplicate media -> 409 and only one row', async () => {
  const first = await call('POST', '/api/members', media);
  assert.equal(first.status, 201, JSON.stringify(first.json));
  try {
    const second = await call('POST', '/api/members', { ...media, name: '  api   media   tester ', email: ' MEDIA.TESTER@example.COM ' });
    assert.equal(second.status, 409, JSON.stringify(second.json));
    assert.equal(second.json.error, 'duplicate');
    const [[count]] = await pool.execute(
      'SELECT COUNT(*) AS c FROM `zonal_hub_media` WHERE email = ?', ['media.tester@example.com'],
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
      ...interp, name: media.name, email: media.email, phone: media.phone,
    });
    assert.equal(second.status, 409, JSON.stringify(second.json));
  } finally {
    await cleanup(first.json.id, 'media');
  }
});
```

`cleanup(id, type)` deletes from the matching new table, from `zonal_hub_identity_registry` by `member_id`/`member_type`, and from `zonal_hub_duplicate_attempts` by the identity key for that row.

- [ ] **Step 3: Run them to verify they fail**

Run: `node --test --test-name-pattern "formats applicant|duplicate" test/validation.test.js test/api.test.js`
Expected: FAIL — name not formatted; duplicates return `201`.

- [ ] **Step 4: Implement**

In `src/validation.js`, import `formatName`; in `validateName`, after cleaning and length checks, return `formatName(s)`. Keep the same error messages.

In `src/routes/members.js`, catch `DuplicateMemberError` before the generic catch:

```js
catch (err) {
  if (err instanceof DuplicateMemberError) {
    await recordDuplicateAttempt(pool, {
      member_type: result.value.member_type,
      identity_key: err.identityKey,
      country: result.value.country,
    }).catch(() => {});
    return res.status(409).json({
      ok: false,
      error: 'duplicate',
      message: 'This name, email and contact number are already registered.',
    });
  }
  console.error('[members] insert failed:', err && err.code ? err.code : 'error');
  return res.status(500).json({ ok: false, error: 'server_error' });
}
```

Give `DuplicateMemberError` an `identityKey` property in Task 2 (constructor accepts the key) so the route can log it without recomputing.

In `public/js/app.js`, handle `res.status === 409` before the generic error branch:

```js
} else if (res.status === 409) {
  showStatus('error', data.message || 'This name, email and contact number are already registered.');
}
```

Do not clear the form on a duplicate, so the applicant can correct a field.

- [ ] **Step 5: Run tests to verify they pass**

Run: `node --test test/validation.test.js test/api.test.js`
Expected: PASS; no leftover test rows in media, interpreters, registry, or duplicate attempts.

- [ ] **Step 6: Checkpoint**

Run: `npm test` and confirm the whole suite still passes before moving on.

---

### Task 4: Admin auth module and config

**Files:**
- Create: `src/auth.js`
- Create: `test/auth.test.js`
- Create: `.env.example`
- Modify: `src/config.js`
- Modify: `test/validation.test.js` only if config tests live there (prefer a new `test/config.test.js` if needed)

**Interfaces:**
- Consumes: `node:crypto`.
- Produces:
  - `SESSION_COOKIE = 'zh_session'`
  - `createAuth({ user, password, ttlMs = 8 * 60 * 60 * 1000, maxFailures = 5, windowMs = 15 * 60 * 1000, now = () => Date.now() })`
  - Returned object: `configured: boolean`, `verifyCredentials(username, password): boolean`, `createSession(): { token, expiresAt }`, `getSession(token): { user, expiresAt } | null`, `destroySession(token): void`, `allowAttempt(ip): boolean`, `recordFailure(ip): void`, `clearFailures(ip): void`, `get user(): string`.
  - `loadConfig(env)` additionally returns `admin: { user, password }`, `backup: { dir, keep, intervalHours }`.

- [ ] **Step 1: Write the failing test**

```js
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
```

- [ ] **Step 2: Run it to verify it fails**

Run: `node --test test/auth.test.js`
Expected: FAIL — missing module/exports.

- [ ] **Step 3: Implement**

`src/auth.js`:
- Hash `password` at construction with `scryptSync(password, randomBytes(16), 64, { N: 16384, r: 8, p: 1 })`; store salt + hash. `verifyCredentials` hashes the candidate with the same salt and compares with `timingSafeEqual`.
- Session token = `randomBytes(32).toString('base64url')`; store `sha256(token)` in a `Map` with `{ user, expiresAt }`. `getSession` removes expired entries.
- Throttle map `ip -> { count, resetAt }`; `allowAttempt` returns false when `count >= maxFailures` and `now() < resetAt`.
- Export `SESSION_COOKIE`.

`src/config.js`: add `admin` and `backup` fields; `BACKUP_DIR` defaults to `path.join(process.cwd(), 'backups')`, `BACKUP_KEEP` defaults to 30, `BACKUP_INTERVAL_HOURS` defaults to 24. Import `node:path`.

`.env.example`: list every key the app reads (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `PORT`, `NODE_ENV`, `ADMIN_USER`, `ADMIN_PASSWORD`, `SECRET_KEY`, `BACKUP_DIR`, `BACKUP_KEEP`, `BACKUP_INTERVAL_HOURS`) with empty/placeholder values only. Never include a real credential.

- [ ] **Step 4: Run it to verify it passes**

Run: `node --test test/auth.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 5: Checkpoint**

Run: `node --test test/auth.test.js` and confirm 0 failures.

---

### Task 5: Admin routes + analytics API

**Files:**
- Create: `src/analytics.js`
- Create: `src/routes/admin.js`
- Create: `test/analytics.test.js`
- Create: `test/admin-api.test.js`
- Modify: `src/server.js`

**Interfaces:**
- Consumes: `TABLES` from `src/db.js`, `createAuth` from `src/auth.js`, `loadConfig` from `src/config.js`.
- Produces:
  - `getOverview(pool)` → `{ totals:{all,media,interpreters,last7,last30,duplicates,countries}, series:[{date,count}], countries:[{country,count}], recent:[row], duplicateAttempts:[{id,member_type,country,created_at}] }`.
  - `getBreakdown(pool, memberType)` → `{ totals:{all,last7,last30}, series, countries, regions, cities, skills?, languages?, recent }`.
  - `searchMembers(pool, { memberType, q='', country='', from='', to='', page=1, pageSize=25 })` → `{ rows, total, page, pageSize }`.
  - `toCsv(rows)` → CSV string with header and escaped fields.
  - `adminRouter({ pool, auth, config })` mounted in `createApp`.
  - `createApp({ pool, auth, config })` accepts optional `auth`/`config` (defaults from `loadConfig()`).
  - Routes: `GET /admin/login`, `GET /admin`, `POST /admin/api/login`, `POST /admin/api/logout`, `GET /admin/api/session`, `GET /admin/api/overview`, `GET /admin/api/breakdown/:type`, `GET /admin/api/submissions/:type`, `GET /admin/api/export/:type` (accepts `media` or `media.csv`).

- [ ] **Step 1: Write failing analytics tests**

Use a real pool like `test/api.test.js`. Insert one media and one interpreter, then assert:
- `getOverview` totals `{all:2, media:1, interpreters:1}`, `recent.length === 2`, and `duplicateAttempts` is an array.
- `getBreakdown(pool,'media').skills` includes `{ name:'Video Editing', count:1 }`; interpreters languages include `Krio`.
- `searchMembers(pool,{memberType:'media', q:'Media'})` returns the media row and `total === 1`.
- `toCsv([{...}])` quotes a value containing a comma/quote.
- Clean both tables + registry after.

- [ ] **Step 2: Write failing admin API tests**

Create an app with `createApp({ pool, auth: createAuth({ user:'testadmin', password:'testpass' }) })`, insert one media and one interpreter for the data assertions, and clean them plus registry/duplicate-attempt rows afterward. Assert:
- `GET /admin` without cookie → `302` to `/admin/login`.
- `POST /admin/api/login` wrong → `401`; correct → `200` plus `set-cookie` containing `HttpOnly` and `SameSite=Strict`.
- `GET /admin/api/session` with cookie → `200 {ok:true,user:'testadmin'}`.
- `GET /admin/api/overview` with cookie → `200` and numeric totals.
- `GET /admin/api/breakdown/media` with cookie → `200`.
- `GET /admin/api/submissions/media?q=API` with cookie → `200` and masked phone (no full digits).
- `GET /admin/api/export/media.csv` with cookie → `200`, `content-type` CSV.
- `POST /admin/api/backups` with cookie but no `X-Requested-With` → `403`.
- Five wrong logins from the same IP → the fifth/sixth returns `429`.
- `createAuth({ user:'', password:'' })` app login → `503 {ok:false,error:'admin_not_configured'}`.
- `GET /admin/api/submissions/notatype` with cookie → `400`.

- [ ] **Step 3: Run to verify they fail**

Run: `node --test test/analytics.test.js test/admin-api.test.js`
Expected: FAIL — missing modules/routes.

- [ ] **Step 4: Implement analytics**

`src/analytics.js`:
- Generate 30 `YYYY-MM-DD` buckets in JS; query `SELECT DATE(created_at) AS d, COUNT(*) AS c ... GROUP BY d` and map.
- Overview counts via `SELECT COUNT(*)` per table; last7/last30 with `created_at >= NOW() - INTERVAL 7 DAY`; countries via `GROUP BY country`; recent via `UNION ALL` ordered by `created_at DESC LIMIT 10`; duplicate attempts via `SELECT id, member_type, country, created_at FROM ... ORDER BY created_at DESC LIMIT 10`.
- Breakdown queries per type with whitelisted table names; JSON arrays parsed defensively (`typeof v === 'string' ? JSON.parse(v) : v`).
- `searchMembers` uses `WHERE` clauses built from whitelisted columns only; parameters bound; `LIKE` applies to `name`, `email`, `city`, and `region`; `from`/`to` accept only `YYYY-MM-DD` (invalid values ignored); `page` is clamped `>=1`; `pageSize` clamped `1..100`; `LIMIT ? OFFSET ?` receives numbers. Count query mirrors filters. Reject unknown `memberType` before building SQL.
- `toCsv` escapes `"` as `""`, wraps fields containing `",\n`, and prefixes a UTF-8 BOM (`\uFEFF`) so Excel opens it correctly.

- [ ] **Step 5: Implement admin routes**

`src/routes/admin.js`:
- `requireAuth` reads `SESSION_COOKIE`, calls `auth.getSession`, returns `401 {ok:false,error:'unauthorized'}` when absent/expired.
- CSRF guard for authenticated non-GET/HEAD routes (logout, backups): require `req.get('x-requested-with') === 'XMLHttpRequest'`, else `403 {ok:false,error:'missing_csrf_header'}`. Login is excluded from the CSRF guard because no session exists yet.
- Login: reject when `auth.configured === false` with `503 {ok:false,error:'admin_not_configured'}`; throttle by `req.ip`; wrong credentials `401`; success sets cookie via `res.cookie` (httpOnly, sameSite:'strict', secure only production, maxAge 8h) and returns `{ok:true,user}`.
- Logout clears the cookie and destroys the token.
- `/admin` serves `views/admin.html` when authenticated, otherwise redirects to `/admin/login`; `/admin/login` serves `views/admin-login.html` when unauthenticated, otherwise redirects to `/admin`. Resolve `views/` from `src/routes/admin.js` (`path.join(__dirname, '..', '..', 'views')`). The protected HTML must stay **outside** `public/` so `express.static` cannot bypass auth.
- Analytics/backup routes return JSON; mask phone in submission list **and overview recent** responses using `maskPhone`; CSV returns full authorized rows.

`src/server.js`: `createApp({ pool, auth, config = loadConfig() })`, create `auth` if not supplied, mount `adminRouter` **before** `express.static` so `/admin` is not shadowed.

- [ ] **Step 6: Run to verify they pass**

Run: `node --test test/analytics.test.js test/admin-api.test.js`
Expected: PASS. Then run `npm test`.

- [ ] **Step 7: Checkpoint**

Confirm no leftover rows and 0 failures across the suite.

---

### Task 6: Backup engine, scheduler, endpoints, CLI

**Files:**
- Create: `src/backups.js`
- Create: `src/backup-cli.js`
- Create: `test/backups.test.js`
- Modify: `src/routes/admin.js`
- Modify: `src/server.js`
- Modify: `package.json` (add `"backup": "node src/backup-cli.js"`)

**Interfaces:**
- Consumes: `TABLES`, `CREATE_STATEMENTS` from `src/db.js`; `loadConfig` from `src/config.js`.
- Produces:
  - `backupName(now: Date): string` → `zonal-hub-YYYYMMDDTHHMMSSZ.sql`.
  - `isSafeBackupName(name: string): boolean` — only `^zonal-hub-[0-9]{8}T[0-9]{6}Z(?:-[0-9]+)?\.sql$`.
  - `escapeSqlLiteral(value): string` — `NULL`, numbers unchanged, strings `'...'` with `\` → `\\` and `'` → `''`.
  - `createBackup(pool, { dir, now?, keep? }): Promise<{ name, path, bytes }>`.
  - `listBackups(dir): Promise<Array<{ name, size, createdAt }>>` newest first.
  - `pruneBackups(dir, keep=30): Promise<string[]>` deletes oldest beyond `keep`.
  - `readBackup(dir, name): Promise<Buffer>` throws on unsafe names.
  - `startBackupScheduler({ pool, config, logger }): { stop(): void, ready: Promise<void> }` — resolves `ready` after the startup check, creates one backup at startup if none exists for today, then repeats every `intervalHours`.
  - Admin endpoints: `GET /admin/api/backups`, `POST /admin/api/backups`, `GET /admin/api/backups/:name`.

- [ ] **Step 1: Write failing backup tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPool, ensureSchema, closePool, insertMember, TABLES } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import { createBackup, listBackups, pruneBackups, readBackup, escapeSqlLiteral, isSafeBackupName } from '../src/backups.js';

test('escapes SQL literals safely', () => {
  assert.equal(escapeSqlLiteral(null), 'NULL');
  assert.equal(escapeSqlLiteral(42), '42');
  assert.equal(escapeSqlLiteral("O'Brien"), "'O''Brien'");
  assert.equal(escapeSqlLiteral('a\\b'), "'a\\\\b'");
});

test('rejects unsafe backup names', async () => {
  assert.equal(isSafeBackupName('../evil.sql'), false);
  assert.equal(isSafeBackupName('zonal-hub-20261202T143000Z.sql'), true);
  await assert.rejects(() => readBackup(os.tmpdir(), '../evil.sql'));
});
```

Add a DB-backed test that creates a temp dir, inserts a row named `O'Brien`, calls `createBackup`, reads the file, and asserts it contains ``CREATE TABLE IF NOT EXISTS `zonal_hub_media` ``, ``CREATE TABLE IF NOT EXISTS `zonal_hub_membership` ``, and `'O''Brien'`, then prunes and checks only the newest `keep` files remain. Also test `startBackupScheduler({ pool, config: { backup: { dir, keep: 30, intervalHours: 24 } } })`: `await ready`, `stop()`, and assert exactly one file exists. Clean rows and temp dir after.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test test/backups.test.js`
Expected: FAIL — missing module.

- [ ] **Step 3: Implement backup engine**

`createBackup`:
- `mkdir(dir, { recursive: true })`.
- Select all rows from each table in `TABLES` (legacy + four new).
- Build SQL: header comment with UTC timestamp, `CREATE_STATEMENTS.join('\n')`, then per table `INSERT INTO \`table\` (\`col\`,...) VALUES (...);` (one row per statement is fine at this scale).
- Derive columns from `SHOW COLUMNS FROM \`table\`` or from a fixed column list per table; quote identifiers.
- Write to `name.tmp`, rename to final name; if the name exists, append `-1`, `-2`.
- Call `pruneBackups(dir, keep)` and return metadata.

`pruneBackups`: sort by filename timestamp descending; keep first `keep`; `unlink` the rest; ignore `ENOENT`.

`startBackupScheduler`: run the startup check immediately, expose that work as `ready`, then use `setInterval(..., intervalHours*3600*1000)` and call `.unref()` so tests/CLI can exit. The startup check creates a backup only if `listBackups` has no file whose date prefix matches today. Catch startup errors in `ready` and log only the error code, never row data. `src/server.js` should not await `ready` in a way that blocks listening, but must avoid an unhandled rejection.

- [ ] **Step 4: Implement CLI + endpoints**

`src/backup-cli.js`: load config, create pool, `createBackup(pool, config.backup)`, print only the filename and byte count, close pool. Never print row data or credentials.

`src/routes/admin.js`: add authenticated backup routes; `POST` requires CSRF header; `GET /admin/api/backups` returns `{ name, size, createdAt }` only (never an absolute path); download uses `readBackup` and `res.download`/`res.sendFile` with `Content-Disposition`, never trusts the raw path.

`src/server.js`: in `start()` only, call `startBackupScheduler({ pool, config })`; do not start it in `createApp` so tests stay deterministic.

- [ ] **Step 5: Run to verify they pass**

Run: `node --test test/backups.test.js test/admin-api.test.js`
Expected: PASS. Then `npm test`.

- [ ] **Step 6: Checkpoint**

Run `npm run backup` once; confirm it prints only a filename and leaves one `.sql` file in `backups/`.

---

### Task 7: Admin login page + dashboard UI

**Files:**
- Create: `views/admin-login.html`
- Create: `views/admin.html`
- Create: `public/css/admin.css`
- Create: `public/js/admin.js`
- Modify: `test/ui.test.js` (or create `test/admin-ui.test.js`; prefer extending `ui.test.js` to reuse its CDP harness)

**Interfaces:**
- Consumes: `/admin/api/*` endpoints from Tasks 4–6; `public/css/tokens.css`.
- Produces: a single login page at `/admin/login`, one dashboard at `/admin` with tabs `Overview`, `Media`, `Interpreters`, `Backups`.

- [ ] **Step 1: Write failing browser tests**

In the existing CDP harness, pass `auth: createAuth({ user: 'admin-test', password: 'admin-test-pass' })` and `config: { backup: { dir: tempDir, keep: 30, intervalHours: 24 } }` into `createApp`. Add tests:
- `/admin/login` at 320/375/414: `document.documentElement.scrollWidth - window.innerWidth <= 1`; username/password fields exist.
- Login flow: fill `#admin-user`, `#admin-password`, click `#admin-login-btn`, wait for URL ending `/admin`; dashboard has four tab buttons with labels.
- `/admin` at 320/375/414: no horizontal overflow; tab strip stays inside the viewport.
- Dashboard shell renders without uncaught page errors even when analytics calls fail (mock pool).

- [ ] **Step 2: Run to verify they fail**

Run: `node --test --test-name-pattern "admin" test/ui.test.js`
Expected: FAIL — pages return 404 or missing elements.

- [ ] **Step 3: Build `views/admin-login.html`**

One centered card: logo, “Admin Access”, username, password, submit button with Lucide `log-in`, error paragraph with `role="alert"`. Link back to `/`. Load `/css/tokens.css`, `/css/admin.css`, `/js/vendor/lucide.min.js`, `/js/admin.js` with `data-page="login"`.

- [ ] **Step 4: Build `views/admin.html`**

Header: logo, “Zonal Hub Membership — Admin”, signed-in user, logout button. Tabs `role="tablist"`: Overview / Media / Interpreters / Backups. Panels:
- Overview: KPI cards, 30-day bar chart, country bars, recent activity table, recent duplicate attempts.
- Media: KPI cards, 30-day chart, country/region/city bars, skills bars, searchable table, export link.
- Interpreters: same structure with languages bars.
- Backups: “Back up now” button, file table with size/date/download, retention note.
Load `/css/tokens.css`, `/css/admin.css`, `/js/vendor/lucide.min.js`, `/js/admin.js` with `data-page="dashboard"`.

- [ ] **Step 5: Build `public/css/admin.css`**

Reuse tokens: white background, navy/slate/sky accents, Fraunces headings, hairline `--color-rule`, `--radius-lg` cards, 4pt spacing. Mobile-first: tabs wrap/scroll internally but never overflow the page; tables use a bounded `.table-scroll` wrapper; KPI grid `repeat(auto-fit, minmax(140px, 1fr))`; bars are CSS widths from JSON percentages. No external fonts/CDNs beyond what the public page already uses.

- [ ] **Step 6: Build `public/js/admin.js`**

- `data-page="login"`: submit JSON to `/admin/api/login`; on success `location.assign('/admin')`; on `401` show “Invalid username or password.”; on `429` show “Too many attempts. Try again later.”; disable button while pending.
- `data-page="dashboard"`: guard `GET /admin/api/session`; if `401`, redirect to `/admin/login`. Tab switching updates `aria-selected`/`hidden`. Fetch overview/breakdown on tab activation; render KPI text, CSS bars, and tables with `textContent` (never `innerHTML` for data). Search form calls `/admin/api/submissions/:type` with query params; export link points to `/admin/api/export/:type.csv?...`. Backups tab lists files, “Back up now” posts with `X-Requested-With: XMLHttpRequest`. Logout posts and redirects. All fetch failures render an empty/error state instead of throwing.
- Mask phone display is already done server-side; never render raw HTML from names.

- [ ] **Step 7: Run browser tests**

Run: `node --test --test-name-pattern "admin" test/ui.test.js`
Expected: PASS, including 320px overflow checks.

- [ ] **Step 8: Checkpoint**

Run `npm test` and confirm 0 failures.

---

### Task 8: Public admin link, docs, migration message, full verification

**Files:**
- Modify: `public/index.html`
- Modify: `public/css/styles.css`
- Modify: `README.md`
- Modify: `src/migrate.js`
- Modify: `.superpowers/sdd/2026-11-30-zonal-hub-membership-form/smoke.mjs`
- Modify: `.superpowers/sdd/2026-11-30-zonal-hub-membership-form/progress.md`

**Interfaces:**
- Consumes: all prior tasks.
- Produces: a small `Admin` link just below the public form; docs and smoke coverage for the new behavior.

- [ ] **Step 1: Add the public link just below the form**

In `public/index.html`, immediately after `</form>` (inside the form's section, before the footer), add:

```html
<p class="admin-entry"><a class="admin-link" href="/admin">Admin</a></p>
```

Style `.admin-entry` as a small, right-aligned or centered block with tight top spacing, and `.admin-link` as a quiet 12–13px navy link with a visible focus ring. It must sit just below the form, not in the footer, and must not introduce horizontal overflow at 320px.

- [ ] **Step 2: Update docs**

README: describe the two new tables, the identity registry, name formatting, 409 duplicate behavior, admin login (`/admin`, env credentials), dashboard tabs, backup directory/retention/CLI, and the fact that legacy `zonal_hub_membership` is retained but unused. Keep every existing field/phone rule accurate. Never paste credential values.

`src/migrate.js`: print that all five tables are ready (legacy + media + interpreters + registry + duplicate attempts), still additive-only.

- [ ] **Step 3: Update smoke test**

`smoke.mjs`: post one media and one interpreter with distinct identities; post the same media identity again and expect `409`; expect invalid `422`; clean rows from the new tables, registry, and duplicate attempts by the test identity; assert 0 leftovers. Health and languages checks stay.

- [ ] **Step 4: Run the full suite**

Run: `npm test`
Expected: all tests pass (existing 88 plus new tests), 0 failures.

- [ ] **Step 5: Restart and run the live smoke**

Stop any listener on port 3000, start `node src/server.js` detached, run:
`node .superpowers/sdd/2026-11-30-zonal-hub-membership-form/smoke.mjs`
Expected: health `{"ok":true,"db":"up"}`, media `201`, interpreters `201`, duplicate `409`, invalid `422`, `smoke_exit=0`, 0 leftover rows.

- [ ] **Step 6: Live browser probe**

Use the existing CDP probe pattern to check `/`, `/admin/login`, and `/admin` at 320/375/414/768/1024: 0 horizontal overflow, 0 console page errors, login redirects correctly, dashboard tabs present. Create one backup from the admin endpoint and verify the file appears in `backups/`; do not print file contents or credentials.

- [ ] **Step 7: Update the progress ledger**

Record the split tables, registry dedupe, name formatting, auth, dashboard tabs, backup behavior, test counts, smoke result, and any residual risk (e.g. in-memory sessions reset on restart). Then report completion to the human partner.
