// Read-only reporting queries for the admin dashboard.
// Table names are whitelisted; all user values are bound parameters.
import { TABLES, tableFor } from './db.js';
import { COUNTRIES } from './validation.js';

const MEMBER_TYPES = ['media', 'interpreters'];
const CSV_COLUMNS = [
  'id', 'name', 'country', 'region', 'city', 'phone',
  'email', 'skills', 'languages', 'created_at',
];

function assertMemberType(memberType) {
  if (!MEMBER_TYPES.includes(memberType)) {
    throw new Error(`Unknown member type: ${memberType}`);
  }
  return tableFor(memberType);
}

function parseArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function dateKey(value) {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function lastNDates(days) {
  const out = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    out.push(dateKey(d));
  }
  return out;
}

function buildSeries(rows, days = 30) {
  const counts = new Map();
  for (const row of rows) {
    const key = dateKey(row.day);
    counts.set(key, Number(row.c) || 0);
  }
  return lastNDates(days).map((date) => ({ date, count: counts.get(date) || 0 }));
}

function mapTotals(row) {
  return {
    all: Number(row.all) || 0,
    last7: Number(row.last7) || 0,
    last30: Number(row.last30) || 0,
  };
}

function normaliseRows(rows, memberType) {
  return rows.map((row) => ({
    ...row,
    ...(memberType === 'media'
      ? { skills: parseArray(row.skills) }
      : { languages: parseArray(row.languages) }),
  }));
}

export async function getOverview(pool) {
  const combined = `
    SELECT 'media' AS member_type, created_at, country FROM \`${TABLES.media}\`
    UNION ALL
    SELECT 'interpreters' AS member_type, created_at, country FROM \`${TABLES.interpreters}\``;

  const [
    [mediaRows], [interpRows], [last7Rows], [last30Rows],
    [duplicateRows], [countryRows], [seriesRows], [recentRows], [recentDuplicateRows],
  ] = await Promise.all([
    pool.query(`SELECT COUNT(*) AS c FROM \`${TABLES.media}\``),
    pool.query(`SELECT COUNT(*) AS c FROM \`${TABLES.interpreters}\``),
    pool.query(`SELECT COUNT(*) AS c FROM (${combined}) AS all_rows WHERE created_at >= NOW() - INTERVAL 7 DAY`),
    pool.query(`SELECT COUNT(*) AS c FROM (${combined}) AS all_rows WHERE created_at >= NOW() - INTERVAL 30 DAY`),
    pool.query(`SELECT COUNT(*) AS c FROM \`${TABLES.duplicateAttempts}\``),
    pool.query(`SELECT country, COUNT(*) AS c FROM (${combined}) AS all_rows GROUP BY country ORDER BY c DESC`),
    pool.query(`
      SELECT DATE(created_at) AS day, COUNT(*) AS c
      FROM (${combined}) AS all_rows
      WHERE created_at >= CURDATE() - INTERVAL 29 DAY
      GROUP BY DATE(created_at)`),
    pool.query(`
      SELECT * FROM (
        SELECT 'media' AS member_type, id, name, country, region, city, phone, email, created_at
        FROM \`${TABLES.media}\`
        UNION ALL
        SELECT 'interpreters' AS member_type, id, name, country, region, city, phone, email, created_at
        FROM \`${TABLES.interpreters}\`
      ) AS recent_rows
      ORDER BY created_at DESC
      LIMIT 10`),
    pool.query(`
      SELECT id, member_type, country, created_at
      FROM \`${TABLES.duplicateAttempts}\`
      ORDER BY created_at DESC
      LIMIT 10`),
  ]);

  const media = Number(mediaRows[0].c) || 0;
  const interpreters = Number(interpRows[0].c) || 0;
  return {
    totals: {
      all: media + interpreters,
      media,
      interpreters,
      last7: Number(last7Rows[0].c) || 0,
      last30: Number(last30Rows[0].c) || 0,
      duplicates: Number(duplicateRows[0].c) || 0,
      countries: countryRows.length,
    },
    series: buildSeries(seriesRows),
    countries: countryRows.map((row) => ({ country: row.country, count: Number(row.c) || 0 })),
    recent: recentRows,
    duplicateAttempts: recentDuplicateRows,
  };
}

