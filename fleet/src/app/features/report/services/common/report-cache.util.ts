import { setBoundedReportCache as setSharedBoundedReportCache } from '../../../../shared/utils/bounded-cache.util';
import { monthlyReportSnapshotTtlMs, MONTHLY_RETRY_TTL_MS } from './monthly-auto-snapshot-policy';

/**
 * Keep normally completed reports fast. A genuinely blank month-end day must not
 * remain frozen for an hour if the historian finishes indexing late or a
 * rollover-window request recovers after the initial attempt.
 *
 * Monthly aggregate entries also respect actual reference-channel coverage.
 * Daily no-data handling remains unchanged. No measurements or PDF calculations
 * are altered by this expiry policy.
 */
export function setBoundedReportCache<K, V extends { expiresAt: number }>(
  cache: Map<K, V>, key: K, entry: V, maxEntries = 16,
): void {
  const payload = (entry as { value?: unknown }).value;
  const report = payload as {
    periodKind?: unknown;
    dayCount?: number;
    dailyTrend?: readonly { coveragePercent: number }[];
    historianFailedDays?: number;
    periodStart?: unknown;
    periodEnd?: unknown;
    coveragePercent?: number;
    hasHistorianSamples?: boolean;
    officialPdfRaw?: NonNullable<Parameters<typeof monthlyReportSnapshotTtlMs>[2]>['officialPdfRaw'];
    totalFuelUsed?: unknown;
    tracking?: { begin?: unknown; end?: unknown };
    hourly?: Array<{ active?: boolean }>;
  } | null;
  let expiry = entry.expiresAt;

  // Apply the same quality-aware limit to the adapter-level monthly cache.
  // Otherwise an expired UI snapshot could immediately reuse a six-hour partial report.
  // Keep the existing short negative cache to protect the historian from repeated misses.
  if (report?.periodKind === 'month' && report.periodStart instanceof Date &&
      report.periodEnd instanceof Date) {
    const ttl = monthlyReportSnapshotTtlMs(report.periodStart, report.periodEnd, report);
    expiry = Math.min(expiry, Date.now() + (ttl || MONTHLY_RETRY_TTL_MS));
  }

  // Explicit absence is stronger evidence than legacy defaults (e.g. zero RPM
  // or standby hours). Retry promptly for every date, not just month-end.
  // Preserve validated PDF-backed reports and the existing legacy fallback.
  if (report?.hasHistorianSamples === false && !report.officialPdfRaw) {
    expiry = Math.min(expiry, Date.now() + 2 * 60_000);
  }

  if (report && report.periodStart instanceof Date && report.periodEnd instanceof Date &&
      Array.isArray(report.hourly) && report.hourly.length > 0) {
    const first = report.periodStart;
    const last = report.periodEnd;
    const isMonthEndDay = first.getDate() ===
      new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const singleDay = first.getFullYear() === last.getFullYear() &&
      first.getMonth() === last.getMonth() && first.getDate() === last.getDate();
    const hasNoData = !(Number(report.coveragePercent) > 0) &&
      !(Number(report.totalFuelUsed) > 0) &&
      !report.tracking?.begin && !report.tracking?.end &&
      !report.hourly.some((row) => !!row.active);
    if (isMonthEndDay && singleDay && hasNoData) {
      expiry = Math.min(expiry, Date.now() + 2 * 60_000);
    }
  }

  setSharedBoundedReportCache(cache, key,
    expiry === entry.expiresAt ? entry : { ...entry, expiresAt: expiry }, maxEntries);
}

/**
 * A service may live longer than a login session. Invalidate expensive in-memory
 * report values and in-flight lookups if the authenticated operator changes.
 * No token is written to disk or added to a request/cache key; the token is held
 * only by the service's ephemeral session marker for equality checks.
 * Call before reading either daily or period cache in each vessel adapter.
 */
export function resetReportCacheForAuthChange(
  marker: { token: string | null },
  ...caches: Array<{ clear(): void }>
): void {
  let token = '';
  if (typeof localStorage !== 'undefined') {
    try {
      token = localStorage.getItem('vesselToken2') || localStorage.getItem('vesselToken') || '';
    } catch {
      token = '';
    }
  }
  if (marker.token === token) return;
  marker.token = token;
  for (const cache of caches) cache.clear();
}
