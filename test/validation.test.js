import { test } from 'node:test';
import assert from 'node:assert/strict';

import { validateMember, COUNTRIES, MEMBER_TYPES, MAX_LANGUAGES } from '../src/validation.js';
import { SKILLS } from '../src/data/skills.js';

const validMedia = {
  member_type: 'media',
  name: 'Ama Mensah',
  country: 'Ghana',
  region: 'Greater Accra',
  city: 'Accra',
  phone: '+233 24 123 4567',
  email: 'Ama.Mensah@Example.COM',
  skills: ['Video Editing', 'Audio Editing'],
};

const validInterpreter = {
  member_type: 'interpreters',
  name: 'Mariama Kamara',
  country: 'Sierra Leone',
  region: 'Western',
  city: 'Freetown',
  phone: '+232 76 123 456',
  email: 'mkamara@example.org',
  languages: ['Krio', 'Mende', 'English'],
};

test('exposes constants', () => {
  assert.deepEqual(COUNTRIES, ['Ghana', 'Liberia', 'Sierra Leone']);
  assert.deepEqual(MEMBER_TYPES, ['media', 'interpreters']);
  assert.equal(MAX_LANGUAGES, 50);
});

test('SKILLS is the exact fixed list', () => {
  assert.deepEqual(SKILLS, [
    'Video Editing',
    'Audio Editing',
    'Graphic Designing',
    'On-Air Presentation',
    'Social Media Management',
  ]);
});

test('valid media passes; canonical phone; lowercased email; languages=[]', () => {
  const r = validateMember(validMedia);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.member_type, 'media');
  assert.equal(r.value.name, 'Ama Mensah');
  assert.equal(r.value.country, 'Ghana');
  assert.equal(r.value.region, 'Greater Accra');
  assert.equal(r.value.city, 'Accra');
  assert.equal(r.value.phone, '233241234567'); // + and spaces stripped, digits only
  assert.equal(r.value.email, 'ama.mensah@example.com');
  assert.deepEqual(r.value.skills, ['Video Editing', 'Audio Editing']);
  assert.deepEqual(r.value.languages, []);
});

test('valid interpreter passes; skills=[]', () => {
  const r = validateMember(validInterpreter);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.member_type, 'interpreters');
  assert.equal(r.value.phone, '23276123456');
  assert.deepEqual(r.value.languages, ['Krio', 'Mende', 'English']);
  assert.deepEqual(r.value.skills, []);
});

test('unknown extra fields are ignored', () => {
  const r = validateMember({ ...validMedia, hacker: 'x', id: 1, __proto__x: 1 });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal('hacker' in r.value, false);
});

test('trims whitespace on text fields', () => {
  const r = validateMember({ ...validMedia, name: '  Ama Mensah  ', region: ' Greater Accra ', city: ' Accra ' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.name, 'Ama Mensah');
  assert.equal(r.value.region, 'Greater Accra');
  assert.equal(r.value.city, 'Accra');
});

test('formats applicant names for display', () => {
  const r = validateMember({ ...validMedia, name: "  ama   o'brien-mensah " });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.name, "Ama O'Brien-Mensah");
});

// member_type
for (const bad of [undefined, null, '', 'Media', 'MEDIA', 'admin', 'interpreter', 1, {}, []]) {
  test(`rejects invalid member_type: ${JSON.stringify(bad)}`, () => {
    const r = validateMember({ ...validMedia, member_type: bad });
    assert.equal(r.ok, false);
    assert.ok(Array.isArray(r.errors.member_type));
  });
}

// name
test('rejects missing/empty name', () => {
  for (const bad of [undefined, null, '', '   ', 123, {}]) {
    const r = validateMember({ ...validMedia, name: bad });
    assert.equal(r.ok, false, `name=${JSON.stringify(bad)}`);
    assert.ok(r.errors.name);
  }
});

