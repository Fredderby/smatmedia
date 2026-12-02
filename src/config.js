// Environment configuration. Secrets are read at runtime only; never logged.
import path from 'node:path';
import dotenv from 'dotenv';

let dotenvLoaded = false;
function ensureDotenv() {
  if (!dotenvLoaded) {
    dotenv.config(); // loads .env from process.cwd(); does not override existing env
    dotenvLoaded = true;
  }
}

function toInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number.parseInt(String(value), 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * @param {Record<string,string|undefined>} env
 * @returns {{
 *   db:{host:string,port:number,user:string,password:string,database:string},
 *   port:number,nodeEnv:string,cookieSecure:boolean,
 *   admin:{user:string,password:string},
 *   backup:{dir:string,keep:number,intervalHours:number}
 * }}
 */
export function loadConfig(env = process.env) {
  if (env === process.env) ensureDotenv();
  const nodeEnv = env.NODE_ENV || 'development';
  const cookieSecure = env.COOKIE_SECURE === undefined || env.COOKIE_SECURE === ''
    ? nodeEnv === 'production'
    : String(env.COOKIE_SECURE).toLowerCase() === 'true';
  return {
    db: {
      host: env.DB_HOST || 'localhost',
      port: toInt(env.DB_PORT, 3306),
      user: env.DB_USER || 'root',
      password: env.DB_PASSWORD || '',
      database: env.DB_NAME || 'smatmedia',
    },
    port: toInt(env.PORT, 3000),
    nodeEnv,
    cookieSecure,
    admin: {
      user: env.ADMIN_USER || '',
      password: env.ADMIN_PASSWORD || '',
    },
    backup: {
      dir: env.BACKUP_DIR || path.join(process.cwd(), 'backups'),
      keep: toInt(env.BACKUP_KEEP, 30),
      intervalHours: toInt(env.BACKUP_INTERVAL_HOURS, 24),
    },
  };
}
