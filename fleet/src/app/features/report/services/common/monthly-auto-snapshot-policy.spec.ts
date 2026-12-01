import {
  monthlyAutoCacheKey,
  monthlyAutoCacheTtlMs,
  monthlyReportSnapshotTtlMs,
  MONTHLY_COMPLETE_TTL_MS, MONTHLY_PARTIAL_TTL_MS, MONTHLY_RETRY_TTL_MS,
} from './monthly-auto-snapshot-policy';

describe('automatic monthly cache policy', () => {
  it('keys by vessel and full period, not just month label', () => {
    const a = new Date(2027, 0, 1);
    const b = new Date(2027, 0, 31, 23, 59);
    expect(monthlyAutoCacheKey('SC BRAVE', a, b)).not.toBe(monthlyAutoCacheKey('SC GLORY 1', a, b));
    expect(monthlyAutoCacheKey('SC BRAVE', a, b)).not.toBe(monthlyAutoCacheKey('SC BRAVE', a, new Date(2027, 0, 30)));
  });
  it('supports November/December and following years with the same policy', () => {
    const now = new Date(2028, 0, 1).getTime();
    for (const [y, month, days] of [[2026, 10, 30], [2026, 11, 31], [2027, 0, 31]] as const) {
      expect(monthlyAutoCacheTtlMs(new Date(y, month, 1), new Date(y, month, days, 23, 59), now))
        .toBe(6 * 60 * 60_000);
    }
  });
  it('uses shorter cache TTL while the month is still changing', () => {
    expect(monthlyAutoCacheTtlMs(new Date(2026, 10, 1), new Date(2026, 10, 30, 23, 59),
      new Date(2026, 10, 2).getTime())).toBe(5 * 60_000);
  });
});

describe('Partial historical month cache', () => {
  it('does not cache a partial past month for six hours', () => {
    expect(monthlyAutoCacheTtlMs(new Date(2026, 9, 1), new Date(2026, 9, 15, 23, 59), new Date(2026, 11, 1).getTime())).toBe(5 * 60_000);
  });
});


describe('Monthly snapshot quality TTL', () => {
  const start = new Date(2026, 10, 1);
  const end = new Date(2026, 10, 30, 23, 59);
  const now = new Date(2026, 11, 1).getTime();
  const full = {
    hasHistorianSamples: true, coveragePercent: 100, dayCount: 30,
    hourly: Array.from({ length: 31 }, (_, i) => ({ hour: i + 1 })),
    dailyTrend: Array.from({ length: 30 }, () => ({ coveragePercent: 100 })),
  };
  const ttl = (report: Parameters<typeof monthlyReportSnapshotTtlMs>[2]) =>
    monthlyReportSnapshotTtlMs(start, end, report, now);

  it('caches a complete Historian-only month for six hours', () => {
    expect(ttl(full)).toBe(MONTHLY_COMPLETE_TTL_MS);
  });
  it('does not require an official PDF chart', () => {
    const pdf = { ...full, officialPdfRaw: { chartRows: [{ values: [0, 10] }] } };
    expect(ttl(pdf)).toBe(ttl(full));
  });
  it('caches partial coverage for five minutes even with PDF chart data', () => {
    expect(ttl({ ...full, coveragePercent: 33.3,
      officialPdfRaw: { chartRows: [{ values: [0, 10] }] } })).toBe(MONTHLY_PARTIAL_TTL_MS);
  });
  it('checks actual daily coverage, not the rounded monthly headline or 31 slots', () => {
    expect(ttl({ ...full, dailyTrend: full.dailyTrend.map((day, i) => i === 0
      ? { coveragePercent: 99.99 } : day) })).toBe(MONTHLY_PARTIAL_TTL_MS);
    expect(ttl({ ...full, dayCount: 29 })).toBe(MONTHLY_PARTIAL_TTL_MS);
  });
  it('retries a failed day or PDF-only report after two minutes', () => {
    expect(ttl({ ...full, historianFailedDays: 1 })).toBe(MONTHLY_RETRY_TTL_MS);
    expect(ttl({ ...full, hasHistorianSamples: false, coveragePercent: 0,
      officialPdfRaw: { overviewMetrics: [{ values: [0] }] } })).toBe(MONTHLY_RETRY_TTL_MS);
  });
  it('does not retain missing data, malformed slots or invalid dates in the UI cache', () => {
    expect(ttl(null)).toBe(0);
    expect(ttl({ ...full, hasHistorianSamples: false, coveragePercent: 0 })).toBe(0);
    expect(ttl({ ...full, hourly: [] })).toBe(0);
    expect(monthlyReportSnapshotTtlMs(new Date(NaN), end, full, now)).toBe(0);
  });
  it('keeps the short calendar TTL for a month that has not finished', () => {
    expect(monthlyReportSnapshotTtlMs(start, end, full, start.getTime())).toBe(MONTHLY_PARTIAL_TTL_MS);
  });
  it('uses actual calendar length in leap February', () => {
    const feb = { ...full, dayCount: 29, dailyTrend: full.dailyTrend.slice(0, 29) };
    expect(monthlyReportSnapshotTtlMs(new Date(2028, 1, 1), new Date(2028, 1, 29, 23, 59), feb,
      new Date(2028, 2, 1).getTime())).toBe(MONTHLY_COMPLETE_TTL_MS);
  });
});
