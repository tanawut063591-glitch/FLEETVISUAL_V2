import { parseOfficialTrackingPosition } from './report-tracking-map.util';
/** Canonical report identities, including names printed by the legacy C# PDF generator. */
export function monthlyPdfIdentity(value: unknown): string {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/\bscena (raja|sultan)\b/g, 'sc $1')
    .replace(/\bsc cholruedee\b/g, 'sc choluedee')
    .replace(/\bbourbon liberty 233\b/g, 'bb liberty 233')
    .replace(/\s+/g, '-');
}

export function monthlyPdfHeadingMatches(heading: string, vessel: string, period: string): boolean {
  const identity = monthlyPdfIdentity(vessel);
  if (!identity || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return false;
  const month = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(period.slice(5, 7)) - 1];
  const year = period.slice(2, 4);
  const lastDay = new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0).getDate();
  // Require both printed period endpoints, not just a matching month token.
  const periodPattern = new RegExp(`\\b01-${month}-${year}\\s+00:00\\s+to\\s+${lastDay}-${month}-${year}\\s+23:59\\b`, 'i');
  return /MONTHLY\s+REPORT/i.test(heading) && periodPattern.test(heading) &&
    (`-${monthlyPdfIdentity(heading)}-`).includes(`-${identity}-`);
}

export interface MonthlyPdfTrackingRow {
  timestamp: string; position: string; speed: number; heading: number;
}

/** Extract only the printed tracking summary. The PDF does not contain a GPS route. */
export function parseMonthlyPdfTracking(rows: readonly { full: string }[], page: number): {
  page: number; distanceNm: number | null; begin?: MonthlyPdfTrackingRow; end?: MonthlyPdfTrackingRow;
} | null {
  if (!rows.some(row => /^Vessel Tracking$/i.test(row.full.trim()))) return null;
  const endpoints: { begin?: MonthlyPdfTrackingRow; end?: MonthlyPdfTrackingRow } = {};
  let distanceNm: number | null = null;
  for (const { full } of rows) {
    const match = full.match(/^(Begin|End) Position\s*\[([^\]]+)\]\s+(.+?)\s+([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)$/i);
    if (match) {
      const key = match[1].toLowerCase() === 'begin' ? 'begin' : 'end';
      if (parseOfficialTrackingPosition(match[3])) endpoints[key] = { timestamp: match[2], position: match[3], speed: Number(match[4]), heading: Number(match[5]) };
    }
    const total = full.match(/^Total Distance\s*\(NM\)\s+([\d,]+(?:\.\d+)?)$/i);
    if (total) { const value = Number(total[1].replace(/,/g, '')); if (Number.isFinite(value)) distanceNm = value; }
  }
  return distanceNm !== null || endpoints.begin || endpoints.end ? { page, distanceNm, ...endpoints } : null;
}
