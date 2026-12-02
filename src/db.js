// MySQL data layer (mysql2/promise pool). Prepared statements; additive schema.
import mysql from 'mysql2/promise';

import { formatName, identityKey } from './format.js';

export const TABLES = Object.freeze({
  legacy: 'zonal_hub_membership',
  media: 'zonal_hub_media',
  interpreters: 'zonal_hub_interpreters',
  registry: 'zonal_hub_identity_registry',
  duplicateAttempts: 'zonal_hub_duplicate_attempts',
});

// Backwards-compatible alias for older imports/tests.
export const TABLE = TABLES.legacy;

export const CREATE_LEGACY_SQL = `CREATE TABLE IF NOT EXISTS \`${TABLES.legacy}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  \`member_type\` ENUM('media','interpreters') NOT NULL,
  \`name\` VARCHAR(160) NOT NULL,
  \`country\` ENUM('Ghana','Liberia','Sierra Leone') NOT NULL,
  \`region\` VARCHAR(160) NOT NULL,
  \`city\` VARCHAR(160) NOT NULL,
  \`phone\` VARCHAR(20) NOT NULL,
  \`email\` VARCHAR(254) NOT NULL,
  \`skills\` JSON NULL,
  \`languages\` JSON NULL,
  \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX \`idx_type\` (\`member_type\`),
  INDEX \`idx_country\` (\`country\`),
  INDEX \`idx_created\` (\`created_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

const CREATE_MEDIA_SQL = `CREATE TABLE IF NOT EXISTS \`${TABLES.media}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  \`name\` VARCHAR(160) NOT NULL,
  \`country\` ENUM('Ghana','Liberia','Sierra Leone') NOT NULL,
  \`region\` VARCHAR(160) NOT NULL,
  \`city\` VARCHAR(160) NOT NULL,
  \`phone\` VARCHAR(20) NOT NULL,
  \`email\` VARCHAR(254) NOT NULL,
  \`skills\` JSON NOT NULL,
  \`identity_key\` CHAR(64) NOT NULL,
  \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY \`idx_identity\` (\`identity_key\`),
  INDEX \`idx_country\` (\`country\`),
  INDEX \`idx_region\` (\`region\`),
  INDEX \`idx_city\` (\`city\`),
  INDEX \`idx_created\` (\`created_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

const CREATE_INTERPRETERS_SQL = `CREATE TABLE IF NOT EXISTS \`${TABLES.interpreters}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  \`name\` VARCHAR(160) NOT NULL,
  \`country\` ENUM('Ghana','Liberia','Sierra Leone') NOT NULL,
  \`region\` VARCHAR(160) NOT NULL,
  \`city\` VARCHAR(160) NOT NULL,
  \`phone\` VARCHAR(20) NOT NULL,
  \`email\` VARCHAR(254) NOT NULL,
  \`languages\` JSON NOT NULL,
  \`identity_key\` CHAR(64) NOT NULL,
  \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY \`idx_identity\` (\`identity_key\`),
  INDEX \`idx_country\` (\`country\`),
  INDEX \`idx_region\` (\`region\`),
  INDEX \`idx_city\` (\`city\`),
  INDEX \`idx_created\` (\`created_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

const CREATE_REGISTRY_SQL = `CREATE TABLE IF NOT EXISTS \`${TABLES.registry}\` (
  \`identity_key\` CHAR(64) NOT NULL PRIMARY KEY,
  \`member_type\` ENUM('media','interpreters') NOT NULL,
  \`member_id\` BIGINT UNSIGNED NOT NULL,
  \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

const CREATE_DUPLICATE_ATTEMPTS_SQL = `CREATE TABLE IF NOT EXISTS \`${TABLES.duplicateAttempts}\` (
  \`id\` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  \`member_type\` ENUM('media','interpreters') NOT NULL,
  \`identity_key\` CHAR(64) NOT NULL,
  \`country\` ENUM('Ghana','Liberia','Sierra Leone') NOT NULL,
  \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX \`idx_created\` (\`created_at\`),
  INDEX \`idx_identity\` (\`identity_key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// Ordered so the legacy table is created first (keeps old SQL tests/backups stable).
export const CREATE_STATEMENTS = Object.freeze([
  CREATE_LEGACY_SQL,
  CREATE_MEDIA_SQL,
  CREATE_INTERPRETERS_SQL,
  CREATE_REGISTRY_SQL,
  CREATE_DUPLICATE_ATTEMPTS_SQL,
]);

// Backwards-compatible aliases.
export const CREATE_SCHEMA_SQL = CREATE_LEGACY_SQL;
export const INSERT_SQL = `INSERT INTO \`${TABLES.legacy}\`
  (\`member_type\`,\`name\`,\`country\`,\`region\`,\`city\`,\`phone\`,\`email\`,\`skills\`,\`languages\`)
VALUES (?,?,?,?,?,?,?,?,?)`;