test('rejects numeric-only name (text only)', () => {
  const r = validateMember({ ...validMedia, name: '12345' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.name);
});

test('rejects name with control characters', () => {
  const r = validateMember({ ...validMedia, name: 'Ama\tMensah\n' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.name);
});

test('rejects over-long name (>160)', () => {
  const r = validateMember({ ...validMedia, name: 'a'.repeat(161) });
  assert.equal(r.ok, false);
  assert.ok(r.errors.name);
});

test('accepts unicode letters in name', () => {
  const r = validateMember({ ...validMedia, name: 'Người Kora 耶稣' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
});

// country
for (const bad of [undefined, null, '', 'ghana', 'GHANA', 'Ghana ', 'Nigeria', 'USA', 1, {}]) {
  test(`rejects invalid country: ${JSON.stringify(bad)}`, () => {
    const r = validateMember({ ...validMedia, country: bad });
    assert.equal(r.ok, false, `country=${JSON.stringify(bad)}`);
    assert.ok(r.errors.country);
  });
}

test('accepts all three countries exactly', () => {
  const phones = {
    Ghana: '+233 24 123 4567',
    Liberia: '+231 77 123 4567',
    'Sierra Leone': '+232 76 123 456',
  };
  for (const c of ['Ghana', 'Liberia', 'Sierra Leone']) {
    const r = validateMember({ ...validMedia, country: c, phone: phones[c] });
    assert.equal(r.ok, true, `country=${c} ${JSON.stringify(r.errors)}`);
  }
});

// region / city
test('rejects missing/empty region and city', () => {
  for (const field of ['region', 'city']) {
    for (const bad of [undefined, null, '', '   ']) {
      const r = validateMember({ ...validMedia, [field]: bad });
      assert.equal(r.ok, false, `${field}=${JSON.stringify(bad)}`);
      assert.ok(r.errors[field]);
    }
  }
});

// phone: international format + country code matching the selected country
test('phone accepts international numbers with the matching country code', () => {
  const cases = [
    ['Ghana', '+233241234567', '233241234567'],
    ['Ghana', '+233 24 123 4567', '233241234567'],
    ['Ghana', '+233 (24) 123-4567', '233241234567'],
    ['Ghana', '+233.24.123.4567', '233241234567'],
    ['Liberia', '+231 77 123 4567', '231771234567'],
    ['Sierra Leone', '  +232 76 123 456  ', '23276123456'],
  ];
  for (const [country, input, expected] of cases) {
    const r = validateMember({ ...validMedia, country, phone: input });
    assert.equal(r.ok, true, `country=${country} phone=${input} ${JSON.stringify(r.errors)}`);
    assert.equal(r.value.phone, expected, `phone=${input}`);
  }
});

test('phone requires a leading + and the matching country code', () => {
  const cases = [
    ['Ghana', '+231 77 123 4567', '233'],
    ['Ghana', '+232 76 123 456', '233'],
    ['Liberia', '+233 24 123 4567', '231'],
    ['Liberia', '+232 76 123 456', '231'],
    ['Sierra Leone', '+233 24 123 4567', '232'],
    ['Sierra Leone', '+231 77 123 4567', '232'],
  ];
  for (const [country, input, expectedCode] of cases) {
    const r = validateMember({ ...validMedia, country, phone: input });
    assert.equal(r.ok, false, `country=${country} phone=${input}`);
    assert.ok(r.errors.phone, `country=${country} phone=${input}`);
    assert.match(r.errors.phone[0], new RegExp(`\\+${expectedCode}`), `country=${country} phone=${input}`);
  }
});

test('phone rejects letters, empty, missing +, too short, too long, unicode digits', () => {
  const bads = [
    undefined, null, '', '   ', 'abc', '+233 24 123 456a',
    '233241234567', '0241234567', '024-123-4567',
    '+233 24 12', '+233 24 123 4567 8901',
    '+233-24-123-4567-ext', 'phone', '１２３４５６７',
    '٠٢٤١٢٣٤٥٦٧', {}, [],
  ];
  for (const bad of bads) {
    const r = validateMember({ ...validMedia, phone: bad });
    assert.equal(r.ok, false, `phone=${JSON.stringify(bad)}`);
    assert.ok(r.errors.phone, `phone=${JSON.stringify(bad)}`);
  }
});

test('phone digit count boundaries 8..15 including the country code', () => {
  assert.equal(validateMember({ ...validMedia, phone: '+23312345' }).ok, true);          // 8 digits
  assert.equal(validateMember({ ...validMedia, phone: '+233 123 456 789 012' }).ok, true); // 15 digits
  assert.equal(validateMember({ ...validMedia, phone: '+2331234' }).ok, false);          // 7 digits
  assert.equal(validateMember({ ...validMedia, phone: '+233 123 456 789 012 3' }).ok, false); // 16 digits
});

// email
test('rejects invalid email', () => {
  const bads = [undefined, null, '', '   ', 'a', 'a@', '@b.com', 'a@b', 'a b@c.com', 'a@b .com', 'a@@b.com', 'a@b..com', 'a@b.c', `${'a'.repeat(250)}@b.com`, 1, {}];
  for (const bad of bads) {
    const r = validateMember({ ...validMedia, email: bad });
    assert.equal(r.ok, false, `email=${JSON.stringify(bad)}`);
    assert.ok(r.errors.email, `email=${JSON.stringify(bad)}`);
  }
});

test('accepts typical email and lowercases it', () => {
  const r = validateMember({ ...validMedia, email: 'First.Last+tag@Sub.Example.co.uk' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.email, 'first.last+tag@sub.example.co.uk');
});

// skills
test('media requires at least one skill', () => {
  for (const bad of [undefined, null, [], '', 'Video Editing', {}]) {
    const r = validateMember({ ...validMedia, skills: bad });
    assert.equal(r.ok, false, `skills=${JSON.stringify(bad)}`);
    assert.ok(r.errors.skills, `skills=${JSON.stringify(bad)}`);
  }
});

test('media skills must be subset of fixed list', () => {
  const r = validateMember({ ...validMedia, skills: ['Video Editing', 'Underwater Basket Weaving'] });
  assert.equal(r.ok, false);
  assert.ok(r.errors.skills);
});

test('media skills are deduped; all five accepted', () => {
  const r = validateMember({ ...validMedia, skills: [...SKILLS, 'Video Editing'] });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual([...r.value.skills].sort(), [...SKILLS].sort());
  assert.equal(r.value.skills.length, 5);
});

test('interpreter ignores skills field', () => {
  const r = validateMember({ ...validInterpreter, skills: 'nonsense' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.value.skills, []);
});

// languages
test('interpreter requires at least one language', () => {
  for (const bad of [undefined, null, [], '', 'English', {}]) {
    const r = validateMember({ ...validInterpreter, languages: bad });
    assert.equal(r.ok, false, `languages=${JSON.stringify(bad)}`);
    assert.ok(r.errors.languages, `languages=${JSON.stringify(bad)}`);
  }
});

test('languages are trimmed, non-empty, deduped case-insensitively', () => {
  const r = validateMember({ ...validInterpreter, languages: ['  Krio ', 'krio', 'Mende', 'MENDE', 'French', 'English'] });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.value.languages.length, 4);
  assert.ok(r.value.languages.includes('Krio'));
});

test('rejects empty-string language entry', () => {
  const r = validateMember({ ...validInterpreter, languages: ['Krio', '   '] });
  assert.equal(r.ok, false);
  assert.ok(r.errors.languages);
});

test('rejects over-long language entry (>60)', () => {
  const r = validateMember({ ...validInterpreter, languages: ['x'.repeat(61)] });
  assert.equal(r.ok, false);
  assert.ok(r.errors.languages);
});

test(`rejects more than ${MAX_LANGUAGES} languages`, () => {
  const langs = Array.from({ length: MAX_LANGUAGES + 1 }, (_, i) => `Lang${i}`);
  const r = validateMember({ ...validInterpreter, languages: langs });
  assert.equal(r.ok, false);
  assert.ok(r.errors.languages);
});

test('rejects non-string language entry', () => {
  const r = validateMember({ ...validInterpreter, languages: ['Krio', 5, null, {}] });
  assert.equal(r.ok, false);
  assert.ok(r.errors.languages);
});

test('media ignores languages field', () => {
  const r = validateMember({ ...validMedia, languages: 'nonsense' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.value.languages, []);
});

// injection safety — values stored verbatim, never rejected merely for SQL chars
test('SQL-injection-looking strings are accepted as inert data', () => {
  const evil = "Robert'); DROP TABLE zonal_hub_membership;--";
  const r = validateMember({
    ...validMedia,
    name: `${evil} Bob`,
    region: evil,
    city: evil,
    languages: undefined,
    skills: ['Video Editing'],
  });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.match(r.value.name, /drop table/i);
  assert.equal(r.value.region, evil);
  assert.equal(r.value.city, evil);
});

test('non-object input rejected', () => {
  for (const bad of [null, undefined, 'x', 5, [], true]) {
    const r = validateMember(bad);
    assert.equal(r.ok, false, `input=${JSON.stringify(bad)}`);
  }
});
