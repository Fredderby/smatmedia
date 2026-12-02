// Applicant display formatting + duplicate identity keys.
// Pure helpers: no I/O, no browser globals, no secrets.
import { createHash } from 'node:crypto';

const SMALL_PARTICLES = new Set(['de', 'da', 'van', 'von', 'der', 'den', 'bin', 'al', 'el']);

function capitalizeWord(word) {
  if (!word) return word;
  const lower = word.toLowerCase();

  // mc- and mac- names keep the internal capital: McCarthy, MacDonald.
  if (/^mc/i.test(word) && word.length >= 5) {
    return `Mc${capitalizeWord(word.slice(2))}`;
  }
  if (/^mac/i.test(word) && word.length >= 6) {
    return `Mac${capitalizeWord(word.slice(3))}`;
  }

  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/**
 * Format a human name for display: "  ama   o'brien-mensah " -> "Ama O'Brien-Mensah".
 * Apostrophes/hyphens are preserved; small particles are lowercased after the first word.
 * @param {unknown} raw
 * @returns {string}
 */
export function formatName(raw) {
  const collapsed = String(raw ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!collapsed) return '';

  const parts = collapsed.split(/([ \-'])/);
  let wordIndex = 0;
  return parts
    .map((part) => {
      if (!part || part === ' ' || part === '-' || part === "'") return part;
      const isSmall = wordIndex > 0 && SMALL_PARTICLES.has(part.toLowerCase());
      wordIndex += 1;
      return isSmall ? part.toLowerCase() : capitalizeWord(part);
    })
    .join('');
}

/**
 * Stable cross-form duplicate key for name + email + contact number.
 * Case, surrounding/internal whitespace, and phone separators are ignored.
 * @param {{name: string, email: string, phone: string}} input
 * @returns {string} 64-character lowercase SHA-256 hex
 */
export function identityKey({ name, email, phone }) {
  const normalizedName = String(name ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
  const normalizedEmail = String(email ?? '').normalize('NFKC').trim().toLowerCase();
  const normalizedPhone = String(phone ?? '').normalize('NFKC').replace(/[+\s().-]/g, '');
  return createHash('sha256')
    .update(`${normalizedName}\u0000${normalizedEmail}\u0000${normalizedPhone}`)
    .digest('hex');
}

/**
 * Show only the last four digits of a contact number in list views.
 * @param {unknown} phone
 * @returns {string}
 */
export function maskPhone(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? `•••• ${digits.slice(-4)}` : '••••';
}
