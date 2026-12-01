/**
 * Unified tests for Engine Layout / Display / Telemetry Configuration.
 * Includes all prior regression cases for 2x2, 3x2, identity, copying,
 * section visibility, and vessel-specific exceptions.
 */
import { CardConfiguration } from '../card-config';
import type { VesselEngineAssignment } from '../../../shared/models/settings.model';
import {
  canonicalEnginePrefix, canonicalShaftPrefix, generatorCardTagPrefix,
  normalizeLegacyEngineAssignments, normalizeLegacyEngineCards,
  suggestedEngineGridColumns, canRenderInSlot, validateEngineAssignments,
  cloneReusableVesselEngineLayout, REALTIME_SLOTS, preferredEngineSlot, engineSlot, REALTIME_MAX_ROWS,
} from './engine-layout.config';
import {
  ENGINE_HORIZONTAL_TEMPLATES, availableSectionIds, getHorizontalTemplate,
  validateVisibleSections, validVisibleSections,
} from './engine-display.config';
import { ENGINE_MAPPING_FIELDS, getHiddenDisplayOptions, motorRpmValue, selectMotorSpeed } from './engine-telemetry.config';

describe('Fleet Visual 3x2 engine grid, physical telemetry kept independent', () => {
  const legacy = new CardConfiguration().getConfig();

  it('keeps the four BAHTERA INTAN generators in a 2x2 grid', () => {
    const cards = normalizeLegacyEngineCards(legacy.find((item) => item.prefix === 'BB_INTAN')!.details);
    expect(cards.map((c) => [c.row, c.col])).toEqual([[1, 1], [1, 2], [2, 1], [2, 2]]);
    expect(cards.map((c) => generatorCardTagPrefix(c))).toEqual(['DG1', 'DG2', 'DG3', 'DG4']);
    expect(cards[3].type).toBe('DG_NO_RPM_VTOTAL');
    expect(suggestedEngineGridColumns(cards)).toBe(2);
  });

  it('shows SC WINTER and SC BONGKOT as THREE rows of TWO cards', () => {
    for (const prefix of ['A06-', 'A09-']) {
      const cards = normalizeLegacyEngineCards(legacy.find((item) => item.prefix === prefix)!.details);
      expect(cards.map((c) => `${c.row}:${c.col}`)).toEqual(['1:1', '1:2', '2:1', '2:2', '3:1', '3:2']);
      expect(cards.map((c) => c.title)).toEqual([
        'DIESEL GENERATOR 1', 'PORT MOTOR', 'DIESEL GENERATOR 2',
        'DIESEL GENERATOR 3', 'STARBOARD MOTOR', 'DIESEL GENERATOR 4',
      ]);
      expect(cards.map((c) => c.telemetryKeyPrefix)).toEqual(['PME', 'PPS', 'SME', 'PAE', 'SPS', 'SAE']);
      expect(suggestedEngineGridColumns(cards)).toBe(2);
    }
  });

  it('displays five MAIN/AUX engine cards in a 3x2 grid with correct real sensor keys', () => {
    const cards = normalizeLegacyEngineCards(legacy.find((item) => item.prefix === 'A02-')!.details);
    expect(cards.map((c) => `${c.row}:${c.col}`)).toEqual(['1:1', '1:2', '2:1', '2:2', '3:1']);
    expect(cards.map((c) => c.telemetryKeyPrefix)).toEqual(['PME', 'CME', 'SME', 'PAE', 'SAE']);
    expect(cards[2].shaftTelemetryPrefix).toBe('SPS');
    expect(canonicalShaftPrefix('PME')).toBe('PPS');
  });

  it('migrates old 2x3 Settings slots without overwriting source tags, IDs or input objects', () => {
    const old: VesselEngineAssignment[] = [
      [1, 1, 'DIESEL GENERATOR 1'], [1, 2, 'PORT MOTOR'], [1, 3, 'DIESEL GENERATOR 2'],
      [2, 1, 'DIESEL GENERATOR 3'], [2, 2, 'STARBOARD MOTOR'], [2, 3, 'DIESEL GENERATOR 4'],
    ].map(([row, col, title], index) => ({
      id: `engine-${index}`, profileId: 'p', displayName: String(title), position: String(title),
      source: 'realtime' as const, quantity: 1, realtimeType: String(title).includes('MOTOR') ? 'MOTOR' : 'DG_RPM',
      realtimeRow: Number(row), realtimeCol: Number(col), realtimeKey: `old-${row}-${col}`,
      telemetryPrefix: `PHYSICAL${index}`,
    }));
    const migrated = normalizeLegacyEngineAssignments(old);
    expect(migrated.map((c) => [c.realtimeRow, c.realtimeCol])).toEqual([
      [1, 1], [1, 2], [2, 1], [2, 2], [3, 1], [3, 2],
    ]);
    expect(migrated.map((c) => c.telemetryPrefix)).toEqual(old.map((c) => c.telemetryPrefix));
    expect(migrated[5].id).toBe(old[5].id);
    expect(old[2].realtimeCol).toBe(3);
    expect(normalizeLegacyEngineAssignments(migrated)).toEqual(migrated);
    expect(validateEngineAssignments(migrated)).toBeNull();
  });

  it('does not change a valid 2x2 grid or two cards sharing the same source', () => {
    const cards = [{ row: 1, col: 1, title: 'DIESEL GENERATOR 1', type: 'DG_NO_RPM' },
      { row: 1, col: 2, title: 'DIESEL GENERATOR 2', type: 'DG_NO_RPM' }];
    expect(normalizeLegacyEngineCards(cards).map((c) => c.col)).toEqual([1, 2]);
    expect(suggestedEngineGridColumns([{ row: 1, col: 1, type: 'AE1' }, { row: 1, col: 1, type: 'AE1' }])).toBe(0);
    expect(canRenderInSlot('MOTOR', 3, 1)).toBeTrue();
    expect(canRenderInSlot('DG_RPM', 3, 2)).toBeTrue();
    expect(canRenderInSlot('DG_RPM', 1, 3)).toBeFalse();
  });

  it('refuses ambiguous physical engine names rather than guessing a telemetry source from a slot', () => {
    expect(canonicalEnginePrefix('DG_NO_RPM', 'GENERATOR')).toBe('');
    expect(canonicalEnginePrefix('MOTOR', 'PORT MOTOR')).toBe('PPS');
    expect(canonicalEnginePrefix('MOTOR', 'STARBOARD MOTOR')).toBe('SPS');
    expect(canonicalEnginePrefix('DG_RPM', 'DIESEL GENERATOR 4')).toBe('SAE');
  });
});

