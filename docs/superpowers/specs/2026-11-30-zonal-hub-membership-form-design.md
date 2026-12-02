# Zonal Hub Membership Form — Design Spec

Date: 2026-11-30
Source requirement: `C:\Users\fredk\Downloads\ZONAL HUBS.docx`
Status: approved to proceed (user: "MySQL is smatmedia, go ahead with the implementation")

## 1. Purpose & success criteria

Build a full-stack web app for **ESTABLISHMENT OF TECHNICAL WORKFORCE FOR GLOBAL GOSPEL OUTREACH — ZONAL HUB MEMBERSHIP**.

Success = a single, executive-grade, premium, responsive, accessible pro form with **separate tabs (Media, Interpreters)**, each with the fields in §3, that on submit **validates and persists a membership record to MySQL** (database `smatmedia`, credentials read from existing `.env`, never hardcoded), and shows a clear success/failure state. The app runs locally with `npm start`.

### What the source document says (verbatim requirements)

- "Act as a full stack developer and design an executive beautiful premium design pro form with with separate tabs including media tab, and interpreters tab and each has the respective fields as follows. The MySQL database credentials would be provided in the .env"
- Media tab fields: NAME (text only); COUNTRY dropdown [Ghana, Liberia, Sierra Leone]; REGION/COUNTY/PROVINCE (text only); CITY (text only); PHONE NUMBER (numbers only); EMAIL ADDRESS; SKILLS (select all that applies) checkbox: Video Editing, Audio Editing, Graphic Designing, On-Air Presentation, Social Media Management.
- Interpreters tab fields: NAME (text only); COUNTRY dropdown [Ghana, Liberia, Sierra Leone]; REGION/COUNTY/PROVINCE (text only); CITY (text only); PHONE NUMBER (numbers only); EMAIL ADDRESS; LANGUAGES (select all that applies) — pull local languages from Liberia, Sierra Leone, Ghana, including English and French; **searchable + accept multiple selection**.

### Assumptions (stated, correctable)

- One record per submission; `member_type` distinguishes `media` vs `interpreters`. User chose **"Save to MySQL only"** (no admin UI).
- Single form; active tab selects `member_type`; one submit on the active tab. Only the active tab's extra field (Skills vs Languages) is required.
- `.env` `DB_NAME` corrected to `smatmedia` (was `smatmedi`, which does not exist); database `smatmedia` already exists and is currently empty; **no existing tables are touched**.
- "Pull local languages" = curated, editable seed list (not a runtime external API). Search filters; multi-select; optional custom entries.
- Existing `.env` keys `SECRET_KEY`, `ADMIN_USER`, `ADMIN_PASSWORD` are left untouched and unused by this scope.

## 2. Architecture

**Node.js 22 + Express 5 + `mysql2` (promise pool) + vanilla HTML/CSS/JS. No build step. No frontend framework. No new external services.**

- Backend serves static `public/`, exposes JSON API.
- `dotenv` loads `.env` from project root. `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` (default `smatmedia`), `PORT` (default `3000`). No secrets in source, logs, or client.
- `mysql2/promise` **connection pool** created once; prepared statements (`?` placeholders) for all user data. No string-interpolated SQL.
- Schema bootstrap at startup + `npm run migrate`: `CREATE TABLE IF NOT EXISTS` only; never `DROP`/`ALTER` existing objects.
- Layered modules with single responsibility; pure validation separate from I/O for testability.

### Files

```
package.json
.env                      (existing; DB_NAME corrected; no secrets in code)
.env.example              (template, no real secrets)
README.md
src/
  server.js               Express app wiring + static + error handlers; start()
  db.js                   pool creation, health check, schema bootstrap
  config.js               env loading + defaults (no secret logging)
  validation.js           pure input validation -> { ok, errors, value }
  routes/members.js       POST /api/members, GET /api/health
  data/languages.js       curated language lists per country (+ English, French) + sources note
  data/skills.js          fixed Skills list
public/
  index.html              form page
  css/styles.css          premium styling
  js/app.js               tabs, multi-select search, client validation, fetch submit
  js/languages-view.js    (language combobox rendering)
test/
  validation.test.js
  sql.test.js
  api.test.js             integration against real DB; cleans up inserted rows
  languages.test.js
```

### API contract

