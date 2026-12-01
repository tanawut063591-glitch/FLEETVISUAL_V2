import { buildFuelQualityNotice, reportFuelSplit, reportFuelRingBackground, reportFuelTotalDifference } from './report-fuel-quality';

describe('Report fuel data provenance (presentation-only)', () => {
  const verified = {
    mainEngineFuelTotal: 0, auxiliaryFuelTotal: 6226.09, totalFuelUsed: 6226.09,
    auxSummary: [153, 4132.09, 1253, 688].map(v => ({ fuelUsed: v })),
    quality: { historianSource: 'report' as const, pdfParityVerified: true, warnings: [] },
  };
  it('checks SC WINTER 18-Oct PDF totals without hard-coded production overrides', () => {
    expect(buildFuelQualityNotice(verified, true)?.severity).toBe('ok');
  });
  it('detects 201 L discrepancy when A/E4=889 but the validated A/E total=6226.09', () => {
    const wrong = { ...verified, auxSummary: [153, 4132.09, 1253, 889].map(fuelUsed => ({ fuelUsed })) };
    const notice = buildFuelQualityNotice(wrong, true);
    expect(notice?.severity).toBe('error');
    expect(notice?.details.some(s => s.includes('6,427'))).toBeFalse(); // raw numbers in decimal canonical string
    expect(notice?.details.some(s => s.includes('6427.09'))).toBeTrue();
  });
  it('shows PDF/historian discrepancies distinctly from arithmetic mistakes', () => {
    const notice = buildFuelQualityNotice({ ...verified, quality: {
      historianSource: 'api2' as const, pdfParityVerified: false,
      warnings: ['Daily PDF page-1 fuel totals replaced inconsistent historian values: A/E4 889 vs PDF 688'],
    } }, true);
    expect(notice?.severity).toBe('warning');
    expect(notice?.headline).toContain('Official PDF');
  });
  it('does not claim official verification when source reports no PDF', () => {
    const notice = buildFuelQualityNotice({ ...verified, quality: {historianSource: 'api2' as const, pdfParityVerified: false, warnings: []} }, true);
    expect(notice?.severity).toBe('warning');
  });
  it('avoids unsolicited warnings on other vessels unless totals mismatch', () => {
    const other = { mainEngineFuelTotal: 10, auxiliaryFuelTotal: 20, totalFuelUsed: 30 };
    expect(buildFuelQualityNotice(other, false)).toBeNull();
    expect(buildFuelQualityNotice({...other,totalFuelUsed: 33},false)?.severity).toBe('error');
  });
});


describe('Fuel mix chart distribution', () => {
  it('uses nonnegative category subtotals for shares', () => {
    expect(reportFuelSplit(75, 25)).toEqual({ main: 75, aux: 25 });
    expect(reportFuelSplit(0, 100)).toEqual({ main: 0, aux: 100 });
    expect(reportFuelSplit(50, 30)).toEqual({ main: 62.5, aux: 37.5 });
  });
  it('does not create shares from invalid or zero category values', () => {
    expect(reportFuelSplit(-10, 100)).toBeNull();
    expect(reportFuelSplit(0, 0)).toBeNull();
    expect(reportFuelSplit(NaN, 20)).toBeNull();
    expect(reportFuelSplit(20, Infinity)).toBeNull();
    expect(reportFuelSplit(Number.MAX_VALUE, Number.MAX_VALUE)).toBeNull();
  });
  it('retains the SC WINTER mismatch separately from a valid full auxiliary split', () => {
    expect(reportFuelSplit(0, 150286.9)).toEqual({ main: 0, aux: 100 });
    expect(reportFuelTotalDifference(0, 150286.9, 150234)).toBeCloseTo(52.9, 2);
    expect(buildFuelQualityNotice({ mainEngineFuelTotal: 0, auxiliaryFuelTotal: 150286.9, totalFuelUsed: 150234 }, true)?.severity).toBe('error');
  });
  it('retains the sign and ignores rounding noise or missing totals', () => {
    expect(reportFuelTotalDifference(50, 30, 100)).toBe(-20);
    expect(reportFuelTotalDifference(50, 30, 80.05)).toBeNull();
    expect(reportFuelTotalDifference(50, 30, NaN)).toBeNull();
  });
});

describe('Report fuel ring rendering', () => {
  it('renders the SC WINTER all-auxiliary example as a full teal ring', () => {
    expect(reportFuelRingBackground(reportFuelSplit(0, 150286.9)))
      .toBe('var(--report-fuel-auxiliary, #14b8a6)');
  });
  it('renders a full blue ring when all fuel is main-engine fuel', () => {
    expect(reportFuelRingBackground(reportFuelSplit(120, 0)))
      .toBe('var(--report-fuel-main, #2563eb)');
  });
  it('uses both theme colors for a valid mixed split', () => {
    const background = reportFuelRingBackground(reportFuelSplit(75, 25));
    expect(background).toContain('75%');
    expect(background).toContain('--report-fuel-main');
    expect(background).toContain('--report-fuel-auxiliary');
  });
  it('does not paint a false full ring for missing, signed or zero category totals', () => {
    for (const split of [reportFuelSplit(0, 0), reportFuelSplit(-5, 15), reportFuelSplit(NaN, 20)]) {
      expect(reportFuelRingBackground(split)).toBe('var(--report-empty-donut, #e2e8f0)');
    }
  });
});

// November samples from the displayed report: mismatched reported totals
// must never disable otherwise valid category shares.
describe('Auxiliary-only vessel fuel mix regression', () => {
  for (const [name, auxiliary, total] of [
    ['SC BONGKOT', 158710.8, 158716],
    ['SC WINTER', 150286.9, 150234],
  ] as const) {
    it(`keeps ${name} teal without rewriting the total`, () => {
      const split = reportFuelSplit(0, auxiliary);
      expect(split).toEqual({ main: 0, aux: 100 });
      expect(reportFuelRingBackground(split)).toBe('var(--report-fuel-auxiliary, #14b8a6)');
      expect(reportFuelTotalDifference(0, auxiliary, total)).toBeCloseTo(auxiliary - total, 3);
    });
  }
});