describe('Realtime horizontal engine display templates', () => {
  it('supports every engine renderer used by existing Realtime cards', () => {
    for (const renderer of ['ME1', 'AE1', 'DG_RPM', 'DG_NO_RPM', 'DG_NO_RPM_VTOTAL', 'MOTOR']) {
      expect(getHorizontalTemplate(renderer)).toBeDefined();
    }
    expect(ENGINE_HORIZONTAL_TEMPLATES.length).toBe(6);
  });

  it('keeps Main Engine bands ordered top to bottom', () => {
    expect(availableSectionIds('ME1').slice(0, 4)).toEqual([
      'fuelPerformance', 'fuelSupply', 'engineSpeed', 'fuelReturn',
    ]);
  });

  it('hides a missing physical section without changing the renderer', () => {
    expect(validVisibleSections('DG_NO_RPM', ['fuelReturn'])).not.toContain('fuelReturn');
    expect(validVisibleSections('DG_NO_RPM', ['fuelReturn'])).toContain('generatorPerformance');
  });

  it('rejects engine cards with no supported measurements', () => {
    expect(validateVisibleSections('MOTOR', [], ['rpmTag'])).toContain('At least one');
    expect(validateVisibleSections('ME1', availableSectionIds('ME1'))).toContain('At least one');
  });
});

