import {
  NATIONALITY_COUNTRIES,
  countryCodeForNationality,
  countryDisplayName,
  countryFlagAsset,
} from './country-flag.util';

describe('Country flags for vessel settings', () => {
  it('normalizes existing API country aliases without changing persisted data', () => {
    expect(countryCodeForNationality('Thailand')).toBe('th');
    expect(countryCodeForNationality('THA')).toBe('th');
    expect(countryCodeForNationality('sg')).toBe('sg');
    expect(countryCodeForNationality('Viet Nam')).toBe('vn');
    expect(countryCodeForNationality('BRN')).toBe('bn');
    expect(countryDisplayName('IDN')).toBe('Indonesia');
  });

  it('does not invent a flag when nationality is missing or unknown', () => {
    expect(countryFlagAsset('')).toBeNull();
    expect(countryFlagAsset(undefined)).toBeNull();
    expect(countryFlagAsset('Other')).toBeNull();
    expect(countryFlagAsset('Not a country')).toBeNull();
    expect(countryFlagAsset('Japan')).toBeNull();
    expect(countryFlagAsset('GBR')).toBeNull();
    expect(countryDisplayName('')).toBe('—');
  });

  it('has a bundled asset lookup for every nationality option', () => {
    expect(NATIONALITY_COUNTRIES.length).toBe(10);
    expect(new Set(NATIONALITY_COUNTRIES.map(country => country.code)).size).toBe(10);
    for (const country of NATIONALITY_COUNTRIES) {
      expect(countryFlagAsset(country.name)).toBe(`assets/images/flags/${country.code}.png`);
    }
  });
});
