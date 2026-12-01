/**
 * Convert PDF begin/end coordinates to map markers without manufacturing a GPS
 * track. Monthly PDFs contain a position summary, not a route-point series.
 */
export interface ReportMapPosition {
  latitude: number;
  longitude: number;
  heading?: number | null;
}

interface ReportTrackingInput {
  begin?: ReportMapPosition | null;
  end?: ReportMapPosition | null;
  route?: readonly ReportMapPosition[] | null;
}

interface OfficialTrackingInput {
  begin?: { position?: string; heading?: number | null } | null;
  end?: { position?: string; heading?: number | null } | null;
}

export interface ReportMapTrack {
  route: ReportMapPosition[];
  begin: ReportMapPosition | null;
  end: ReportMapPosition | null;
  fromOfficialEndpoints: boolean;
  hasGpsRoute: boolean;
}

export function validReportMapPosition(point: ReportMapPosition | null | undefined): point is ReportMapPosition {
  return !!point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude) &&
    Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180 &&
    !(point.latitude === 0 && point.longitude === 0);
}

/** Accept C# PDF DMS (° or ? glyph, minute/second primes) and decimal degrees. */
export function parseOfficialTrackingPosition(raw: string | null | undefined): ReportMapPosition | null {
  if (!raw) return null;
  const input = String(raw)
    .replace(/[º˚]/g, '°')
    .replace(/[′’]/g, "'")
    .replace(/[″”]/g, '"');
  const parts = input.split(/\s*,\s*/);
  if (parts.length !== 2) return null;

  const parseAxis = (part: string, expected: 'latitude' | 'longitude'): number | null => {
    const match = part.trim().match(/^(-?\d+(?:\.\d+)?)\s*(?:[°?]\s*(?:(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*(?:''|"|')?\s*)?)?)?([NSEW])\s*$/i);
    if (!match) return null;
    const direction = match[4].toUpperCase();
    if (expected === 'latitude' && direction !== 'N' && direction !== 'S') return null;
    if (expected === 'longitude' && direction !== 'E' && direction !== 'W') return null;
    const degrees = Number(match[1]);
    const minutes = Number(match[2] ?? '0');
    const seconds = Number(match[3] ?? '0');
    if (!Number.isFinite(degrees) || !Number.isFinite(minutes) || !Number.isFinite(seconds) ||
        minutes >= 60 || seconds >= 60 || degrees < 0) return null;
    const unsigned = degrees + minutes / 60 + seconds / 3600;
    const value = (direction === 'S' || direction === 'W') ? -unsigned : unsigned;
    return Math.abs(value) <= (expected === 'latitude' ? 90 : 180) ? value : null;
  };

  const latitude = parseAxis(parts[0], 'latitude');
  const longitude = parseAxis(parts[1], 'longitude');
  if (latitude === null || longitude === null) return null;
  const point = { latitude, longitude };
  return validReportMapPosition(point) ? point : null;
}

export function resolveReportMapTrack(
  tracking: ReportTrackingInput | null | undefined,
  officialTracking?: OfficialTrackingInput | null,
): ReportMapTrack {
  const route = (tracking?.route ?? []).filter(validReportMapPosition);
  const officialBegin = parseOfficialTrackingPosition(officialTracking?.begin?.position);
  const officialEnd = parseOfficialTrackingPosition(officialTracking?.end?.position);
  const fromOfficialEndpoints = !!officialBegin || !!officialEnd;
  const begin = officialBegin
    ? { ...officialBegin, heading: officialTracking?.begin?.heading }
    : validReportMapPosition(tracking?.begin) ? tracking!.begin! : route[0] ?? null;
  const end = officialEnd
    ? { ...officialEnd, heading: officialTracking?.end?.heading }
    : validReportMapPosition(tracking?.end) ? tracking!.end! : route[route.length - 1] ?? null;
  return { route, begin, end, fromOfficialEndpoints, hasGpsRoute: route.length > 1 };
}
