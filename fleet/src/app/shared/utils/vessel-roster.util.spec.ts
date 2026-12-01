import { mergeVesselRoster, normalizeRosterMetadata, VesselRosterMetadata } from './vessel-roster.util';

const metadata = (overrides: Partial<VesselRosterMetadata> = {}): VesselRosterMetadata => ({
  id: '19', prefix: 'NEW_19', name: 'NEW VESSEL', description: 'AHTS', image: '', source: 'local', ...overrides,
});
const live = { id: '1', prefix: 'LIVE_1', name: 'LIVE VESSEL', lat: 9, long: 101,
  timestamp: '2026-11-30T10:00:00Z', status: 'online', speed: 4 };

describe('Vessel roster synchronization', () => {
  it('adds a registered vessel without inventing telemetry', () => {
    const rows = mergeVesselRoster([live], [metadata()], () => true);
    const added = rows.find(row => row.id === '19');
    expect(rows.length).toBe(2);
    expect(added.metadataOnly).toBeTrue();
    expect(added.status).toBe('nodata');
    expect(added.timestamp).toBe('');
    expect(added.lat).toBeUndefined();
    expect(added.long).toBeUndefined();
    expect(added.speed).toBeUndefined();
  });
  it('keeps current telemetry and uses metadata for display fields', () => {
    const rows = mergeVesselRoster([live], [metadata({ id: '1', prefix: 'LIVE_1', name: 'UPDATED', image: 'new.jpg' })], () => true);
    expect(rows.length).toBe(1);
    expect(rows[0].name).toBe('UPDATED');
    expect(rows[0].img).toBe('new.jpg');
    expect(rows[0].lat).toBe(9);
    expect(rows[0].timestamp).toBe(live.timestamp);
    expect(live.name).toBe('LIVE VESSEL');
  });
  it('deduplicates the same prefix even when server id changes', () => {
    const rows = mergeVesselRoster([live], [metadata({ prefix: 'live_1' })], () => true);
    expect(rows.length).toBe(1);
    expect(rows[0].id).toBe('1');
  });
  it('does not merge mismatched prefix on matching id', () => {
    const rows = mergeVesselRoster([live], [metadata({ id: '1' })], () => true);
    expect(rows).toEqual([live]);
  });
  it('does not merge conflicting id and prefix from two vessels', () => {
    const another = { ...live, id: '2', prefix: 'LIVE_2', name: 'SECOND' };
    const rows = mergeVesselRoster([live, another], [metadata({ id: '1', prefix: 'LIVE_2' })], () => true);
    expect(rows.length).toBe(2);
    expect(rows.find(row => row.id === '1')).toEqual(live);
    expect(rows.find(row => row.id === '2')).toEqual(another);
  });
  it('does not treat shared names as identities', () => {
    const rows = mergeVesselRoster([live], [metadata({ name: live.name })], () => true);
    expect(rows.length).toBe(2);
  });
  it('does not append vessels denied by the access predicate', () => {
    expect(mergeVesselRoster([live], [metadata()], () => false)).toEqual([live]);
  });
  it('removing metadata removes a registered-only vessel, not a live vessel', () => {
    expect(mergeVesselRoster([live], [], () => true)).toEqual([live]);
  });
  it('uses the real telemetry row when it subsequently appears', () => {
    const current = { ...live, id: '19', prefix: 'NEW_19', name: 'NEW VESSEL' };
    const rows = mergeVesselRoster([current], [metadata()], () => true);
    expect(rows.length).toBe(1);
    expect(rows[0].metadataOnly).toBeUndefined();
    expect(rows[0].speed).toBe(4);
  });
  it('rejects metadata without complete identity', () => {
    expect(normalizeRosterMetadata({ Id: '19', Name: 'NEW VESSEL' })).toBeNull();
  });
  it('normalizes database aliases and ignores metadata timestamps and coordinates', () => {
    const row = normalizeRosterMetadata({ Id: '19', Prefix: 'NEW_19', Name: 'NEW VESSEL', timestamp: 'fake', latitude: 9 });
    expect(row?.id).toBe('19');
    expect(row?.prefix).toBe('NEW_19');
    expect(row?.name).toBe('NEW VESSEL');
    expect(Object.keys(row || {}).includes('timestamp')).toBeFalse();
    expect(Object.keys(row || {}).includes('latitude')).toBeFalse();
  });
});
