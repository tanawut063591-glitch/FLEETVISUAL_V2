import { assessReportAvailability, reportPeriodBounds, reportTelemetryTimestamp } from './report-availability';

describe('Report period availability', () => {
  const now = new Date(2026, 11, 1, 9, 27).getTime();
  const day = reportPeriodBounds('day', '2026-11-30');
  const row = (timestamp: unknown, status = '') => ({ fvInfo: { status }, newData: { VES_GPS_LAT: { timestamp } } });
  const old = new Date(2026, 10, 11, 9, 0);
  const current = new Date(2026, 11, 1, 9, 23);
  const decision = (timestamp: unknown, period = day) => assessReportAvailability(row(timestamp), true, period, now);

  it('allows a historian lookup even after 20 days offline', () => {
    expect(decision(old).reason).toBeNull();
    expect(decision(old).status).toBe('offline');
  });
  it('allows a completed day preceding the last telemetry even while offline', () => {
    const result = decision(old, reportPeriodBounds('day', '2026-11-10'));
    expect(result.reason).toBeNull();
    expect(result.status).toBe('offline');
  });
  it('allows a day that overlaps the outage', () => {
    expect(decision(old, reportPeriodBounds('day', '2026-11-11')).reason).toBeNull();
  });
  it('allows a month overlapping the outage', () => {
    expect(decision(old, reportPeriodBounds('month', '2026-11')).reason).toBeNull();
  });
  it('allows a completed month before the outage', () => {
    expect(decision(old, reportPeriodBounds('month', '2026-10')).reason).toBeNull();
  });
  it('allows an online vessel with a timestamp after the period', () => {
    expect(decision(current).reason).toBeNull();
    expect(decision(current).status).toBe('online');
  });
  it('allows an idle vessel with a timestamp after the period', () => {
    const result = decision(new Date(now - 2 * 3600000));
    expect(result.reason).toBeNull();
    expect(result.status).toBe('idle');
  });
  it('uses the existing idle and offline boundaries', () => {
    expect(decision(new Date(now - 60 * 60000)).status).toBe('idle');
    expect(decision(new Date(now - 24 * 3600000)).status).toBe('idle');
    expect(decision(new Date(now - 24 * 3600000 - 1)).status).toBe('offline');
  });
  it('allows the final 23:59 minute sample', () => {
    expect(decision(new Date(2026, 10, 30, 23, 59)).reason).toBeNull();
  });
  it('allows a completed day even if telemetry stops before the final minute', () => {
    const startOfToday = new Date(2026, 11, 1, 0, 1).getTime();
    expect(assessReportAvailability(row(new Date(2026, 10, 30, 23, 58)), true, day, startOfToday).reason).toBeNull();
  });
  it('waits for a current session sidebar snapshot', () => {
    expect(assessReportAvailability(row(current), false, day, now).reason).toBe('checking');
  });
  it('withholds a report if the vessel is absent from the sidebar snapshot', () => {
    expect(assessReportAvailability(undefined, true, day, now).reason).toBe('unverified');
  });
  it('allows a known vessel without interpreting metadata as telemetry', () => {
    const result = assessReportAvailability({ fvInfo: { timestamp: current, status: 'online' }, newData: {} }, true, day, now);
    expect(result.reason).toBeNull();
    expect(result.lastSeen).toBeNull();
  });
  it('retains an explicit offline label without inventing a last seen date', () => {
    const result = assessReportAvailability(row('', 'offline'), true, day, now);
    expect(result.reason).toBeNull();
    expect(result.status).toBe('offline');
    expect(result.lastSeen).toBeNull();
  });
  it('does not use invalid or future live timestamps as historical evidence', () => {
    expect(decision('bad timestamp').lastSeen).toBeNull();
    expect(decision(new Date(now + 1)).lastSeen).toBeNull();
    expect(decision(0).lastSeen).toBeNull();
  });
  it('accepts case-insensitive GPS tags and Unix seconds', () => {
    expect(reportTelemetryTimestamp({ newData: { ves_gps_lat: { TimeStamp: current.getTime() / 1000 } } }, now)?.getTime()).toBe(current.getTime());
  });
  it('accepts the original datas array shape', () => {
    expect(reportTelemetryTimestamp({ datas: [{ name: 'VES_GPS_LAT', dateTime: current }] }, now)?.getTime()).toBe(current.getTime());
  });
  it('rejects today and the current month', () => {
    expect(decision(current, reportPeriodBounds('day', '2026-12-01')).reason).toBe('invalid-period');
    expect(decision(current, reportPeriodBounds('month', '2026-12')).reason).toBe('invalid-period');
  });
  it('waits until midnight even if the last minute of today has started', () => {
    const late = new Date(2026, 10, 30, 23, 59, 30).getTime();
    expect(assessReportAvailability(row(new Date(late)), true, day, late).reason).toBe('invalid-period');
  });
  it('rejects invalid calendar dates instead of rolling over silently', () => {
    expect(reportPeriodBounds('day', '2026-02-30')).toBeNull();
    expect(reportPeriodBounds('month', '2026-13')).toBeNull();
  });
  it('resolves a leap-year month and the end of an ordinary month correctly', () => {
    expect(reportPeriodBounds('month', '2024-02')?.end.getDate()).toBe(29);
    expect(reportPeriodBounds('month', '2026-11')?.end.getDate()).toBe(30);
  });
  it('allows a report again when new telemetry reaches the selected period', () => {
    expect(decision(old).reason).toBeNull();
    expect(decision(current).reason).toBeNull();
  });
});
