import { parseOfficialTrackingPosition, resolveReportMapTrack } from './report-tracking-map.util';

describe('Report monthly Vessel Tracking map', () => {
  it('parses the SC BONGKOT PDF page-18 begin/end positions', () => {
    const begin = parseOfficialTrackingPosition("9° 19' 40.2432'' N, 101° 24' 54.4482'' E");
    const end = parseOfficialTrackingPosition("9° 41' 47.7864'' N, 101° 16' 1.8018'' E");
    expect(begin?.latitude).toBeCloseTo(9.3278453333, 7);
    expect(begin?.longitude).toBeCloseTo(101.4151245, 7);
    expect(end?.latitude).toBeCloseTo(9.6966073333, 7);
    expect(end?.longitude).toBeCloseTo(101.2671671667, 7);
  });

  it('parses MV GEMIA PDF page-18 positions', () => {
    const begin = parseOfficialTrackingPosition("10° 19' 14.3634'' N, 101° 13' 6.6888'' E");
    expect(begin?.latitude).toBeCloseTo(10.3206565, 6);
    expect(begin?.longitude).toBeCloseTo(101.2185246667, 7);
  });

  it('uses PDF endpoints without inventing the vessel route', () => {
    const result = resolveReportMapTrack(
      { route: [] },
      {
        begin: { position: "9° 19' 40.2432'' N, 101° 24' 54.4482'' E" },
        end: { position: "9° 41' 47.7864'' N, 101° 16' 1.8018'' E" },
      },
    );
    expect(result.fromOfficialEndpoints).toBeTrue();
    expect(result.hasGpsRoute).toBeFalse();
    expect(result.route).toEqual([]);
    expect(result.begin).not.toBeNull();
    expect(result.end).not.toBeNull();
  });

  it('keeps recorded GPS points and ignores null-island coordinates', () => {
    const result = resolveReportMapTrack({
      route: [
        { latitude: 9.3, longitude: 101.2 },
        { latitude: 0, longitude: 0 },
        { latitude: 9.5, longitude: 101.3 },
      ],
    });
    expect(result.route.length).toBe(2);
    expect(result.hasGpsRoute).toBeTrue();
    expect(result.fromOfficialEndpoints).toBeFalse();
  });

  it('rejects malformed or out-of-range PDF positions', () => {
    expect(parseOfficialTrackingPosition('unavailable')).toBeNull();
    expect(parseOfficialTrackingPosition("95° 19' 1'' N, 101° 24' 1'' E")).toBeNull();
    expect(parseOfficialTrackingPosition("9° 65' 1'' N, 101° 24' 1'' E")).toBeNull();
  });
});
