import { countPdfFuelChartDays, historianCoverageLabel, historianMinuteCoverage, parseHistorianNumber, hasHistorianPeriodSamples, observedMonthlyReports, hasReportPeriodData } from './historian-coverage';

describe('Historian reference minute coverage', () => {
  const start = new Date(2026, 10, 30, 0, 0);
  const end = new Date(2026, 10, 30, 23, 59);
  const point = (minute: number, value = 0, offset = 0) => ({ timestamp: new Date(start.getTime() + minute * 60_000 + offset), value });
  const complete = Array.from({ length: 1440 }, (_, i) => point(i));
  it('reports 100% only for all 1440 minutes, including actual zero values', () => {
    expect(historianMinuteCoverage(complete, start, end)).toBe(100);
  });
  it('does not count duplicates or the next midnight as missing minutes', () => {
    expect(historianMinuteCoverage([...complete.slice(0, 1439), point(0), point(1440)], start, end)).toBeCloseTo(1439 / 1440 * 100, 8);
  });
  it('returns zero for empty data, invalid timestamps or out-of-period samples', () => {
    expect(historianMinuteCoverage([point(-1), point(1440), point(1, NaN), { timestamp: new Date(NaN), value: 1 }], start, end)).toBe(0);
  });
  it('supports the exact minute matching required by the generator adapters', () => {
    expect(historianMinuteCoverage([point(0, 1, 10)], start, end, true)).toBe(0);
    expect(historianMinuteCoverage([point(0, 1, 10)], start, end)).toBeCloseTo(100 / 1440, 8);
  });
  it('does not round incomplete monthly coverage to 100 percent', () => {
    expect(historianCoverageLabel(99.9977)).toBe('<100%');
    expect(historianCoverageLabel(100)).toBe('100%');
    expect(historianCoverageLabel(87.53)).toBe('87.5%');
    expect(historianCoverageLabel(0)).toBe('0%');
    expect(historianCoverageLabel(NaN)).toBe('—');
  });
  it('rejects empty strings and non-numeric values without losing actual zero or negatives', () => {
    for (const value of ['', ' ', ',', null, undefined, false, [], {}, 'NaN', Infinity]) expect(parseHistorianNumber(value)).toBeNull();
    expect(parseHistorianNumber('0')).toBe(0);
    expect(parseHistorianNumber('-1,234.50')).toBe(-1234.5);
  });
  it('counts no data for reversed periods', () => {
    expect(historianMinuteCoverage(complete, end, start)).toBe(0);
  });
});

describe('Partial historical reports', () => {
  const start = new Date(2026, 10, 10, 0, 0);
  const end = new Date(2026, 10, 10, 23, 59);
  it('accepts real zero engine measurements without GPS coverage', () => {
    expect(hasHistorianPeriodSamples(new Map([['engine', [{ timestamp: start, value: 0 }]]]), start, end)).toBeTrue();
    expect(hasReportPeriodData({ hasHistorianSamples: true, coveragePercent: 0 })).toBeTrue();
  });
  it('rejects an empty response, invalid value, and next-midnight boundary sample', () => {
    expect(hasHistorianPeriodSamples(new Map(), start, end)).toBeFalse();
    expect(hasHistorianPeriodSamples(new Map([['engine', [{timestamp: start, value: NaN}, {timestamp: new Date(2026, 10, 11), value: 100}]]]), start, end)).toBeFalse();
    const defaults = { hasHistorianSamples: false, coveragePercent: 0, engineSummary: [{ averageRpm: 0 }], modeSummary: [{runningHours: 24}], hourly: [{active: true}] };
    expect(hasReportPeriodData(defaults)).toBeFalse();
  });
  it('sums observed monthly days without adding empty-day standby hours', () => {
    const days = Array.from({length: 30}, (_, i) => ({hasHistorianSamples: i < 10, fuel: i < 10 ? 100 : 0, hours: 24}));
    const observed = observedMonthlyReports(days);
    expect(observed.length).toBe(10);
    expect(observed.reduce((sum, day) => sum + day.fuel, 0)).toBe(1000);
    expect(observed.reduce((sum, day) => sum + day.hours, 0)).toBe(240);
    expect(days.length).toBe(30);
  });
  it('keeps an empty model for no-data rendering and optional PDF overlay', () => {
    const days = [{hasHistorianSamples: false}];
    expect(observedMonthlyReports(days)).toBe(days);
    expect(hasReportPeriodData(null)).toBeFalse();
  });
  it('allows verified monthly PDF numeric fields independently of historian coverage', () => {
    expect(hasReportPeriodData({hasHistorianSamples: false, coveragePercent: 0, officialPdfRaw: {overviewMetrics: [{values: [0]}]}})).toBeTrue();
    expect(hasReportPeriodData({hasHistorianSamples: false, coveragePercent: 0, officialPdfRaw: {overviewMetrics: [{values: [null, NaN]}]}})).toBeFalse();
  });
});

describe('Strict report input and PDF date coverage', () => {
  it('rejects malformed thousands groups and non-decimal formats', () => {
    for (const value of ['1,2', '12,34', '1,,000', '0x10', '0b11', '1 000', '1,000.2,3']) {
      expect(parseHistorianNumber(value)).toBeNull();
    }
    expect(parseHistorianNumber('1,234.50')).toBe(1234.5);
    expect(parseHistorianNumber('-.5')).toBe(-0.5);
    expect(parseHistorianNumber('1.25e3')).toBe(1250);
    expect(parseHistorianNumber(0)).toBe(0);
  });
  it('counts one PDF date only once and ignores missing or out-of-range days', () => {
    expect(countPdfFuelChartDays([{hour: 1, totalFuel: 0}, {hour: 1, totalFuel: 2},
      {hour: 2, totalFuel: null}, {hour: 3, totalFuel: NaN}, {hour: 31, totalFuel: 5},
      {hour: 4, totalFuel: -3}, {hour: 1.5, totalFuel: 2}], 30)).toBe(2);
    expect(countPdfFuelChartDays([], 32)).toBe(0);
  });
});
