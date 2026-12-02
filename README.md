# Zonal Hub Membership

**ESTABLISHMENT OF TECHNICAL WORKFORCE FOR GLOBAL GOSPEL OUTREACH — ZONAL HUB MEMBERSHIP**

A full-stack, premium, accessible membership form with separate **Media** and **Interpreters** tracks, duplicate protection, automatic SQL backups, and a single-login admin dashboard. Submissions are validated and persisted to **MySQL** (`smatmedia`).

- **Stack:** Node.js 22 · Express 5 · `mysql2` (promise pool) · vanilla HTML/CSS/JS · `node:test`. No build step. No frontend framework.
- **Spec:** `docs/superpowers/specs/2026-12-02-admin-backups-split-tables-design.md`
- **Plan:** `docs/superpowers/plans/2026-12-02-admin-backups-split-tables.md`

## Requirements

Node.js ≥ 22 and a reachable MySQL server for local development. Docker Compose is the fastest way to run the app and MySQL together.

## Local setup

```bash
npm install
cp .env.example .env        # then edit .env with real MySQL/admin values
npm run migrate             # additive CREATE TABLE IF NOT EXISTS; safe to re-run
npm start                   # http://localhost:3000
```

Run the test suite against a real `smatmedia` database:

```bash
npm test
```

### Environment (`.env`, never committed)

| Key | Default | Notes |
| --- | --- | --- |
| `DB_HOST` | `localhost` | MySQL host |
| `DB_PORT` | `3306` | MySQL port |
| `DB_USER` | `root` | MySQL user |
| `DB_PASSWORD` | *(empty)* | **secret; env only** |
| `DB_NAME` | `smatmedia` | database; must exist |
| `PORT` | `3000` | local web server port; Docker overrides this to `3004` |
| `NODE_ENV` | `development` | |
| `COOKIE_SECURE` | `true` in production | set `false` only for plain-HTTP local Docker; `true` behind HTTPS |
| `ADMIN_USER` | *(empty)* | admin dashboard username |
| `ADMIN_PASSWORD` | *(empty)* | admin dashboard password **secret** |
| `SECRET_KEY` | *(empty)* | reserved deployment secret; never logged |
| `BACKUP_DIR` | `./backups` | SQL backup directory |
| `BACKUP_KEEP` | `30` | newest backup files retained |
| `BACKUP_INTERVAL_HOURS` | `24` | automatic backup interval |

**No secrets are hardcoded, logged, or sent to the browser.** `.env` is read at runtime and excluded by `.gitignore`/`.dockerignore`.

## Docker (port 3004)

```bash
docker compose up --build -d
# app: http://localhost:3004
# admin: http://localhost:3004/admin
docker compose logs -f app
docker compose down
```

Compose starts the app on **3004** and a MySQL 8 service behind it. The app container sets `PORT=3004` and `DB_HOST=db`; `.env` supplies the database password and admin credentials. MySQL data and SQL backups use named volumes, so `docker compose down` (without `-v`) keeps them.

The bundled MySQL service uses `DB_USER=root` inside Compose. To point the app at an external MySQL server, run it directly with `npm start` and your own `DB_*` values.

Compose defaults `COOKIE_SECURE=false` because the container serves plain HTTP on `:3004`. If you put HTTPS in front of it, set `COOKIE_SECURE=true` in `.env` so the admin session cookie is marked `Secure`.

## Scripts

- `npm start` — start the server (also bootstraps the schema and scheduler).
- `npm run dev` — alias for `npm start`.
- `npm run migrate` — create all five `zonal_hub_*` tables if missing (additive only; never drops/alters).
- `npm run backup` — write one timestamped SQL backup now; prints only the filename and size.
- `npm test` — run the `node:test` suite (unit, API, database, backup, and browser tests where Chrome/Edge is available).

## Form fields

**Both tabs:** Name (text only; stored in formatted display form) · Country (Ghana / Liberia / Sierra Leone) · Region / County / Province · City · Phone Number · Email Address.

**Phone rule:** international format with a leading `+`; the country code must match the selected Country (`Ghana +233`, `Liberia +231`, `Sierra Leone +232`); 8–15 digits including the code; stored as canonical digits.

**Media tab:** Skills (select all that apply): Video Editing · Audio Editing · Graphic Designing · On-Air Presentation · Social Media Management.

