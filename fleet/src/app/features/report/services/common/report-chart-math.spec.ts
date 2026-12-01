import { buildReportChartAxis, buildSignedReportChartAxis, signedStackBarBottom, signedStackExtents, signedBarGeometry, chartBarPercent, hourlyPolyline, maxActiveValue, peakMeasuredRow, summarizeHourlyValues } from './report-chart-math';

describe('Report hourly engineering chart math', () => {
  it('uses 100-unit SVG cells, centred above corresponding hour columns', () => {
    const points = hourlyPolyline([{ hour: 0, fuel: 1 }, { hour: 1, fuel: 2 }, { hour: 2, fuel: null }], r => r.fuel, 2);
    expect(points).toBe('50.0,50.0 150.0,0.0 250.0,100.0');
  });
  it('bounds bar percent and protects against invalid axes', () => {
    expect(chartBarPercent(10, 5)).toBe(100);
    expect(chartBarPercent(-1, 5)).toBe(0);
    expect(chartBarPercent(2, Number.POSITIVE_INFINITY)).toBe(0);
    expect(chartBarPercent(null, 10)).toBe(0);
  });
  it('excludes missing/NaN samples but retains genuine zero fuel', () => {
    const rows = [{v: 10}, {v: null}, {v: undefined}, {v: 0}, {v: Number.NaN}];
    expect(summarizeHourlyValues(rows, row => row.v)).toEqual({max: 10, avg: 5, min: 0});
    expect(summarizeHourlyValues([{v: null}], row => row.v)).toEqual({max: 0, avg: 0, min: 0});
  });
  it('makes finite readable axes and keeps active maxima safe', () => {
    const axis = buildReportChartAxis(423);
    expect(axis.max).toBeGreaterThanOrEqual(423);
    expect(axis.ticks[axis.ticks.length - 1]).toBe(0);
    expect(buildReportChartAxis(NaN).max).toBeGreaterThan(0);
    expect(maxActiveValue([{v: null}, {v: 4}], r => r.v)).toBe(4);
  });
  it('keeps the original positive-only axis when every datum is nonnegative', () => {
    const axis = buildSignedReportChartAxis([0, 32.3, 391.8], 391.8);
    expect(axis.min ?? 0).toBe(0);
    expect(axis.max).toBe(buildReportChartAxis(391.8).max);
  });
  it('renders SC GLORY 1 September 2026 day 2 as one thick signed AE stack', () => {
    // Official values: Port -410.5 L, Starboard +347.4 L, total -63.1 L.
    const parts = [-410.5, 347.4];
    const extents = signedStackExtents(parts);
    expect(extents.negative).toBeCloseTo(-410.5, 6);
    expect(extents.positive).toBeCloseTo(347.4, 6);
    const axis = buildSignedReportChartAxis([extents.negative, extents.positive, -63.1], extents.positive);
    const zero = 100 * (-(axis.min ?? 0)) / (axis.max - (axis.min ?? 0));
    const negative = signedStackBarBottom(parts[0], axis);
    const positive = signedStackBarBottom(parts[1], axis, parts[0]);
    expect(negative).toBeLessThan(zero);
    expect(positive).toBeCloseTo(zero, 8);
    expect(negative + signedBarGeometry(parts[0], axis).height).toBeCloseTo(zero, 8);
  });
  it('stacks consecutive components by sign without overlapping, netting or changing measurements', () => {
    const values = [200, -300, 100, -40];
    const { positive, negative } = signedStackExtents(values);
    expect(positive).toBe(300);
    expect(negative).toBe(-340);
    const axis = buildSignedReportChartAxis([positive, negative], positive);
    const zero = 100 * (-(axis.min ?? 0)) / (axis.max - (axis.min ?? 0));
    const a = signedStackBarBottom(values[0], axis);
    const b = signedStackBarBottom(values[1], axis, values[0]);
    const c = signedStackBarBottom(values[2], axis, values[0], values[1]);
    const d = signedStackBarBottom(values[3], axis, values[0], values[1], values[2]);
    expect(a).toBeCloseTo(zero, 8);
    expect(b).toBeLessThan(zero);
    expect(c).toBeCloseTo(a + signedBarGeometry(values[0], axis).height, 8);
    expect(d).toBeLessThan(b);
    expect(values.reduce((total, number) => total + number, 0)).toBe(-40);
    expect(signedStackExtents([null, undefined, NaN, 0])).toEqual({ positive: 0, negative: 0 });
  });
});

describe('Report signed peak and scale regression', () => {
  it('does not clip a measured maximum when the fallback is too small or invalid', () => {
    expect(buildSignedReportChartAxis([0, 400], 1).max).toBeGreaterThanOrEqual(400);
    expect(Number.isFinite(buildSignedReportChartAxis([-10, 40], NaN).max)).toBeTrue();
  });
  it('keeps a negative measured peak and distinguishes no sample from a measured zero', () => {
    const rows = [{v: null}, {v: -5}, {v: -3}, {v: NaN}];
    expect(peakMeasuredRow(rows, r => r.v)).toBe(rows[2]);
    expect(peakMeasuredRow([{v: null}, {v: NaN}], r => r.v)).toBeNull();
    expect(peakMeasuredRow([{v: 0}], r => r.v)?.v).toBe(0);
  });
});
