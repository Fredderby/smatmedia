# Zonal Hub Membership Form Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a full-stack Node/Express + MySQL app with a premium, accessible two-tab (Media / Interpreters) membership form whose submissions are validated and persisted to `smatmedia.zonal_hub_membership`.

**Architecture:** Express 5 serves static `public/` and a small JSON API; a `mysql2/promise` pool writes prepared-statement inserts; pure validation module; additive `CREATE TABLE IF NOT EXISTS` schema bootstrap; curated language data module. No build step, no framework, no secrets in code.

**Tech Stack:** Node.js 22, Express 5, mysql2 (`mysql2/promise`), dotenv, vanilla HTML/CSS/JS, `node:test`.

**Spec:** `docs/superpowers/specs/2026-11-30-zonal-hub-membership-form-design.md`

## Global Constraints

- Node.js >= 22; no TypeScript; no frontend framework; no build step.
- MySQL creds only from `.env` (`DB_HOST`,`DB_PORT`,`DB_USER`,`DB_PASSWORD`,`DB_NAME`); **no secrets in source/logs**; `.env` not committed; `.env.example` has no real values.
- Database `smatmedia`; `PORT` default `3000`.
- Prepared statements (`?`); no string-interpolated SQL; never `DROP`/`ALTER`; additive `CREATE TABLE IF NOT EXISTS` only; touch only `smatmedia`.
- `member_type` enum exactly `media`/`interpreters`; `country` enum exactly `Ghana`/`Liberia`/`Sierra Leone`.
- Skills fixed list: `Video Editing`, `Audio Editing`, `Graphic Designing`, `On-Air Presentation`, `Social Media Management`.
- Country dropdown exactly `Ghana`, `Liberia`, `Sierra Leone`.
- Languages: curated per-country seed + always `English`, `French`; searchable; multi-select; optional custom; max 50; entry trim 1..60.
- Phone digits-only stored canonical; 7..15 digits.
- Unknown JSON fields ignored; size limit; `422` on validation, `500` `{ok:false,error:"server_error"}` on server error; never leak stack/secrets.
- Table `zonal_hub_membership`, `ENGINE=InnoDB`, `utf8mb4`, JSON `skills`/`languages`, `created_at`.
- TDD; verify with real commands before claiming done.
- This workspace is NOT a git repository; **commit steps are skipped** (no `git init`, nothing committed). `.env` untouched except `DB_NAME` already corrected to `smatmedia`.

## Review Focus

1. **SQL injection strings** in any text field (`'`, `"`, `;`, `--`, `DROP`, backticks) → accepted as data, stored safely, never executed. (Task 1/4 tests.)
2. **Phone "numbers only"** with `+`, spaces, `-`, `(`,`)`, letters, empty, too short/long, unicode digits → canonical digit output or `422`. (Task 1.)
3. **Empty/missing Skills (media) or Languages (interpreters)** → `422`; active-tab-only requirement. (Task 1/4.)
4. **Unknown/invalid `member_type`, `country`, unknown skill, over-long language, >50 languages** → `422`. (Task 1.)
5. **DB unavailable / insert failure** → `500 {ok:false,error:"server_error"}`, no stack/secret leak; `/api/health` `503`. (Task 4.)

---

### Task 1: Pure validation module

**Files:**
- Create: `src/validation.js`
- Create: `src/data/skills.js`
- Test: `test/validation.test.js`

**Interfaces:**
- Consumes: `SKILLS` from `./data/skills.js`.
- Produces: `validateMember(input) -> { ok:true, value:{member_type,name,country,region,city,phone,email,skills,languages} } | { ok:false, errors:{[field]:string[]} }`; `COUNTRIES`, `MEMBER_TYPES`, `MAX_LANGUAGES`, `MAX_LANGUAGE_LEN`. `value.skills`=`[]` for interpreters; `value.languages`=`[]` for media. Phone canonical digits; email lowercased.

- [ ] **Step 1: Write failing tests** in `test/validation.test.js` covering: valid media; valid interpreters; missing required each; `member_type` invalid; `country` invalid; phone digits-only + canonicalize `+`,`-`,` `,`()`, reject letters/empty/<7/>15/unicode digits; email invalid/too long; name control-char reject; region/city trim + non-empty; skills subset + dedupe + reject unknown + non-empty for media; languages non-empty for interpreters + dedupe + trim + reject empty/over-long/>50; injection strings stored verbatim; unknown fields ignored. Run: `node --test test/validation.test.js` → FAIL.
- [ ] **Step 2: Create `src/data/skills.js`** exporting `SKILLS`.
- [ ] **Step 3: Implement `validateMember`** in `src/validation.js` (pure, no I/O).
- [ ] **Step 4: Run test → PASS.**

### Task 2: Curated language data

**Files:**
- Create: `src/data/languages.js`
- Test: `test/languages.test.js`

**Interfaces:**
- Produces: `LANGUAGES: {name,country}[]`, `COUNTRIES=['Ghana','Liberia','Sierra Leone']`, `ALWAYS=['English','French']`, `languagesForApi()`, `SOURCES:string[]`. Lists sourced from Ethnologue/Wikipedia/UN/Britannica + Ghana Language Bureau; documented as curated seed, editable; not runtime-fetched.

