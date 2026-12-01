import { setBoundedReportCache } from './report-cache.util';

describe('Blank last-day report caching', () => {
  const blank = (date: Date) => ({
    periodStart: date,
    periodEnd: new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59),
    coveragePercent: 0, totalFuelUsed: 0, tracking: { begin: null, end: null },
    hourly: [{ active: false }],
  });

  it('shortens a missing October 31 report to a two-minute retry interval', () => {
    const cache = new Map<string, { value: ReturnType<typeof blank>; expiresAt: number }>();
    const day = new Date(2026, 9, 31);
    const requestedExpiry = Date.now() + 60 * 60_000;
    setBoundedReportCache(cache, 'oct31', { value: blank(day), expiresAt: requestedExpiry });
    expect(cache.get('oct31')!.expiresAt).toBeLessThan(requestedExpiry);
    expect(cache.get('oct31')!.expiresAt).toBeGreaterThan(Date.now() + 60_000);
  });

  it('keeps the existing TTL for a measured report on October 31', () => {
    const cache = new Map<string, { value: ReturnType<typeof blank>; expiresAt: number }>();
    const report = { ...blank(new Date(2026, 9, 31)), coveragePercent: 80 };
    const expiry = Date.now() + 60 * 60_000;
    setBoundedReportCache(cache, 'measured', { value: report, expiresAt: expiry });
    expect(cache.get('measured')!.expiresAt).toBe(expiry);
  });

  it('does not modify ordinary day report caching', () => {
    const cache = new Map<string, { value: ReturnType<typeof blank>; expiresAt: number }>();
    const expiry = Date.now() + 60 * 60_000;
    setBoundedReportCache(cache, 'oct30', { value: blank(new Date(2026, 9, 30)), expiresAt: expiry });
    expect(cache.get('oct30')!.expiresAt).toBe(expiry);
  });
});

describe('Explicit no-data report caching', () => {
  it('retries a missing ordinary day promptly', () => {
    const cache = new Map<string, { value: { hasHistorianSamples: boolean }; expiresAt: number }>();
    const expiry = Date.now() + 3600000;
    setBoundedReportCache(cache, 'missing', { value: { hasHistorianSamples: false }, expiresAt: expiry });
    expect(cache.get('missing')!.expiresAt).toBeLessThan(expiry);
    expect(cache.get('missing')!.expiresAt).toBeGreaterThan(Date.now() + 60000);
  });
  it('does not shorten a valid PDF-backed report or actual zero-reading day', () => {
    const cache = new Map<string, { value: { hasHistorianSamples: boolean; officialPdfRaw?: object }; expiresAt: number }>();
    const expiry = Date.now() + 3600000;
    setBoundedReportCache(cache, 'pdf', { value: { hasHistorianSamples: false, officialPdfRaw: {} }, expiresAt: expiry });
    setBoundedReportCache(cache, 'zero', { value: { hasHistorianSamples: true }, expiresAt: expiry });
    expect(cache.get('pdf')!.expiresAt).toBe(expiry);
    expect(cache.get('zero')!.expiresAt).toBe(expiry);
  });
});


describe('Monthly adapter cache expiry', () => {
  const full = {
    periodKind: 'month', periodStart: new Date(2026, 10, 1),
    periodEnd: new Date(2026, 10, 30, 23, 59),
    hasHistorianSamples: true, coveragePercent: 100, dayCount: 30,
    hourly: Array.from({ length: 31 }, () => ({ active: true })),
    dailyTrend: Array.from({ length: 30 }, () => ({ coveragePercent: 100 })),
    historianFailedDays: 0,
  };
  it('keeps complete months at the caller TTL but shortens partial and failed months', () => {
    const cache = new Map<string, { value: typeof full; expiresAt: number }>();
    // The existing expiry can be shorter than the policy, but never extended.
    const expiry = Date.now() + 60 * 60_000;
    // Use an already completed period independently of the actual test date.
    const old = { ...full, periodStart: new Date(2020, 10, 1), periodEnd: new Date(2020, 10, 30, 23, 59) };
    setBoundedReportCache(cache, 'full', { value: old, expiresAt: expiry });
    expect(cache.get('full')!.expiresAt).toBe(expiry);
    setBoundedReportCache(cache, 'partial', { value: { ...old, coveragePercent: 50 }, expiresAt: expiry });
    expect(cache.get('partial')!.expiresAt).toBeLessThan(expiry);
    expect(cache.get('partial')!.expiresAt).toBeGreaterThan(Date.now() + 2 * 60_000);
    setBoundedReportCache(cache, 'failed', { value: { ...old, historianFailedDays: 1 }, expiresAt: expiry });
    expect(cache.get('failed')!.expiresAt).toBeLessThan(cache.get('partial')!.expiresAt);
  });
});
