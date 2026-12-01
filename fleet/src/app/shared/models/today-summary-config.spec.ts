import { normalizeTodaySummaryConfig, TODAY_SUMMARY_SECTIONS } from './settings.model';

describe('Today Summary display configuration', () => {
  it('preserves the legacy display when a vessel has no saved configuration', () => {
    expect(Object.values(normalizeTodaySummaryConfig(undefined)).every(Boolean)).toBeTrue();
  });
  it('only hides explicitly disabled sections', () => {
    expect(normalizeTodaySummaryConfig({distance:false,fuel:false})).toEqual({navigation:true,distance:false,course:true,position:true,fuel:false});
  });
  it('allows hiding every summary section without affecting any engine configuration', () => {
    const disabled = Object.fromEntries(TODAY_SUMMARY_SECTIONS.map(section => [section.id,false]));
    expect(Object.values(normalizeTodaySummaryConfig(disabled)).some(Boolean)).toBeFalse();
  });
  it('retains defaults for invalid configuration values', () => {
    expect(normalizeTodaySummaryConfig({fuel:'false',course:null})).toEqual(normalizeTodaySummaryConfig(undefined));
  });
});