- [ ] **Step 1: Write failing test** asserting: `ALWAYS` includes English+French; every `country` ∈ COUNTRIES; names non-empty trimmed; no case-insensitive dup within a country; `languagesForApi()` returns list + always; core known names present per country (e.g. Twi/Akan, Ewe, Ga, Dagbani, Kpelle, Bassa, Vai, Klao, Mandingo, Grebo, Krio, Temne, Mende, Limba, Kono, Susu, Fula, Kissi, Kuranko, Loko, Sherbro). Run → FAIL.
- [ ] **Step 2: Implement `src/data/languages.js`.**
- [ ] **Step 3: Run test → PASS.**

### Task 3: DB layer + schema

**Files:**
- Create: `src/config.js`
- Create: `src/db.js`
- Test: `test/sql.test.js`

**Interfaces:**
- `src/config.js` Produces: `loadConfig(env=process.env) -> {db:{host,port,user,password,database},port,nodeEnv}`; uses dotenv; defaults `port=3306`,`database='smatmedia'`,`PORT=3000`; never logs secrets.
- `src/db.js` Produces: `createPool(config) -> Pool`, `ensureSchema(pool)`, `insertMember(pool, value) -> Promise<{id:number}>`, `healthCheck(pool) -> Promise<boolean>`, `closePool(pool)`. `INSERT_SQL` constant exported. `ensureSchema` runs `CREATE_SCHEMA_SQL`.
- `CREATE_SCHEMA_SQL` exact DDL from spec §4.

- [ ] **Step 1: Write failing test** for `INSERT_SQL` uses `?` placeholders (no inlined values), `CREATE_SCHEMA_SQL` contains `CREATE TABLE IF NOT EXISTS`, `utf8mb4`, `ENGINE=InnoDB`, no `DROP`; `loadConfig` defaults + env mapping + no secret in returned-log surface. Run → FAIL.
- [ ] **Step 2: Implement `src/config.js`.**
- [ ] **Step 3: Implement `src/db.js`.**
- [ ] **Step 4: Run test → PASS.**

### Task 4: HTTP API + app

**Files:**
- Create: `src/routes/members.js`
- Create: `src/server.js`
- Test: `test/api.test.js`

**Interfaces:**
- `src/routes/members.js` Produces: `membersRouter({pool}) -> express.Router` mounting `POST /api/members`, `GET /api/health`, `GET /api/languages`.
- `src/server.js` Produces: `createApp({pool}) -> express.Express`; `start()`. `express.json({limit:'100kb'})`; static `public/`; JSON 404; 4-arg error handler; `PORT`. Graceful shutdown. Run integration against real `smatmedia`; cleanup inserted rows; never print secrets.

- [ ] **Step 1: Write failing integration test** `test/api.test.js`: build app with real pool; `GET /api/health` 200; `GET /api/languages` shape; `POST /api/members` valid media → `201 {ok,id}` + row in DB (assert stored JSON `skills`, `member_type`, canonical phone, lowercased email) then DELETE row; valid interpreters → `languages` stored, `skills` null; injection payload → 201 + table still exists + stored verbatim; invalid → 422 + no row; unknown type → 422; content-type. Requires `smatmedia`. Run → FAIL.
- [ ] **Step 2: Implement `src/routes/members.js`.**
- [ ] **Step 3: Implement `src/server.js`.**
- [ ] **Step 4: `node --test test/api.test.js` → PASS.**

### Task 5: Premium frontend

**Files:**
- Create: `public/index.html`
- Create: `public/css/styles.css`
- Create: `public/js/app.js`
- (Design via hallmark skill.)

**Interfaces:** Static page posts JSON to `POST /api/members`; loads `GET /api/languages`; `member_type` = active tab; only active-tab extra field submitted; mirrors server validation; shows `aria-live` status.

- [ ] **Step 1:** invoke `hallmark` for premium greenfield design.
- [ ] **Step 2: `public/index.html`** — semantic form, `novalidate`, accessible tabs (`role=tablist`, `aria-selected`, `aria-controls`, `tabindex`, arrow keys), labels, `inputmode=numeric` phone, `autocomplete`, `aria-describedby` error slots, `aria-live` status region, reduced-motion, viewport, skip-link.
- [ ] **Step 3: `public/css/styles.css`** — executive dark premium, responsive, focus-visible, reduced-motion, WCAG-AA contrast, no external CDN required.
- [ ] **Step 4: `public/js/app.js`** — tab switching + keyboard; language searchable multi-select combobox (chips, keyboard, `aria-multiselectable`, custom add); skills checkbox group; client validation mirror; `fetch` submit; loading + success/error; reset.
- [ ] **Step 5: smoke** `npm start`; load page; submit both tabs; confirm UI + DB.

### Task 6: Scaffolding + scripts + docs + full verification

**Files:** `package.json`, `.env.example`, `README.md`, `src/server.js` (migrate entry).

- [ ] **Step 1:** `npm init`-style `package.json` (`type:module`, `scripts.start`, `scripts.migrate`, `scripts.test`, `scripts.dev`); deps `express`,`mysql2`,`dotenv`; no dev deps needed (node:test).
- [ ] **Step 2:** `npm install express mysql2 dotenv`.
- [ ] **Step 3:** `.env.example` (no real secrets).
- [ ] **Step 4:** `README.md` (run, env, API, schema, testing, language data source, no-secrets note).
- [ ] **Step 5:** `npm run migrate` twice → idempotent; `npm test` → all green; `npm start` + live `curl` smoke `GET /api/health`, `POST /api/members`, verify row, cleanup.
- [ ] **Step 6:** invoke `verification-before-completion`.

**Ordering:** Tasks 1–3 independent of frontend; Task 4 needs 1–3; Task 5 needs 4; Task 6 last. TDD throughout. No git.
