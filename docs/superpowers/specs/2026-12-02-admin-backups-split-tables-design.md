# Design Spec — Split Tables, Backups, Deduplication & Admin Dashboard

Date: 2026-12-02
Status: **awaiting approval**
Scope: additive architecture change to the Zonal Hub Membership app.

## Context / current state

- Node 22, Express 5, `mysql2/promise`, vanilla HTML/CSS/JS, no build step.
- One legacy table `zonal_hub_membership` holds both form types in `zonal_hub_membership` (currently **0 rows**, MySQL 8.0.26).
- Public form at `/`; health/languages at `/api/*`; no auth, no admin UI, no backup.
- Phone now requires a leading `+` and a country code matching the selected country.
- Constraints that remain: additive schema only (`CREATE TABLE IF NOT EXISTS`, never drop/alter/truncate), no hardcoded or printed secrets, DB credentials from `.env`, mobile-compatible UI, white page background with navy/slate/sky accents.

## Decisions from the human partner

1. **Backups:** automatic daily backup **plus** an admin “Back up now” button; timestamped SQL files in a local `backups/` folder; keep the newest 30; downloadable from admin. Pure Node export of our own tables — no `mysqldump` dependency.
2. **Admin login:** credentials from `.env` (`ADMIN_USER`, `ADMIN_PASSWORD`); password hashed with scrypt at startup; httpOnly session cookie. No plaintext password in MySQL.
3. **Names:** normalize applicant names to a proper display format on save (`ama mensah` → `Ama Mensah`), collapsing extra spaces and handling `O'...` / `Mc...` / `Mac...`. Admin lists show the formatted name.
4. **Duplicates:** reject a submission when the same **name + email + contact number** already exists, across **both** forms, with a clear error.

## Data model (new tables; legacy table untouched)

### `zonal_hub_media`
`id BIGINT UNSIGNED PK AUTO_INCREMENT`, `name VARCHAR(160)`, `country ENUM('Ghana','Liberia','Sierra Leone')`, `region VARCHAR(160)`, `city VARCHAR(160)`, `phone VARCHAR(20)`, `email VARCHAR(254)`, `skills JSON NOT NULL`, `identity_key CHAR(64)`, `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`.
Indexes: `idx_country`, `idx_region`, `idx_city`, `idx_created`, `UNIQUE idx_identity (identity_key)`.

### `zonal_hub_interpreters`
Same columns as above, but `languages JSON NOT NULL` instead of `skills`.
Same indexes.

### `zonal_hub_identity_registry`
`identity_key CHAR(64) PRIMARY KEY`, `member_type ENUM('media','interpreters')`, `member_id BIGINT UNSIGNED`, `created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`.
This shared registry makes cross-form duplicate detection **atomic**: the insert into the target table and the registry insert happen in one transaction. A unique-key collision means “already registered” and rolls the whole submission back — no race between two simultaneous requests.

### `zonal_hub_duplicate_attempts`
`id BIGINT UNSIGNED PK AUTO_INCREMENT`, `member_type`, `identity_key CHAR(64)`, `country`, `created_at`.
Logs rejected duplicate attempts so the dashboard can report them. No PII is stored here beyond the one-way identity hash and country.

The legacy `zonal_hub_membership` table is left in place and is **not written to**. It is empty today, so there is no backfill. It is still included in backups.

## Name formatting & identity normalization

Shared helper `src/format.js`, mirrored in `public/js/app.js`:

- Trim, collapse repeated whitespace, then title-case each word (also after `-` and `'`).
- Preserve common particles/capitalization: `o'brien` → `O'Brien`, `mccarthy` → `McCarthy`, `macdonald` → `MacDonald`.
- Store the **formatted** name; the success message and admin use it.
- Identity key = SHA-256 of `formattedName.toLowerCase() + '\u0000' + email.trim().toLowerCase() + '\u0000' + canonicalPhoneDigits`. Unicode NFKC + lowercase applied before hashing. The raw key is never shown in the UI.

## Submission flow (client + server)

1. Client validates as today, mirrors name formatting and phone rules.
2. Server validates with `validateMember` (unchanged rules), then computes formatted name + identity key.
3. Transaction: insert into the correct table → insert into registry → commit.
4. On registry duplicate key: rollback, log a duplicate attempt, answer `409 { ok: false, error: 'duplicate', message: 'This name, email and contact number are already registered.' }`.
5. Success stays `201 { ok: true, id }`. Invalid stays `422`. Generic failure stays `500`.
6. New table-specific inserts expose `insertMediaMember` / `insertInterpreterMember`; `insertMember` is kept as a thin compatibility wrapper only if needed by existing tests.

## Admin authentication