describe('Add Vessel reusable engine layout', () => {
  const source: VesselEngineAssignment[] = [
    {
      id: 'source-main', profileId: 'generic-main-diesel', position: 'PORT MAIN ENGINE',
      displayName: 'PORT MAIN ENGINE', quantity: 1, source: 'realtime',
      realtimeKey: 'source-1-1', realtimeRow: 1, realtimeCol: 1,
      realtimeType: 'ME1', telemetryPrefix: 'SOURCE_ME',
      telemetryOverrides: { rpmTag: 'SOURCE_MAIN_RPM' },
    },
    {
      id: 'source-generator', profileId: 'generic-generator-engine', position: 'DIESEL GENERATOR 1',
      displayName: 'DIESEL GENERATOR 1', quantity: 1, source: 'realtime',
      realtimeKey: 'source-2-1', realtimeRow: 2, realtimeCol: 1,
      realtimeType: 'DG_NO_RPM', telemetryPrefix: 'SOURCE_DG',
      telemetryOverrides: { statusTag: 'SOURCE_DG_STATUS' },
    },
  ];

  it('retains Profile links, positions and renderers while resetting source-vessel telemetry', () => {
    const copied = cloneReusableVesselEngineLayout(source, 'test');
    expect(copied.error).toBeUndefined();
    expect(copied.realtimeCount).toBe(2);
    expect(copied.assignments[1].realtimeType).toBe('DG_NO_RPM');
    expect(copied.assignments[0].profileId).toBe(source[0].profileId);
    expect(copied.assignments[0].id).not.toBe(source[0].id);
    expect(copied.assignments[0].telemetryPrefix).toBe('');
    expect(copied.assignments[0].telemetryOverrides).toEqual({});
    expect(source[0].telemetryPrefix).toBe('SOURCE_ME');
    expect(validateEngineAssignments(copied.assignments)).toBeNull();
  });

  it('rejects a source with duplicate dashboard slots without partially copying engines', () => {
    const duplicated: VesselEngineAssignment[] = [source[0], {
      ...source[1], realtimeRow: 1, realtimeCol: 1, realtimeType: 'AE1',
    }];
    const copied = cloneReusableVesselEngineLayout(duplicated, 'test');
    expect(copied.error).toContain('duplicate Realtime slot');
    expect(copied.assignments).toEqual([]);
  });

  it('does not convert manually configured machinery into Realtime without a renderer', () => {
    const copied = cloneReusableVesselEngineLayout([{
      id: 'manual', profileId: '', position: 'BOW THRUSTER',
      displayName: 'BOW THRUSTER', quantity: 1, source: 'manual',
    }], 'test');
    expect(copied.manualCount).toBe(1);
    expect(copied.realtimeCount).toBe(0);
    expect(copied.assignments[0].source).toBe('manual');
  });
});

describe('Realtime Row / Column nested section overrides', () => {
  it('converts horizontal section visibility and missing sensors to independent lists', () => {
    const options = getHiddenDisplayOptions({
      vesselPrefix: 'TEST_VESSEL', row: 1, col: 1,
      sections: {
        fuelPerformance: { enabled: true },
        fuelSupply: { enabled: true, hiddenParameters: ['fuelSupplyDensityTag'] },
        engineSpeed: { enabled: true, hiddenParameters: ['shaftRpmTag'] },
        fuelReturn: { enabled: false },
      },
    });
    expect(options.hiddenSections).toEqual(['fuelReturn']);
    expect(options.hiddenParameters).toEqual(['fuelSupplyDensityTag', 'shaftRpmTag']);
  });

  it('does not hide any readings on a vessel without overrides', () => {
    expect(getHiddenDisplayOptions()).toEqual({ hiddenSections: [], hiddenParameters: [] });
  });
});

