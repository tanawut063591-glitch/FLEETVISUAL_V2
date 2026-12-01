/**
 * Report loading policy (pure; safe to unit-test without Angular).
 *
 * Multiple full daily bundles may overlap, but all single-tag historian HTTP
 * requests remain capped at TWO globally by NewHttpClientService. A two-day
 * pipeline lets PDF lookups / CPU aggregation run while the next day waits
 * for free historian slots. It does not increase the historian tag ceiling.
 */
export const REPORT_MAX_CONCURRENT_DAYS = 2;

export function reportDayConcurrency(dayCount: number): number {
  if (!Number.isFinite(dayCount) || dayCount <= 1) return 1;
  return Math.min(REPORT_MAX_CONCURRENT_DAYS, Math.max(1, Math.floor(dayCount)));
}


/** Cache only fully ended monthly windows longer than a generic date range.
 * Historical corrections can still be fetched with the existing force-refresh
 * button, and logout invalidates per-session report caches. */
export function reportPeriodCacheTtlMs(
  start: Date, end: Date, periodKind: string, nowMs = Date.now(),
): number {
  const ONE_HOUR = 60 * 60_000;
  const SIX_HOURS = 6 * ONE_HOUR;
  if (periodKind !== 'month' || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    return ONE_HOUR;
  }
  // A monthly window only qualifies if the calendar month is fully in the past.
  const nextMonthStart = new Date(start.getFullYear(), start.getMonth() + 1, 1).getTime();
  const monthStart = new Date(start.getFullYear(), start.getMonth(), 1).getTime();
  return start.getTime() === monthStart && nextMonthStart <= nowMs &&
    end.getTime() >= nextMonthStart - 60_000 && end.getTime() < nextMonthStart
    ? SIX_HOURS
    : ONE_HOUR;
}

/** Only transport/server failures are recoverable as missing days. Authentication,
 * authorization, programming errors and unknown failures must propagate. */
export function isRecoverableReportDayFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const failure = error as { status?: unknown; name?: unknown };
  if (failure.status === 401 || failure.status === 403) return false;
  if (failure.name === 'TimeoutError') return true;
  const status = failure.status;
  return typeof status === 'number' && (status === 0 || status === 404 ||
    status === 408 || status === 429 || (status >= 500 && status <= 599));
}
