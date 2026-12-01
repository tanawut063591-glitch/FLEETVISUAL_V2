import { getVesselStatusFromTimestamp, VesselOperationalStatus } from '../../../../shared/utils/vessel-status.util';

export type ReportBlockReason = 'checking' | 'unverified' | 'invalid-period';
export interface ReportAvailability {
  reason: ReportBlockReason | null;
  status: VesselOperationalStatus;
  lastSeen: Date | null;
}

/** Same GPS timestamp precedence as Sidebar. Never use report load time or a
 * vessel metadata update as proof of telemetry when a telemetry payload exists. */
export function reportTelemetryTimestamp(vessel: any, now = Date.now()): Date | null {
  if (!vessel) return null;
  const info = vessel.fvInfo || vessel.fv || vessel;
  const data = vessel.newData || vessel.data || {};
  const keys = ['VES_GPS_LAT', 'VES_GPS_LONG', 'VES_GPS_LNG', 'VES_GPS_SPEED',
    'GPS_LAT', 'GPS_LONG', 'GPS_LNG', 'GPS_SPEED', 'LAT', 'LNG', 'LONG'];
  let raw: unknown;
  for (const key of keys) {
    const actual = Object.keys(data).find(k => k.toUpperCase() === key);
    const item = actual ? data[actual] : undefined;
    raw = item?.timestamp || item?.dateTime || item?.DateTime || item?.TimeStamp || item?.timeStamp;
    if (raw) break;
    const sample = Array.isArray(vessel.datas) ? vessel.datas.find((x: any) =>
      String(x?.name || x?.tagName || x?.TagName || x?.Name || '').toUpperCase() === key) : undefined;
    raw = sample?.timestamp || sample?.dateTime || sample?.DateTime || sample?.TimeStamp || sample?.timeStamp;
    if (raw) break;
  }
  if (!raw && !vessel.newData && !Array.isArray(vessel.datas)) {
    raw = info.timestamp || info.lastUpdate || info.lastSeenAt || info.updatedAt || info.dateTime || info.DateTime ||
      vessel.timestamp || vessel.lastUpdate || vessel.lastSeenAt || vessel.updatedAt || vessel.dateTime || vessel.DateTime;
  }
  if (typeof raw !== 'number' && typeof raw !== 'string' && !(raw instanceof Date)) return null;
  const normalized = typeof raw === 'number' && raw < 10_000_000_000 ? raw * 1000 : raw;
  const timestamp = normalized instanceof Date ? normalized.getTime() : new Date(normalized).getTime();
  return Number.isFinite(timestamp) && timestamp > 0 && timestamp <= now ? new Date(timestamp) : null;
}

/** Match the report's existing local-calendar convention and final 23:59 sample. */
export function reportPeriodBounds(kind: 'day' | 'month' | 'range', date: string, rangeEnd?: string): { start: Date; end: Date } | null {
  const parseDay = (value: string): Date | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return null;
    const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    const result = new Date(year, month - 1, day);
    return result.getFullYear() === year && result.getMonth() === month - 1 && result.getDate() === day ? result : null;
  };
  const start = parseDay(kind === 'month' ? `${date}-01` : date);
  if (!start) return null;
  const lastDay = kind === 'month' ? new Date(start.getFullYear(), start.getMonth() + 1, 0)
    : kind === 'range' ? parseDay(rangeEnd || '') : start;
  if (!lastDay || lastDay < start) return null;
  return { start, end: new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate(), 23, 59) };
}

/** A completed historical period may be queried independently of live GPS age.
 * Require the existing authorized sidebar snapshot; the report response, not
 * the live timestamp, determines whether numeric historical content exists. */
export function assessReportAvailability(vessel: any, checked: boolean,
    period: { start: Date; end: Date } | null, now = Date.now()): ReportAvailability {
  const lastSeen = reportTelemetryTimestamp(vessel, now);
  const rawStatus = String(vessel?.fvInfo?.status || vessel?.fv?.status || vessel?.status || '').toLowerCase();
  const status = lastSeen ? getVesselStatusFromTimestamp(lastSeen, now)
    : rawStatus.includes('offline') ? 'offline' : 'nodata';
  const result = (reason: ReportBlockReason | null): ReportAvailability => ({ reason, status, lastSeen });
  if (!checked) return result('checking');
  if (!period || period.end.getTime() + 60_000 > now) return result('invalid-period');
  if (!vessel) return result('unverified');
  return result(null);
}
