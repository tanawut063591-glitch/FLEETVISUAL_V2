/** Coverage of the report reference channel: actual unique sampled minutes only. */
const MINUTE_MS = 60_000;
export interface HistorianCoveragePoint { timestamp: Date; value: number; }

export function parseHistorianNumber(raw: unknown): number | null {
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const text = String(raw).trim();
  // Accept decimal readings (including valid thousands separators and exponent),
  // not hexadecimal or malformed groups such as '1,2' that would become 12.
  if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
  const value = Number(text.replace(/,/g, ''));
  return Number.isFinite(value) ? value : null;
}

export function historianMinuteCoverage(
  points: readonly HistorianCoveragePoint[], start: Date, end: Date,
  exactMinute = false,
): number {
  const first = Math.floor(start.getTime() / MINUTE_MS);
  const last = Math.floor(end.getTime() / MINUTE_MS);
  if (!Number.isFinite(first) || !Number.isFinite(last) || end < start || last < first) return 0;
  const buckets = new Set<number>();
  for (const point of points) {
    if (!point || !(point.timestamp instanceof Date) || !Number.isFinite(point.value)) continue;
    const time = point.timestamp.getTime();
    if (!Number.isFinite(time) || (exactMinute && time % MINUTE_MS !== 0)) continue;
    const bucket = Math.floor(time / MINUTE_MS);
    if (bucket >= first && bucket <= last) buckets.add(bucket);
  }
  return (buckets.size / (last - first + 1)) * 100;
}

/** Never round incomplete coverage up to a misleading 100%. */
export function historianCoverageLabel(percent: number): string {
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) return '—';
  if (percent === 100) return '100%';
  if (percent >= 99.95) return '<100%';
  if (percent > 0 && percent < 0.05) return '<0.1%';
  return `${Number(percent.toFixed(1))}%`;
}

/** Evidence of at least one finite historian sample in the selected minute window.
 * Excludes the extra next-midnight sample used only by legacy PDF arithmetic. */
export function hasHistorianPeriodSamples(
  series: ReadonlyMap<string, readonly HistorianCoveragePoint[]>, start: Date, end: Date,
): boolean {
  const first = Math.floor(start.getTime() / MINUTE_MS);
  const last = Math.floor(end.getTime() / MINUTE_MS);
  if (!Number.isFinite(first) || !Number.isFinite(last) || end < start) return false;
  for (const points of series.values()) {
    for (const point of points) {
      if (!point || !(point.timestamp instanceof Date) || !Number.isFinite(point.value)) continue;
      const minute = Math.floor(point.timestamp.getTime() / MINUTE_MS);
      if (minute >= first && minute <= last) return true;
    }
  }
  return false;
}

/** Remove completely unsampled days from monthly arithmetic, not the calendar
 * denominator. Keep the empty model when every day is missing so the UI can
 * show its no-data state and the independently validated PDF can still load. */
export function observedMonthlyReports<T extends { hasHistorianSamples?: boolean }>(reports: readonly T[]): readonly T[] {
  const observed = reports.filter(report => report.hasHistorianSamples !== false);
  return observed.length ? observed : reports;
}

/** Legacy summary defaults (0 RPM, 24h standby, active chart slots) are not
 * evidence. Accept real historian samples or finite values from a validated
 * monthly PDF overlay; a zero reading is valid in either source. */
export function hasReportPeriodData(report: {
  hasHistorianSamples?: boolean; coveragePercent?: number;
  officialPdfRaw?: { overviewMetrics?: readonly { values: readonly unknown[] }[]; chartRows?: readonly { values: readonly unknown[] }[] };
} | null | undefined): boolean {
  if (!report) return false;
  if (report.hasHistorianSamples === true || (typeof report.coveragePercent === 'number' && Number.isFinite(report.coveragePercent) && report.coveragePercent > 0)) return true;
  const pdf = report.officialPdfRaw;
  return !!pdf && [...(pdf.overviewMetrics || []), ...(pdf.chartRows || [])].some(row =>
    row.values.some(value => typeof value === 'number' && Number.isFinite(value)));
}

/** Count unique valid calendar day slots, not repeated rows. */
export function countPdfFuelChartDays(rows: readonly { hour: number; totalFuel?: number | null }[], dayCount: number): number {
  if (!Number.isInteger(dayCount) || dayCount < 1 || dayCount > 31) return 0;
  return new Set(rows.filter(row => Number.isInteger(row.hour) && row.hour >= 1 && row.hour <= dayCount &&
    typeof row.totalFuel === 'number' && Number.isFinite(row.totalFuel)).map(row => row.hour)).size;
}