**Interpreters tab:** Languages (searchable, multi-select): local languages from Liberia, Sierra Leone and Ghana, plus **English** and **French**. Curated seed list in `src/data/languages.js`.

## Duplicate protection

Each form writes to its own table. A shared identity registry enforces a unique key across **both** forms using normalized name + email + contact number.

- Names are formatted on save: `ama mensah` → `Ama Mensah`; apostrophes, hyphens, `Mc`/`Mac`, and particles are preserved.
- Identity comparison ignores case, surrounding/internal whitespace, email case, and phone separators.
- A duplicate submission returns `409` with `{ok:false,error:"duplicate"}`.
- Duplicate attempts are logged without storing name, email, or phone.

## Admin dashboard

Visit `/admin` and sign in with `ADMIN_USER` / `ADMIN_PASSWORD` from `.env`.

- **Overview** — totals, 7/30-day intake, 30-day chart, country distribution, recent submissions, duplicate attempts.
- **Media** — KPIs, chart, country/region/city and skills breakdowns, searchable table, CSV export.
- **Interpreters** — same view with language breakdowns and its own table/export.
- **Backups** — “Back up now”, file list with size/date, and authenticated downloads.

Sessions are httpOnly, `SameSite=Strict`, expire after 8 hours, and live in memory (a server restart signs everyone out). Authenticated writes require the `X-Requested-With: XMLHttpRequest` header. Phone numbers are masked in dashboard lists; CSV export is available only to a signed-in admin.

## API

- `GET /api/health` → `200 {ok:true,db:"up"}` / `503 {ok:false,db:"down"}`
- `GET /api/languages` → `{countries, always, languages}`
- `POST /api/members` (JSON) → `201 {ok:true,id}` · `409 {ok:false,error:"duplicate_member"}` · `422 {ok:false,errors}` · `400`/`413`/`500 {ok:false,error}`
  - `member_type`: `media` | `interpreters`
  - media requires `skills`; interpreters requires `languages`
  - server validates everything; unknown fields ignored; prepared statements only
- Admin endpoints under `/admin/api/*` require the session cookie (see `src/routes/admin.js`).

## Database

| Table | Purpose |
| --- | --- |
| `zonal_hub_media` | Media form submissions (`skills` JSON) |
| `zonal_hub_interpreters` | Interpreter form submissions (`languages` JSON) |
| `zonal_hub_identity_registry` | Cross-form unique identity key + owning member |
| `zonal_hub_duplicate_attempts` | Non-PII duplicate-attempt log |
| `zonal_hub_membership` | Legacy table retained and backed up, no longer written to |

Schema changes are additive only: `CREATE TABLE IF NOT EXISTS`; never drop, alter, or truncate. The legacy table is retained for historical data and is included in every backup.

## Backups

- A startup check creates at most one backup per UTC day, then repeats every `BACKUP_INTERVAL_HOURS`.
- `npm run backup` and the admin “Back up now” button create on-demand snapshots.
- Files are named `zonal-hub-YYYYMMDDTHHMMSSZ.sql` and kept in `backups/` (or `BACKUP_DIR`).
- Only the newest `BACKUP_KEEP` files (default 30) are retained.
- The exporter is pure Node: no `mysqldump` dependency. Backups contain this app’s `CREATE TABLE IF NOT EXISTS` statements plus row inserts, with SQL literals escaped.
- Download backup files from the protected **Backups** tab; the server never exposes the backup directory path.

## Structure

```
src/
  server.js            Express app, auth wiring, scheduler, graceful shutdown
  migrate.js           npm run migrate
  config.js            env loading + safe defaults; no secret logging
  db.js                pool, split schemas, identity registry, insertMember
  format.js            name formatting, identity keys, phone masking
  auth.js              scrypt password check, in-memory sessions, throttling
  analytics.js         read-only reporting queries + CSV
  backups.js           pure-Node SQL backup engine + scheduler
  backup-cli.js        npm run backup
  validation.js        server-side validation
  routes/members.js    public submission + public API routes
  routes/admin.js      admin login, dashboard, analytics, backups, CSV
  data/skills.js       fixed Skills list
  data/languages.js    curated language lists + provenance
public/                index.html · css · js · vendored Lucide
views/                 protected admin login + dashboard HTML
test/                  node:test unit, API, DB, backup, browser tests
docs/superpowers/      spec + plan
Dockerfile             Node 22 image, port 3004
docker-compose.yml     app + MySQL, port 3004, persistent volumes
```
