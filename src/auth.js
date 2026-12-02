// Admin authentication: scrypt password verification + in-memory sessions.
// Secrets are held only in memory; no credential values are ever logged.
import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

export const SESSION_COOKIE = 'zh_session';
const DEFAULT_TTL_MS = 8 * 60 * 60 * 1000;
const DEFAULT_MAX_FAILURES = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Create an auth helper. Sessions and throttles live in this closure and reset
 * when the process restarts.
 * @param {{user?: string, password?: string, ttlMs?: number, maxFailures?: number, windowMs?: number, now?: () => number}} options
 */
export function createAuth({
  user = '',
  password = '',
  ttlMs = DEFAULT_TTL_MS,
  maxFailures = DEFAULT_MAX_FAILURES,
  windowMs = DEFAULT_WINDOW_MS,
  now = () => Date.now(),
} = {}) {
  const configured = Boolean(user && password);
  const salt = randomBytes(16);
  const expectedHash = scryptSync(String(password), salt, 64, SCRYPT_OPTIONS);
  const sessions = new Map();
  const failures = new Map();

  function verifyCredentials(username, candidatePassword) {
    if (!configured) return false;
    if (username !== user || typeof candidatePassword !== 'string') return false;
    const candidateHash = scryptSync(candidatePassword, salt, 64, SCRYPT_OPTIONS);
    return timingSafeEqual(candidateHash, expectedHash);
  }

  function createSession() {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = now() + ttlMs;
    sessions.set(hashToken(token), { user, expiresAt });
    return { token, expiresAt };
  }

  function getSession(token) {
    if (typeof token !== 'string' || token.length === 0) return null;
    const key = hashToken(token);
    const session = sessions.get(key);
    if (!session) return null;
    if (now() >= session.expiresAt) {
      sessions.delete(key);
      return null;
    }
    return { user: session.user, expiresAt: session.expiresAt };
  }

  function destroySession(token) {
    if (typeof token !== 'string' || token.length === 0) return;
    sessions.delete(hashToken(token));
  }

  function allowAttempt(ip) {
    const entry = failures.get(ip);
    if (!entry) return true;
    if (now() >= entry.resetAt) {
      failures.delete(ip);
      return true;
    }
    return entry.count < maxFailures;
  }

  function recordFailure(ip) {
    const current = now();
    const entry = failures.get(ip);
    if (!entry || current >= entry.resetAt) {
      failures.set(ip, { count: 1, resetAt: current + windowMs });
      return;
    }
    entry.count += 1;
  }

  function clearFailures(ip) {
    failures.delete(ip);
  }

  return {
    configured,
    verifyCredentials,
    createSession,
    getSession,
    destroySession,
    allowAttempt,
    recordFailure,
    clearFailures,
    get user() {
      return user;
    },
  };
}