- `GET /api/health` -> `200 { ok:true, db:"up" }` or `503 { ok:false }`.
- `POST /api/members` (JSON) -> `201 { ok:true, id }`; `422 { ok:false, errors:{field:[msg]} }`; `500 { ok:false, error:"server_error" }`. Content-Type JSON. Unknown fields ignored. Reasonable size limit.
- `GET /api/languages` -> `{ languages:[{name,country}...], countries:[...], always:["English","French"] }` (public, no secrets).

## 3. Fields & validation (server is source of truth; client mirrors)

Shared (both tabs): `name`, `country`, `region`, `city`, `phone`, `email`, `member_type`.
- `name`: string, trim, 1..160, no leading/trailing ws; text only (reject control chars). "text only" = not numeric-only; we don't restrict scripts.
- `country`: enum exactly `Ghana | Liberia | Sierra Leone`.
- `region`, `city`: string, trim, 1..160.
- `phone`: **digits only**; allow optional leading `+`, spaces, `-`, `(`,`)` for input UX but **store canonical digits**; require 7..15 digits (E.164-ish). Reject letters. (Source: "numbers only".)
- `email`: RFC-5322-lite, max 254, lowercase storage.
- Media `skills`: non-empty array, subset of fixed list, dedupe. Interpreters `languages`: non-empty array, dedupe, each trimmed 1..60, max 50 entries; entries either from curated list (any country) or custom; English/French always selectable; **search + multi-select**.

## 4. Data model (MySQL)

```sql
CREATE TABLE IF NOT EXISTS zonal_hub_membership (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  member_type ENUM('media','interpreters') NOT NULL,
  name VARCHAR(160) NOT NULL,
  country ENUM('Ghana','Liberia','Sierra Leone') NOT NULL,
  region VARCHAR(160) NOT NULL,
  city VARCHAR(160) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  email VARCHAR(254) NOT NULL,
  skills JSON NULL,        -- media
  languages JSON NULL,     -- interpreters
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_type (member_type),
  INDEX idx_country (country),
  INDEX idx_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

JSON columns (MySQL 8+/MariaDB JSON alias). Prepared-statement insert. `skills` set only for media; `languages` only for interpreters.

## 5. Frontend UX (premium/executive)

- Dark "executive" palette (near-black base, warm metallic accent, restrained gradients/glass), refined typography, generous spacing, subtle motion, hover/focus states, reduced-motion support. Fully responsive. No placeholder-as-label. Visible focus. WCAG AA contrast.
- Accessible tabs (`role=tablist`, arrow-key nav, `aria-selected`), associated labels, `aria-describedby` errors, `aria-live` status, `novalidate` + JS validation with native fallback.
- Phone input `inputmode=numeric`, pattern digits; name `autocomplete`, etc. Country `<select>`.
- Multi-select combobox for Languages: type-to-search, chips for selected, keyboard support, `aria-multiselectable`. Skills = styled checkboxes.
- Success/failure toast/inline + reset; submit disabled + spinner while in-flight.

## 6. Error handling & safety

- Wrap async routes; Express 5 error middleware; `4xx` vs `5xx`; never leak stack/secrets to client; server logs redact. `process.on` unhandled rejection guards. Graceful shutdown closes pool. Request size limit. CSRF out of scope (no cookies/auth in this scope); input validated server-side.

## 7. Testing (TDD)

Node built-in `node:test`. Red→green→refactor. Unit: validation (every field, edge, injection strings, unicode), SQL placeholder construction, language data integrity. Integration: `POST /api/members` against **real** `smatmedia` in a transaction/rollback or insert+delete cleanup; `/api/health`; 422 paths; verify stored JSON. No mocks for the DB in integration. Verification before claiming done: `npm test`, plus a live `npm start` + `curl` smoke, plus `npm run migrate` idempotency.

## 8. Non-goals (YAGNI)

No admin UI, no auth, no admin credentials usage, no email sending, no file uploads, no i18n of UI, no runtime language API, no frontend framework, no CSRF infra, no rate limiting (note as future), no editing existing rows.

## 9. Constraints honored

- `.env` MySQL credentials used; **no secrets printed, logged, committed, or sent to any tool**. `.env` not committed; `.env.example` has no real values. (No git repo here; nothing committed.)
- Existing DB objects not modified; additive `CREATE TABLE IF NOT EXISTS` only. Shared server: only `smatmedia` touched.
- Docs for Express 5 + mysql2 pulled from current sources (Context7) before writing code.