describe('Consolidated engine-config contracts', () => {
  it('keeps the original six positions and supports additional rows', () => {
    expect(REALTIME_SLOTS.slice(0, 6).map((s) => `${s.row}:${s.col}`)).toEqual([
      '1:1', '1:2', '2:1', '2:2', '3:1', '3:2',
    ]);
    expect(REALTIME_SLOTS.length).toBe(REALTIME_MAX_ROWS * 2);
    expect(new Set(REALTIME_SLOTS.map((s) => `${s.row}:${s.col}`)).size).toBe(REALTIME_SLOTS.length);
    expect(preferredEngineSlot('other', 'Electric Motor', [], 'PORT MOTOR')?.col).toBe(2);
  });

  it('assigns engine 7 and 8 to row 4, without remapping physical tags', () => {
    const assignments: VesselEngineAssignment[] = Array.from({ length: 8 }, (_, index) => ({
      id: `dg-${index}`, profileId: 'generator-profile', position: `GENERATOR ${index + 1}`,
      displayName: `GENERATOR ${index + 1}`, quantity: 1, source: 'realtime',
      realtimeRow: Math.floor(index / 2) + 1, realtimeCol: index % 2 + 1,
      realtimeType: 'DG_NO_RPM', realtimeKey: `profile-${Math.floor(index / 2) + 1}-${index % 2 + 1}`,
      telemetryPrefix: `PHYSICAL${index + 1}`,
    }));
    expect(preferredEngineSlot('generator', 'Generator', assignments.slice(0, 6))?.row).toBe(4);
    expect(preferredEngineSlot('generator', 'Generator', assignments.slice(0, 7))?.col).toBe(2);
    expect(validateEngineAssignments(assignments)).toBeNull();
    expect(normalizeLegacyEngineAssignments(assignments)).toEqual(assignments);
    const cards = normalizeLegacyEngineCards(assignments.map((a) => ({
      row: a.realtimeRow!, col: a.realtimeCol!, type: a.realtimeType!, title: a.position,
    })));
    expect(suggestedEngineGridColumns(cards)).toBe(2);
    expect(cards[7].telemetryKeyPrefix).toBe('DG8');
    expect(cloneReusableVesselEngineLayout(assignments, 'extended').realtimeCount).toBe(8);
    expect(validateEngineAssignments([...assignments.slice(0, 7), { ...assignments[7], realtimeCol: 1 }])).not.toBeNull();
  });

  it('rejects invalid slot coordinates, while allowing row 10', () => {
    expect(REALTIME_MAX_ROWS).toBe(10);
    expect(REALTIME_SLOTS.length).toBe(20);
    expect(engineSlot(10, 2)).toBeDefined();
    for (const [row, col] of [[0, 1], [11, 1], [50, 1], [1.5, 1], [1, 3], [1, 0], [NaN, 2]]) {
      expect(engineSlot(row, col)).toBeUndefined();
      expect(canRenderInSlot('ME1', row, col)).toBeFalse();
    }
  });

  it('supports 20 physical generators and rejects a 21st dashboard slot', () => {
    const assignments: VesselEngineAssignment[] = REALTIME_SLOTS.map((slot, index) => ({
      id: `dg-${index}`, profileId: 'generator-profile', position: `GENERATOR ${index + 1}`,
      displayName: `GENERATOR ${index + 1}`, quantity: 1, source: 'realtime',
      realtimeRow: slot.row, realtimeCol: slot.col, realtimeType: 'DG_NO_RPM',
      realtimeKey: `profile-${slot.row}-${slot.col}`, telemetryPrefix: `PHYSICAL${index + 1}`,
    }));
    expect(validateEngineAssignments(assignments)).toBeNull();
    expect(preferredEngineSlot('generator', 'Generator', assignments)).toBeNull();
    expect(validateEngineAssignments([...assignments.slice(0, 19), {
      ...assignments[19], realtimeRow: 11,
    }])).not.toBeNull();
    expect(validateEngineAssignments([...assignments.slice(0, 19), {
      ...assignments[19], realtimeCol: 1,
    }])).not.toBeNull();
    const cards = normalizeLegacyEngineCards(assignments.map((a) => ({
      row: a.realtimeRow!, col: a.realtimeCol!, type: a.realtimeType!, title: a.position,
    })));
    expect(suggestedEngineGridColumns(cards)).toBe(2);
    expect(cards[19].telemetryKeyPrefix).toBe('DG20');
  });

  it('keeps telemetry field keys unique and the display templates resolvable', () => {
    expect(new Set(ENGINE_MAPPING_FIELDS.map((f) => f.key)).size).toBe(ENGINE_MAPPING_FIELDS.length);
    for (const template of ENGINE_HORIZONTAL_TEMPLATES) {
      expect(getHorizontalTemplate(template.renderer)?.id).toBe(template.id);
    }
  });
});


describe('Motor RPM telemetry integrity', () => {
  it('preserves SC WINTER measured zero instead of a corrupt calculated reading', () => {
    const raw = { value: '0', tagName: 'A09-PPS-SPD' };
    expect(selectMotorSpeed(raw, { value: '2921797832', tagName: 'A09-PPS-SPD-CALC' })).toBe(raw);
  });
  it('keeps both measured motor speeds independent of the calculated tags', () => {
    expect(selectMotorSpeed(420, 900)).toBe(420);
    expect(selectMotorSpeed(0, 900)).toBe(0);
  });
  it('uses a valid calculated fallback when raw data is missing or corrupt', () => {
    expect(selectMotorSpeed(null, 0)).toBe(0);
    expect(selectMotorSpeed(2921797832, 0)).toBe(0);
    expect(selectMotorSpeed(null, 750)).toBe(750);
  });
  it('does not turn missing or corrupt readings into a displayed zero', () => {
    for (const value of [null, undefined, '', ' ', NaN, Infinity, 2921797832, false]) {
      expect(motorRpmValue(value)).toBeNull();
    }
    expect(selectMotorSpeed(2921797832, null)).toBeNull();
    expect(motorRpmValue({ value: 0, hasValue: false })).toBeNull();
  });
  it('preserves the established calculated-first priority for other vessels', () => {
    expect(selectMotorSpeed(420, 900, false)).toBe(900);
    expect(selectMotorSpeed(420, 2921797832, false)).toBe(420);
  });
  it('preserves signed values and API field variants', () => {
    expect(motorRpmValue({ Value: '-250' })).toBe(-250);
    expect(motorRpmValue({ ivalue: '0' })).toBe(0);
    expect(motorRpmValue({ value: 2100 })).toBe(2100);
  });
});
