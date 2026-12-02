// Pure input validation for Zonal Hub Membership submissions.
// No I/O. Server is the source of truth; the browser mirrors these rules.
import { SKILLS } from './data/skills.js';
import { formatName } from './format.js';

export const COUNTRIES = Object.freeze(['Ghana', 'Liberia', 'Sierra Leone']);
export const MEMBER_TYPES = Object.freeze(['media', 'interpreters']);
// E.164 country calling codes for the supported countries.
export const PHONE_COUNTRY_CODES = Object.freeze({
  Ghana: '233',
  Liberia: '231',
  'Sierra Leone': '232',
});
export const MAX_LANGUAGES = 50;
export const MAX_LANGUAGE_LEN = 60;

const MAX_NAME = 160;
const MAX_REGION = 160;
const MAX_CITY = 160;
const MAX_EMAIL = 254;
const PHONE_MIN_DIGITS = 8;
const PHONE_MAX_DIGITS = 15;

const SKILL_SET = new Set(SKILLS);

// Control characters (C0/C1) are not valid in human-entered text fields.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/;
const HAS_LETTER = /\p{L}/u;
const DIGIT = /[0-9]/;
// Characters we tolerate inside a phone number and strip before canonicalizing.
const PHONE_SEPARATORS = /[\s().-]/g;
// Pragmatic RFC-5322-lite email check.
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function cleanText(v) {
  if (typeof v !== 'string') return null;
  const s = v.normalize('NFC').trim();
  if (CONTROL_CHARS.test(s)) return null;
  return s;
}

function validateName(raw, errors) {
  const s = cleanText(raw);
  if (s === null || s.length === 0) {
    errors.push('Name is required.');
    return '';
  }
  if (s.length > MAX_NAME) {
    errors.push(`Name must be ${MAX_NAME} characters or fewer.`);
    return s.slice(0, MAX_NAME);
  }
  if (!HAS_LETTER.test(s)) {
    errors.push('Name must contain letters (text only).');
  }
  return formatName(s);
}

function validateCountry(raw, errors) {
  if (typeof raw !== 'string' || !COUNTRIES.includes(raw)) {
    errors.push('Country must be one of: Ghana, Liberia, Sierra Leone.');
    return '';
  }
  return raw;
}

function validateRegion(raw, errors, label) {
  const s = cleanText(raw);
  if (s === null || s.length === 0) {
    errors.push(`${label} is required.`);
    return '';
  }
  if (s.length > MAX_REGION) {
    errors.push(`${label} must be ${MAX_REGION} characters or fewer.`);
    return s.slice(0, MAX_REGION);
  }
  return s;
}

function validatePhone(raw, errors, country) {
  const expectedCode = PHONE_COUNTRY_CODES[country];
  if (typeof raw !== 'string') {
    errors.push('Phone number is required and must include your country code.');
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith('+')) {
    errors.push(expectedCode
      ? `Phone number must start with +${expectedCode} (${country}).`
      : 'Phone number must start with + and your country code.');
    return '';
  }
  // Strip the required leading '+' then allowed separators; reject anything else.
  const body = trimmed.slice(1).replace(PHONE_SEPARATORS, '');
  if (body.length === 0 || ![...body].every((ch) => DIGIT.test(ch))) {
    errors.push('Phone number must contain digits only after the + country code.');
    return '';
  }
  if (expectedCode && !body.startsWith(expectedCode)) {
    errors.push(`Phone number must start with +${expectedCode} for ${country}.`);
    return body;
  }
  if (body.length < PHONE_MIN_DIGITS || body.length > PHONE_MAX_DIGITS) {
    errors.push(`Phone number must have ${PHONE_MIN_DIGITS}-${PHONE_MAX_DIGITS} digits including the country code.`);
    return body;
  }
  return body; // canonical digits only, country code included
}

function validateEmail(raw, errors) {
  if (typeof raw !== 'string') {
    errors.push('Email address is required.');
    return '';
  }
  const s = raw.trim().toLowerCase();
  if (s.length === 0) {
    errors.push('Email address is required.');
    return '';
  }
  if (s.length > MAX_EMAIL || CONTROL_CHARS.test(s) || !EMAIL_RE.test(s)) {
    errors.push('Enter a valid email address.');
    return s.slice(0, MAX_EMAIL);
  }
  return s;
}

function validateSkills(raw, errors) {
  if (!Array.isArray(raw)) {
    errors.push('Select at least one skill.');
    return [];
  }
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== 'string' || !SKILL_SET.has(item)) {
      errors.push(`Unknown skill: ${typeof item === 'string' ? item : '(invalid)'}.`);
      continue;
    }
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  if (out.length === 0) errors.push('Select at least one skill.');
  return out;
}

function validateLanguages(raw, errors) {
  if (!Array.isArray(raw)) {
    errors.push('Select at least one language.');
    return [];
  }
  const out = [];
  const seen = new Set();
  let tooMany = false;
  for (const item of raw) {
    if (typeof item !== 'string') {
      errors.push('Language entries must be text.');
      continue;
    }
    const s = item.normalize('NFC').trim();
    if (s.length === 0) {
      errors.push('Language entries cannot be empty.');
      continue;
    }
    if (s.length > MAX_LANGUAGE_LEN) {
      errors.push(`Language entries must be ${MAX_LANGUAGE_LEN} characters or fewer.`);
      continue;
    }
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  if (out.length > MAX_LANGUAGES) {
    tooMany = true;
    out.length = MAX_LANGUAGES;
  }
  if (tooMany) errors.push(`Select at most ${MAX_LANGUAGES} languages.`);
  if (out.length === 0) errors.push('Select at least one language.');
  return out;
}

export function validateMember(input) {
  if (!isPlainObject(input)) {
    return { ok: false, errors: { _: ['Invalid submission.'] } };
  }

  const memberType = input.member_type;
  const memberTypeOk = MEMBER_TYPES.includes(memberType);

  const errors = {};
  const push = (field, list) => {
    if (list.length) errors[field] = list;
  };

  const nameErrs = [];
  const countryErrs = [];
  const regionErrs = [];
  const cityErrs = [];
  const phoneErrs = [];
  const emailErrs = [];

  const name = validateName(input.name, nameErrs);
  const country = validateCountry(input.country, countryErrs);
  const region = validateRegion(input.region, regionErrs, 'Region / County / Province');
  const city = validateRegion(input.city, cityErrs, 'City');
  const phone = validatePhone(input.phone, phoneErrs, country);
  const email = validateEmail(input.email, emailErrs);

  let skills = [];
  let languages = [];

  if (memberTypeOk && memberType === 'media') {
    const skillErrs = [];
    skills = validateSkills(input.skills, skillErrs);
    push('skills', skillErrs);
  }
  if (memberTypeOk && memberType === 'interpreters') {
    const langErrs = [];
    languages = validateLanguages(input.languages, langErrs);
    push('languages', langErrs);
  }

  if (!memberTypeOk) push('member_type', ['Choose a valid membership type.']);
  push('name', nameErrs);
  push('country', countryErrs);
  push('region', regionErrs);
  push('city', cityErrs);
  push('phone', phoneErrs);
  push('email', emailErrs);

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      member_type: memberType,
      name,
      country,
      region,
      city,
      phone,
      email,
      skills,
      languages,
    },
  };
}

// City uses same rules as region; expose for reuse/testing symmetry.
export const _internals = { validateName, validatePhone, validateEmail };
