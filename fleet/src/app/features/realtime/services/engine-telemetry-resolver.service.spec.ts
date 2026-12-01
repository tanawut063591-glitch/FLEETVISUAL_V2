import { preferredEngineSlot, validateEngineAssignments } from '../config/engine-layout.config';
import { EngineProfileRecord, VesselEngineAssignment, VesselSettingsRecord } from '../../../shared/models/settings.model';
import { RealtimeEngineResolverService } from './engine-telemetry-resolver.service';

describe('RealtimeEngineResolverService — 3 rows by 2 columns', () => {
  const resolver = new RealtimeEngineResolverService();
  const profile = {
    id: 'model-a', name: 'Model A', category: 'main', engineType: 'Main Engine',
    telemetryMapping: { rpmTag: '{prefix}_RPM', fuelRateLitresPerHourTag: '' },
  } as EngineProfileRecord;
  const assignment = (overrides: Partial<VesselEngineAssignment> = {}): VesselEngineAssignment => ({
    id: 'engine-1', profileId: 'model-a', displayName: 'PORT MAIN ENGINE',
    position: 'PORT MAIN ENGINE', quantity: 1, source: 'realtime',
    realtimeKey: 'profile-1-1', realtimeRow: 1, realtimeCol: 1,
    realtimeType: 'ME1', telemetryPrefix: 'MAIN1', ...overrides,
  });
  const vessel = (assignments: VesselEngineAssignment[], mode: 'manual' | 'realtime' = 'realtime') => ({
    id: 'new-vessel', name: 'NEW VESSEL', prefix: 'Z99-',
    engineSyncMode: mode, engineAssignments: assignments,
  } as VesselSettingsRecord);
  const tag = (value: number) => ({ tagName: 'Z99-DEMO', value, timestamp: '2026-11-23T00:00:00Z' });

  it('leaves manual vessels untouched', () => {
    expect(resolver.resolve(vessel([assignment()], 'manual'), [profile], {})).toBeNull();
  });

  it('reuses a shared profile with a physical API prefix not tied to row/col', () => {
    const raw = { MAIN1_RPM: tag(800), MAIN1_FIN_RATE: tag(100), MAIN1_CONS_RATE: tag(0) };
    const resolved = resolver.resolve(vessel([assignment({ realtimeRow: 3, realtimeCol: 2 })]), [profile], raw)!;
    expect(resolved.cards[0].row).toBe(3);
    expect(resolved.cards[0].telemetryKeyPrefix).toBe('PME');
    expect(resolved.telemetry['PME_SPD'].value).toBe(800);
    expect(resolved.telemetry['PME_FIN_RATE'].value).toBe(100);
    expect(resolved.telemetry['PME_CONS_RATE'].value).toBe(0);
    expect((raw as any)['PME_SPD']).toBeUndefined();
  });

  it('resolves shaft RPM from physical main engine instead of screen position', () => {
    const centerProfile = { ...profile, telemetryMapping: { ...profile.telemetryMapping, shaftRpmTag: '{shaft}_SPD' } };
    const center = assignment({ position: 'CENTER MAIN ENGINE', displayName: 'CENTER MAIN ENGINE', realtimeRow: 3, realtimeCol: 1 });
    const output = resolver.resolve(vessel([center]), [centerProfile], {
      MAIN1_RPM: tag(720), CPS_SPD: tag(288), PPS_SPD: tag(999),
    })!;
    expect(output.cards[0].telemetryKeyPrefix).toBe('CME');
    expect(output.cards[0].shaftTelemetryPrefix).toBe('CPS');
    expect(output.telemetry['CPS_SPD'].value).toBe(288);
    expect(output.telemetry['PPS_SPD'].value).toBe(999);
  });

  it('does not manufacture zero for an absent explicitly mapped sensor', () => {
    const resolved = resolver.resolve(vessel([assignment({ telemetryOverrides: { fuelSupplyFlowTag: 'MAIN1_MISSING' } })]),
      [profile], { PME_FIN_RATE: tag(999) })!;
    expect(resolved.telemetry['PME_FIN_RATE']).toBeUndefined();
    expect(resolved.warnings.join(' ')).toContain('MAIN1_MISSING');
  });

  it('keeps a mixed six-engine vessel in the correct sequence with independent telemetry identities', () => {
    const mixedProfile = { ...profile, category: 'generator', telemetryMapping: {} } as EngineProfileRecord;
    const positions: [string, string][] = [
      ['DIESEL GENERATOR 1', 'DG_RPM'], ['PORT MOTOR', 'MOTOR'],
      ['DIESEL GENERATOR 2', 'DG_RPM'], ['DIESEL GENERATOR 3', 'DG_RPM'],
      ['STARBOARD MOTOR', 'MOTOR'], ['DIESEL GENERATOR 4', 'DG_RPM'],
    ];
    const entries = positions.map(([name, type], i) => assignment({
      id: `physical-${i}`, position: name, displayName: name, realtimeType: type,
      realtimeRow: Math.floor(i / 2) + 1, realtimeCol: (i % 2) + 1,
      telemetryPrefix: '',
    }));
    const result = resolver.resolve(vessel(entries), [mixedProfile], {
      PME_SPD: tag(100), PPS_SPD: tag(200), SME_SPD: tag(300),
      PAE_SPD: tag(400), SPS_SPD: tag(500), SAE_SPD: tag(600),
    })!;
    expect(result.warnings).toEqual([]);
    expect(result.cards.map((c) => c.telemetryKeyPrefix)).toEqual(['PME', 'PPS', 'SME', 'PAE', 'SPS', 'SAE']);
    expect(result.cards.map((c) => `${c.row}:${c.col}`)).toEqual(['1:1', '1:2', '2:1', '2:2', '3:1', '3:2']);
  });

  it('keeps DG3 / DG4 mapping separate when moved to new rows', () => {
    const generatorProfile = { ...profile, category: 'generator', telemetryMapping: {} } as EngineProfileRecord;
    const third = assignment({ id: 'dg3', position: 'DIESEL GENERATOR 3', displayName: 'DIESEL GENERATOR 3',
      realtimeRow: 3, realtimeCol: 1, realtimeType: 'DG_NO_RPM', telemetryPrefix: 'GEN_C' });
    const fourth = assignment({ id: 'dg4', position: 'DIESEL GENERATOR 4', displayName: 'DIESEL GENERATOR 4',
      realtimeRow: 3, realtimeCol: 2, realtimeType: 'DG_NO_RPM_VTOTAL', telemetryPrefix: 'GEN_D' });
    const result = resolver.resolve(vessel([third, fourth]), [generatorProfile], {
      GEN_C_FIN_RATE: tag(123), GEN_D_FIN_RATE: tag(456),
    })!;
    expect(result.cards.map((c) => c.telemetryKeyPrefix)).toEqual(['DG3', 'DG4']);
    expect(result.telemetry['DG3_FIN_RATE'].value).toBe(123);
    expect(result.telemetry['DG4_FIN_RATE'].value).toBe(456);
  });

  it('resolves eight generators in four rows and preserves their physical source tags', () => {
    const generatorProfile = { ...profile, category: 'generator', telemetryMapping: {} } as EngineProfileRecord;
    const entries = Array.from({ length: 8 }, (_, i) => assignment({
      id: `dg-${i}`, position: `GENERATOR ${i + 1}`, displayName: `GENERATOR ${i + 1}`,
      realtimeRow: Math.floor(i / 2) + 1, realtimeCol: i % 2 + 1,
      realtimeType: 'DG_NO_RPM', realtimeKey: `profile-${Math.floor(i / 2) + 1}-${i % 2 + 1}`,
      telemetryPrefix: `PHYSICAL${i + 1}`,
    }));
    const data = Object.fromEntries(entries.map((_, i) => [`PHYSICAL${i + 1}_FIN_RATE`, tag(i + 100)]));
    const result = resolver.resolve(vessel(entries), [generatorProfile], data)!;
    expect(result.cards.length).toBe(8);
    expect(result.cards[7].row).toBe(4);
    expect(result.cards[7].col).toBe(2);
    expect(result.cards[7].telemetryKeyPrefix).toBe('DG8');
    expect(result.telemetry['DG8_FIN_RATE'].value).toBe(107);
    const moved = resolver.resolve(vessel([...entries.slice(0, 7), { ...entries[7], realtimeRow: 5 }]), [generatorProfile], data)!;
    expect(moved.cards[7].row).toBe(5);
    expect(moved.telemetry['DG8_FIN_RATE'].value).toBe(107);
  });

  it('rejects duplicate positions and supports a third row', () => {
    expect(validateEngineAssignments([assignment(), assignment({ id: 'engine-2' })])).not.toBeNull();
    expect(validateEngineAssignments([assignment({ realtimeRow: 3, realtimeCol: 2 })])).toBeNull();
    expect(validateEngineAssignments([assignment({ realtimeRow: 1, realtimeCol: 3 })])).not.toBeNull();
  });

  it('suggests a free 3x2 slot, preserving physical motor names', () => {
    expect(preferredEngineSlot('main', 'Main Engine', [], 'PORT MAIN ENGINE'))
      .toEqual({ row: 1, col: 1, type: 'ME1' });
    expect(preferredEngineSlot('other', 'Electric Motor', [], 'PORT MOTOR'))
      .toEqual({ row: 1, col: 2, type: 'MOTOR' });
  });
});
