/**
 * ASEAN-10 nationality labels and locally bundled flag assets for Vessel Management.
 * Only an explicitly saved nationality determines the displayed flag.
 * The original string is preserved when saving a vessel; this helper never
 * guesses a nationality from a vessel's ID, prefix, or name.
 */
/** Exactly the 10 ASEAN countries requested for the vessel selector. */
export const NATIONALITY_COUNTRIES: ReadonlyArray<Readonly<{ name: string; code: string }>> = [
  { name: 'Thailand', code: 'th' },
  { name: 'Indonesia', code: 'id' },
  { name: 'Malaysia', code: 'my' },
  { name: 'Singapore', code: 'sg' },
  { name: 'Philippines', code: 'ph' },
  { name: 'Vietnam', code: 'vn' },
  { name: 'Brunei', code: 'bn' },
  { name: 'Cambodia', code: 'kh' },
  { name: 'Laos', code: 'la' },
  { name: 'Myanmar', code: 'mm' },
];

const nameByCode = new Map(NATIONALITY_COUNTRIES.map((country) => [country.code, country.name]));
const codeByName = new Map(NATIONALITY_COUNTRIES.map((country) => [country.name.toLowerCase(), country.code]));
const aliases: Readonly<Record<string, string>> = {
  thai: 'th', tha: 'th',
  idn: 'id',
  mys: 'my',
  sgp: 'sg',
  phl: 'ph',
  vnm: 'vn', 'viet nam': 'vn',
  brn: 'bn', 'brunei darussalam': 'bn',
  khm: 'kh',
  lao: 'la', 'lao pdr': 'la', "lao people's democratic republic": 'la',
  mmr: 'mm', burma: 'mm',
};

function normalizeCountry(value: string | null | undefined): string {
  return String(value ?? '').trim().toLowerCase().replace(/[._-]/g, ' ').replace(/\s+/g, ' ');
}

/** ISO 3166 alpha-2 code if supported; null for absent or unknown values. */
export function countryCodeForNationality(value: string | null | undefined): string | null {
  const normalized = normalizeCountry(value);
  if (!normalized) return null;
  if (nameByCode.has(normalized)) return normalized;
  return codeByName.get(normalized) ?? aliases[normalized] ?? null;
}

/** Bundled images avoid missing flag emoji on Windows browsers and work offline. */
export function countryFlagAsset(value: string | null | undefined): string | null {
  const code = countryCodeForNationality(value);
  return code ? `assets/images/flags/${code}.png` : null;
}

export function countryDisplayName(value: string | null | undefined): string {
  const original = String(value ?? '').trim();
  if (!original) return '—';
  const code = countryCodeForNationality(original);
  return (code && nameByCode.get(code)) || original;
}