export class DuplicateMemberError extends Error {
  constructor(identityKeyValue) {
    super('This name, email and contact number are already registered.');
    this.name = 'DuplicateMemberError';
    this.code = 'DUPLICATE_MEMBER';
    this.identityKey = identityKeyValue;
  }
}

/** @returns {import('mysql2/promise').Pool} */
export function createPool(db) {
  return mysql.createPool({
    host: db.host,
    port: db.port,
    user: db.user,
    password: db.password,
    database: db.database,
    waitForConnections: true,
    connectionLimit: 10,
    maxIdle: 10,
    idleTimeout: 60000,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    charset: 'utf8mb4',
    namedPlaceholders: false,
  });
}

export function tableFor(memberType) {
  if (memberType === 'media') return TABLES.media;
  if (memberType === 'interpreters') return TABLES.interpreters;
  throw new Error(`Unknown member type: ${memberType}`);
}

export async function ensureSchema(pool) {
  for (const statement of CREATE_STATEMENTS) {
    await pool.query(statement);
  }
}

/**
 * Insert a member into its form-specific table, then claim the shared identity key.
 * Both writes happen in one transaction so cross-form duplicates are atomic.
 * @param {import('mysql2/promise').Pool} pool
 * @param {Record<string, unknown>} value
 * @returns {Promise<{id: number, memberType: 'media'|'interpreters'}>}
 */
export async function insertMember(pool, value) {
  const memberType = value.member_type;
  const table = tableFor(memberType);
  const name = formatName(value.name);
  const key = identityKey({ name, email: value.email, phone: value.phone });
  const isMedia = memberType === 'media';
  const skillsJson = isMedia ? JSON.stringify(Array.isArray(value.skills) ? value.skills : []) : null;
  const languagesJson = !isMedia ? JSON.stringify(Array.isArray(value.languages) ? value.languages : []) : null;

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const [result] = await connection.execute(
      `INSERT INTO \`${table}\`
        (\`name\`,\`country\`,\`region\`,\`city\`,\`phone\`,\`email\`,\`${isMedia ? 'skills' : 'languages'}\`,\`identity_key\`)
       VALUES (?,?,?,?,?,?,?,?)`,
      [name, value.country, value.region, value.city, value.phone, value.email, isMedia ? skillsJson : languagesJson, key],
    );

    const id = Number(result.insertId);
    await connection.execute(
      `INSERT INTO \`${TABLES.registry}\` (\`identity_key\`,\`member_type\`,\`member_id\`) VALUES (?,?,?)`,
      [key, memberType, id],
    );

    await connection.commit();
    return { id, memberType };
  } catch (err) {
    try { await connection.rollback(); } catch { /* ignore rollback failure */ }
    if (err && err.code === 'ER_DUP_ENTRY') throw new DuplicateMemberError(key);
    throw err;
  } finally {
    connection.release();
  }
}

/**
 * Remove one admin submission and its shared deduplication identity atomically.
 * @param {import('mysql2/promise').Pool} pool
 * @param {'media'|'interpreters'} memberType
 * @param {number} id
 * @returns {Promise<boolean>} true when a member was removed
 */
export async function deleteMember(pool, memberType, id) {
  const table = tableFor(memberType);
  const numericId = Number(id);
  if (!Number.isSafeInteger(numericId) || numericId < 1) return false;

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute(`DELETE FROM \`${table}\` WHERE id = ?`, [numericId]);
    if (Number(result.affectedRows) === 0) {
      await connection.rollback();
      return false;
    }
    await connection.execute(
      `DELETE FROM \`${TABLES.registry}\` WHERE member_type = ? AND member_id = ?`,
      [memberType, numericId],
    );
    await connection.commit();
    return true;
  } catch (err) {
    try { await connection.rollback(); } catch { /* ignore rollback failure */ }
    throw err;
  } finally {
    connection.release();
  }
}

export async function recordDuplicateAttempt(pool, { member_type, identity_key, country }) {
  const [result] = await pool.execute(
    `INSERT INTO \`${TABLES.duplicateAttempts}\` (\`member_type\`,\`identity_key\`,\`country\`) VALUES (?,?,?)`,
    [member_type, identity_key, country],
  );
  return Number(result.insertId);
}

export async function healthCheck(pool) {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function closePool(pool) {
  await pool.end();
}
