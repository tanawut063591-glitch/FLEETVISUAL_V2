import { hasReportPeriodData } from './historian-coverage';

/**
 * Monthly report auto-cache: calendar and data-quality policy. No source values are changed.
 * Cached results belong only to the currently authenticated SPA session.
 */
export const MONTHLY_AUTO_CACHE_VERSION = 'monthly-ui-v3-quality-aware';
export const MONTHLY_AUTO_CACHE_MAX_ENTRIES = 32;

/** Read exact report period boundaries, not just a month label, into the key. */
export function monthlyAutoCacheKey(vesselIdentity: string, start: Date, end: Date): string {
  return [
    MONTHLY_AUTO_CACHE_VERSION,
    vesselIdentity.trim(),
    start.getTime(),
    end.getTime(),
  ].join('|');
}

/** Completed months: 6h. Current/partial windows: only 5min.
 * Neither period is persisted to browser storage. Refresh always bypasses cache.
 */
export function monthlyAutoCacheTtlMs(start: Date, end: Date, nowMs = Date.now()): number {
  const nextMonth = new Date(start.getFullYear(), start.getMonth() + 1, 1).getTime();
  const isComplete = start.getDate() === 1 && start.getHours() === 0 &&
    start.getMinutes() === 0 && start.getSeconds() === 0 && start.getMilliseconds() === 0 &&
    Number.isFinite(end.getTime()) && end.getTime() >= nextMonth - 60_000 &&
    end.getTime() < nextMonth && nextMonth <= nowMs;
  return isComplete ? MONTHLY_COMPLETE_TTL_MS : MONTHLY_PARTIAL_TTL_MS;
}

export const MONTHLY_COMPLETE_TTL_MS = 6 * 60 * 60_000;
export const MONTHLY_PARTIAL_TTL_MS = 5 * 60_000;
export const MONTHLY_RETRY_TTL_MS = 2 * 60_000;

interface MonthlyCacheReport {
  hasHistorianSamples?: boolean;
  coveragePercent?: number;
  historianFailedDays?: number;
  dayCount?: number;
  hourly?: readonly unknown[];
  dailyTrend?: readonly { coveragePercent: number }[];
  officialPdfRaw?: NonNullable<Parameters<typeof hasReportPeriodData>[0]>['officialPdfRaw'];
}

/** The 31 chart slots (including unused dates) are not evidence of completeness.
 * Long retention requires actual full reference-channel coverage on every day.
 * PDF coverage is independent; an absent PDF does not invalidate measured data.
 */
export function monthlyReportSnapshotTtlMs(
  start: Date, end: Date, report: MonthlyCacheReport | null | undefined,
  nowMs = Date.now(),
): number {
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start ||
      !report || !Array.isArray(report.hourly) || report.hourly.length !== 31 ||
      !hasReportPeriodData(report)) return 0;
  if (report.hasHistorianSamples !== true || (report.historianFailedDays ?? 0) !== 0) {
    return MONTHLY_RETRY_TTL_MS;
  }
  const calendarTtl = monthlyAutoCacheTtlMs(start, end, nowMs);
  const expectedDays = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  const complete = report.coveragePercent === 100 && report.dayCount === expectedDays &&
    Array.isArray(report.dailyTrend) && report.dailyTrend.length === expectedDays &&
    report.dailyTrend.every(day => day.coveragePercent === 100);
  return complete ? calendarTtl : MONTHLY_PARTIAL_TTL_MS;
}