export async function getBreakdown(pool, memberType) {
  const table = assertMemberType(memberType);
  const [[allRow], [last7Row], [last30Row], [seriesRows], [countryRows], [regionRows], [cityRows], [recentRows], [arrayRows]] = await Promise.all([
    pool.query(`SELECT COUNT(*) AS c FROM \`${table}\``),
    pool.query(`SELECT COUNT(*) AS c FROM \`${table}\` WHERE created_at >= NOW() - INTERVAL 7 DAY`),
    pool.query(`SELECT COUNT(*) AS c FROM \`${table}\` WHERE created_at >= NOW() - INTERVAL 30 DAY`),
    pool.query(`
      SELECT DATE(created_at) AS day, COUNT(*) AS c
      FROM \`${table}\`
      WHERE created_at >= CURDATE() - INTERVAL 29 DAY
      GROUP BY DATE(created_at)`),
    pool.query(`SELECT country, COUNT(*) AS c FROM \`${table}\` GROUP BY country ORDER BY c DESC`),
    pool.query(`SELECT region, COUNT(*) AS c FROM \`${table}\` GROUP BY region ORDER BY c DESC LIMIT 20`),
    pool.query(`SELECT city, COUNT(*) AS c FROM \`${table}\` GROUP BY city ORDER BY c DESC LIMIT 20`),
    pool.query(`SELECT id, name, country, region, city, phone, email, created_at FROM \`${table}\` ORDER BY created_at DESC LIMIT 10`),
    pool.query(`SELECT \`${memberType === 'media' ? 'skills' : 'languages'}\` AS value FROM \`${table}\``),
  ]);

  const totals = mapTotals({
    all: allRow[0].c,
    last7: last7Row[0].c,
    last30: last30Row[0].c,
  });

  const counts = new Map();
  for (const row of arrayRows) {
    for (const name of parseArray(row.value)) {
      counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  const ranked = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 12);

  const result = {
    totals,
    series: buildSeries(seriesRows),
    countries: countryRows.map((row) => ({ country: row.country, count: Number(row.c) || 0 })),
    regions: regionRows.map((row) => ({ region: row.region, count: Number(row.c) || 0 })),
    cities: cityRows.map((row) => ({ city: row.city, count: Number(row.c) || 0 })),
    recent: recentRows,
  };
  if (memberType === 'media') result.skills = ranked;
  else result.languages = ranked;
  return result;
}

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function buildFilters({ q = '', country = '', from = '', to = '' }) {
  const clauses = [];
  const params = [];
  const text = String(q || '').trim();
  if (text) {
    const like = `%${text}%`;
    clauses.push('(`name` LIKE ? OR `email` LIKE ? OR `city` LIKE ? OR `region` LIKE ?)');
    params.push(like, like, like, like);
  }
  if (COUNTRIES.includes(country)) {
    clauses.push('`country` = ?');
    params.push(country);
  }
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if (datePattern.test(from)) {
    clauses.push('DATE(`created_at`) >= ?');
    params.push(from);
  }
  if (datePattern.test(to)) {
    clauses.push('DATE(`created_at`) <= ?');
    params.push(to);
  }
  return { clauses, params };
}

export async function searchMembers(pool, {
  memberType,
  q = '',
  country = '',
  from = '',
  to = '',
  page = 1,
  pageSize = 25,
} = {}) {
  const table = assertMemberType(memberType);
  const safePage = clampInt(page, 1, 1, Number.MAX_SAFE_INTEGER);
  const safePageSize = clampInt(pageSize, 25, 1, 100);
  const { clauses, params } = buildFilters({ q, country, from, to });
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const [[countRow]] = await pool.query(
    `SELECT COUNT(*) AS c FROM \`${table}\` ${where}`, params,
  );
  const [rows] = await pool.query(
    `SELECT * FROM \`${table}\` ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    [...params, safePageSize, (safePage - 1) * safePageSize],
  );

  return {
    rows: normaliseRows(rows, memberType),
    total: Number(countRow.c) || 0,
    page: safePage,
    pageSize: safePageSize,
  };
}

function csvValue(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.join('; ');
  return String(value);
}

function csvField(value) {
  const text = csvValue(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows) {
  const lines = [CSV_COLUMNS.join(',')];
  for (const row of rows) {
    lines.push(CSV_COLUMNS.map((column) => csvField(row[column])).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
