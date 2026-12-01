import { isRecoverableReportDayFailure, reportDayConcurrency, reportPeriodCacheTtlMs } from './report-load-policy';

describe('Report load and cache policy', () => {
  it('never exceeds two concurrently processed days', () => {
    expect(reportDayConcurrency(0)).toBe(1);
    expect(reportDayConcurrency(1)).toBe(1);
    expect(reportDayConcurrency(30)).toBe(2);
  });

  it('retains a fully completed historical month for six hours in the local session', () => {
    const now = new Date(2026, 9, 20).getTime();
    const from = new Date(2026, 8, 1);
    const to = new Date(2026, 8, 30, 23, 59);
    expect(reportPeriodCacheTtlMs(from, to, 'month', now)).toBe(6 * 60 * 60_000);
    expect(reportPeriodCacheTtlMs(from, to, 'range', now)).toBe(60 * 60_000);
  });

  it('does not extend caching for the current incomplete month', () => {
    const now = new Date(2026, 9, 20).getTime();
    const from = new Date(2026, 9, 1);
    const to = new Date(2026, 9, 31, 23, 59);
    expect(reportPeriodCacheTtlMs(from, to, 'month', now)).toBe(60 * 60_000);
  });
});

describe('Partial report period cache', () => {
  it('does not extend a partial historical month to six hours', () => {
    const now = new Date(2026, 11, 1).getTime();
    expect(reportPeriodCacheTtlMs(new Date(2026, 9, 2), new Date(2026, 9, 31, 23, 59), 'month', now)).toBe(60 * 60_000);
    expect(reportPeriodCacheTtlMs(new Date(2026, 9, 1), new Date(2026, 9, 15, 23, 59), 'month', now)).toBe(60 * 60_000);
  });
});

describe('Historian day retrieval failures', () => {
  it('preserves successfully retrieved days when another day has a transport failure', () => {
    for (const status of [0, 404, 408, 429, 500, 502, 503, 504]) {
      expect(isRecoverableReportDayFailure({ status })).toBeTrue();
    }
    expect(isRecoverableReportDayFailure({ name: 'TimeoutError' })).toBeTrue();
  });
  it('never treats denied access or code errors as an empty measurement', () => {
    for (const status of [400, 401, 403, 422]) expect(isRecoverableReportDayFailure({ status })).toBeFalse();
    expect(isRecoverableReportDayFailure(new TypeError('bad model'))).toBeFalse();
    expect(isRecoverableReportDayFailure(null)).toBeFalse();
  });
});