- `.env` already contains `ADMIN_USER`, `ADMIN_PASSWORD` and `SECRET_KEY`; these are reused as-is. Values are never echoed into chat or logs.
- Password is scrypt-hashed in memory at startup with a per-start random salt; comparison uses `crypto.timingSafeEqual`.
- Login: `POST /admin/api/login` with JSON credentials → sets `zh_session` cookie: httpOnly, SameSite=Strict, Path=/, 8-hour expiry, `Secure` only when `NODE_ENV=production`.
- Logout: `POST /admin/api/logout`.
- Session tokens are random 32-byte values; only their SHA-256 hash is kept in memory.
- In-memory per-IP login throttle: 5 failures per 15 minutes.
- All `/admin/api/*` state-changing calls require the session cookie plus `X-Requested-With: XMLHttpRequest` header (CSRF hardening on top of SameSite=Strict).
- If admin env vars are missing, admin routes return a clear setup error while the public form keeps working.

## Admin UI (`/admin/login`, `/admin`)

- **One login page, one dashboard.** No separate admin areas per form.
- Same design language as the public form: white background, Fraunces display headings, navy/slate/sky accents, hairline rules, rounded cards, Lucide icons, responsive down to 320px.
- A small, quiet **Admin** link sits directly below the form (above the footer), not inside the footer. It points to `/admin`.
- Login page: username + password, clear error state, no credential hints.
- Dashboard top-level tabs: **Overview**, **Media**, **Interpreters**, **Backups**.
  - **Overview:** total submissions, Media count, Interpreters count, new in 7 days, new in 30 days, duplicate blocks, countries represented, submissions over time (last 30 days), country distribution, recent activity across both forms.
  - **Media tab:** media KPIs, submissions over time, country/region/city breakdown, Skills popularity bars for the five fixed skills, searchable/filterable/paginated media submissions table, CSV export of the filtered media set.
  - **Interpreters tab:** interpreter KPIs, submissions over time, country/region/city breakdown, top 12 languages, searchable/filterable/paginated interpreter submissions table, CSV export of the filtered interpreter set.
  - **Backups tab:** list of files with size/date, “Back up now”, download link, retention info.
- Recent-submission tables show formatted names and masked contact in list view (last 4 digits shown).
- Charts use inline CSS bars / generated SVG from JSON only — no chart library or CDN.
- Admin HTML lives in `views/` (not `public/`) so static serving cannot bypass the login gate.

## Backup implementation

- `src/backups.js`:
  - `createBackup(pool, { dir })` writes `zonal-hub-YYYYMMDDTHHMMSSZ.sql` containing `CREATE TABLE IF NOT EXISTS` plus escaped `INSERT` statements for all five tables (legacy + four new).
  - Escaping is done by a small tested SQL-literal escaper; values are never interpolated raw.
  - `listBackups(dir)` returns newest-first metadata; `pruneBackups(dir, keep = 30)` deletes older files.
  - `readBackup(dir, name)` validates the name with a strict basename regex before reading.
- Scheduler: run once at startup (if no backup for today) then every `BACKUP_INTERVAL_HOURS` (default 24). `BACKUP_DIR` defaults to `<project>/backups`.
- Admin endpoints: `GET /admin/api/backups`, `POST /admin/api/backups`, `GET /admin/api/backups/:name`.
- CLI: `npm run backup` creates/prunes one backup and reports the filename only.

## Files expected to change

- New: `src/format.js`, `src/backups.js`, `src/auth.js`, `src/routes/admin.js`, `views/admin.html`, `views/admin-login.html`, `public/css/admin.css`, `public/js/admin.js`, tests for each.
- Modified: `src/db.js`, `src/validation.js`, `src/routes/members.js`, `src/server.js`, `src/config.js`, `src/migrate.js`, `public/index.html`, `public/js/app.js`, `README.md`, `.env.example`.
- `.env` (credentials only), `backups/` (generated files).

## Verification plan

- TDD: RED tests first for name formatting, identity/deduplication (including concurrent-simulation), table routing, auth, backup escaping/pruning, and admin UI geometry.
- `npm test` must pass (unit + real-DB integration; inserted rows cleaned up).
- Live smoke: media 201, interpreters 201, duplicate 409, invalid 422, health up, 0 leftover rows.
- Live browser probe: admin login, dashboard renders sections, 0 horizontal overflow at 320/375/414/768/1024, 0 console errors.
- Backup probe: create → list → download → prune; verify file contains both new table schemas and no plaintext admin password.
- Never print `.env` secrets or backup file contents in chat.

## Out of scope

- Multi-admin management UI, password reset email, role/permission levels.
- Restoring a backup through the UI (files are downloadable; restore is a CLI/DB operation).
- Changing the legacy table schema or deleting it.
