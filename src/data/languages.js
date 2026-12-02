// Curated seed list of local languages spoken in Ghana, Liberia and Sierra Leone.
//
// Requirement: "pull local languages from Liberia, Sierra Leone, and Ghana,
// including English and French. It should be able to search and accept multiple
// selection." This is a CURATED, EDITABLE seed list shipped with the app; it is
// NOT fetched from a live external API at runtime. English and French are
// always offered (see ALWAYS) in addition to every local language below.
//
// Provenance (see SOURCES): cross-checked against Ethnologue (living indigenous
// languages per country), Wikipedia language lists, Britannica, UN / UNFPA
// language statistics, SILCC (Sierra Leone), Bureau of Ghana Languages, and the
// Liberian Language Institute. Counts differ across sources; this list favors
// widely-spoken / officially-recognized varieties and is intentionally
// inclusive. Add or remove names freely — it is data, not code.

export const COUNTRIES = Object.freeze(['Ghana', 'Liberia', 'Sierra Leone']);

// Always offered to every applicant, regardless of country.
export const ALWAYS = Object.freeze(['English', 'French']);

export const SOURCES = Object.freeze([
  'Ethnologue (SIL International): living indigenous languages per country (Ghana ~73, Liberia ~27, Sierra Leone ~19/23).',
  'Wikipedia: Languages of Ghana / Languages of Liberia / Languages of Sierra Leone.',
  'Britannica: Liberia ethnic groups and languages; Sierra Leone languages.',
  'UN / UNFPA Sierra Leone language statistics (Mende, Temne, Krio, Limba, Fula, etc.).',
  'SILCC Sierra Leone (silccsierraleone.org): 23 indigenous languages incl. revitalization list.',
  'Bureau of Ghana Languages / Ghanaian standardised languages.',
  'Liberian Language Institute (liberianlanguageinstitute.org): Liberian languages.',
  'Curated seed list; editable; not a runtime external API.',
]);

// { name, country }. Names are endonyms/exonyms as commonly used; aliases noted in comments.
export const LANGUAGES = Object.freeze([
  // ---------- GHANA ----------
  { name: 'Akan', country: 'Ghana' }, // umbrella incl. Twi/Fante
  { name: 'Asante Twi', country: 'Ghana' },
  { name: 'Akuapem Twi', country: 'Ghana' },
  { name: 'Fante', country: 'Ghana' },
  { name: 'Ewe', country: 'Ghana' },
  { name: 'Ga', country: 'Ghana' },
  { name: 'Dangme', country: 'Ghana' }, // Adangme
  { name: 'Dagbani', country: 'Ghana' }, // Dagbane
  { name: 'Dagaare', country: 'Ghana' }, // Dagare / Waale
  { name: 'Gonja', country: 'Ghana' },
  { name: 'Kasem', country: 'Ghana' },
  { name: 'Nzema', country: 'Ghana' },
  { name: 'Kusaal', country: 'Ghana' },
  { name: 'Gurene', country: 'Ghana' }, // Frafra
  { name: 'Mampruli', country: 'Ghana' },
  { name: 'Sisaala', country: 'Ghana' },
  { name: 'Bimoba', country: 'Ghana' },
  { name: 'Buli', country: 'Ghana' },
  { name: 'Konkomba', country: 'Ghana' }, // Likpakpaanl
  { name: 'Wali', country: 'Ghana' },
  { name: 'Ahanta', country: 'Ghana' },
  { name: 'Bono', country: 'Ghana' },
  { name: 'Sefwi', country: 'Ghana' },
  { name: 'Nkonya', country: 'Ghana' },
  { name: 'Chumburung', country: 'Ghana' },
  { name: 'Krobo', country: 'Ghana' },
  { name: 'Hausa', country: 'Ghana' },
  { name: 'Ghanaian Pidgin', country: 'Ghana' },

  // ---------- LIBERIA ----------
  { name: 'Kpelle', country: 'Liberia' }, // Guerze
  { name: 'Bassa', country: 'Liberia' },
  { name: 'Vai', country: 'Liberia' },
  { name: 'Klao', country: 'Liberia' }, // Kru
  { name: 'Gio', country: 'Liberia' }, // Dan
  { name: 'Mano', country: 'Liberia' }, // Mann
  { name: 'Krahn', country: 'Liberia' },
  { name: 'Western Krahn', country: 'Liberia' },
  { name: 'Loma', country: 'Liberia' },
  { name: 'Gola', country: 'Liberia' },
  { name: 'Kissi', country: 'Liberia' },
  { name: 'Grebo', country: 'Liberia' },
  { name: 'Dewoin', country: 'Liberia' },
  { name: 'Mende', country: 'Liberia' },
  { name: 'Mandingo', country: 'Liberia' }, // Mandinka
  { name: 'Maninka', country: 'Liberia' },
  { name: 'Jabo', country: 'Liberia' },
  { name: 'Gbandi', country: 'Liberia' }, // Gbandi
  { name: 'Kreyol', country: 'Liberia' }, // Liberian Kreyol / Pidgin
  { name: 'Bandi', country: 'Liberia' },
  { name: 'Sapo', country: 'Liberia' },
  { name: 'Belle', country: 'Liberia' }, // Kuwaa
  { name: 'Dey', country: 'Liberia' }, // Dei
  { name: 'Gbii', country: 'Liberia' },
  { name: 'Glaro-Twabo', country: 'Liberia' },
  { name: 'Glio-Ubi', country: 'Liberia' },
  { name: 'Konobo', country: 'Liberia' },
  { name: 'Krumen', country: 'Liberia' },
  { name: 'Kuwaa', country: 'Liberia' },
  { name: 'Tajuasohn', country: 'Liberia' },
  { name: 'Kru', country: 'Liberia' },

  // ---------- SIERRA LEONE ----------
  { name: 'Krio', country: 'Sierra Leone' },
  { name: 'Temne', country: 'Sierra Leone' }, // Themne
  { name: 'Mende', country: 'Sierra Leone' },
  { name: 'Limba', country: 'Sierra Leone' },
  { name: 'Kono', country: 'Sierra Leone' },
  { name: 'Kuranko', country: 'Sierra Leone' }, // Koranko
  { name: 'Kissi', country: 'Sierra Leone' }, // Kisi
  { name: 'Mandingo', country: 'Sierra Leone' }, // Mandinka
  { name: 'Susu', country: 'Sierra Leone' }, // Soso
  { name: 'Fula', country: 'Sierra Leone' }, // Fulani / Pular
  { name: 'Loko', country: 'Sierra Leone' },
  { name: 'Sherbro', country: 'Sierra Leone' },
  { name: 'Krim', country: 'Sierra Leone' },
  { name: 'Bom', country: 'Sierra Leone' },
  { name: 'Mani', country: 'Sierra Leone' }, // Bullom So / Bullom
  { name: 'Gola', country: 'Sierra Leone' },
  { name: 'Vai', country: 'Sierra Leone' },
  { name: 'Yalunka', country: 'Sierra Leone' },
  { name: 'Klao', country: 'Sierra Leone' },
]);

export function languagesForApi() {
  return {
    countries: [...COUNTRIES],
    always: [...ALWAYS],
    languages: LANGUAGES.map((l) => ({ name: l.name, country: l.country })),
  };
}
