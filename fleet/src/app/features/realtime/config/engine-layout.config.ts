/**
 * FLEET VISUAL / REALTIME / ENGINE LAYOUT
 *
 * EDIT HERE: available Row/Col slots, allowed card types, placement suggestions.
 * Also keeps physical engine identity independent of its screen location.
 * Contains backwards-compatible, in-memory 2x3 -> 3x2 normalization and
 * safe Add Vessel layout copying (no source-vessel telemetry is copied).
 *
 * Layout: two columns, configurable rows (1–10). Legacy layouts remain compatible.
 * Changing a row or column must NEVER change the API sensor it reads.
 */
import type { CardDetail } from '../models/card-info.model';
import type { EngineProfileCategory, VesselEngineAssignment } from '../../../shared/models/settings.model';
import { validateVisibleSections } from './engine-display.config';

// 1. Physical identity and backwards compatibility (identity helpers)
const LEGACY_DG_RPM_PREFIX: Record<number, string> = {
  1: 'PME', 2: 'SME', 3: 'PAE', 4: 'SAE',
};
const SHAFT_PREFIX: Record<string, string> = { PME: 'PPS', CME: 'CPS', SME: 'SPS' };


export function physicalGeneratorNumber(title: string): number | null {
  const found = /(?:\bDG\s*[-#]?\s*|\bGEN(?:ERATOR)?\s*[-#]?\s*)(\d{1,2})\b/i.exec(String(title || ''));
  if (!found) return null;
  const number = Number(found[1]);
  return Number.isInteger(number) && number >= 1 && number <= 99 ? number : null;
}

/**
 * Canonical in-application key used by the existing Angular card components.
 * The API source prefix may differ; the resolver maps it to this key.
 * Physical NAME wins over legacy position. Return '' when ambiguous rather
 * than silently showing another engine's live readings.
 */
export function canonicalEnginePrefix(type: string, title: string): string {
  const renderer = String(type || '').trim().toUpperCase();
  const name = String(title || '').trim().toUpperCase();
  const dgNumber = physicalGeneratorNumber(name);
  if (renderer === 'DG_NO_RPM' || renderer === 'DG_NO_RPM_VTOTAL') {
    return dgNumber === null ? '' : `DG${dgNumber}`;
  }
  if (renderer === 'DG_RPM' && dgNumber !== null) {
    // Legacy SC WINTER / SC BONGKOT sensor prefixes. Not screen positions.
    return LEGACY_DG_RPM_PREFIX[dgNumber] || '';
  }
  if (renderer === 'MOTOR') {
    if (/\bPORT\b/.test(name)) return 'PPS';
    if (/\bSTARBOARD\b|\bSTBD\b/.test(name)) return 'SPS';
    return '';
  }
  if (renderer === 'AE1' && /\bTHRUSTER\b/.test(name)) return 'CAE'; // MV GEMIA legacy center auxiliary
  if (renderer === 'ME1' || renderer === 'AE1' || renderer === 'DG_RPM') {
    const side = /\bPORT\b/.test(name) ? 'P'
      : /\bCENTER\b|\bCENTRE\b/.test(name) ? 'C'
      : /\bSTARBOARD\b|\bSTBD\b/.test(name) ? 'S' : '';
    if (!side) return '';
    return `${side}${/\bMAIN\b/.test(name) ? 'ME' : 'AE'}`;
  }
  return '';
}

export function canonicalShaftPrefix(canonicalPrefix: string): string {
  return SHAFT_PREFIX[String(canonicalPrefix || '').toUpperCase()] || '';
}

/** A generator's canonical key remains DG1/DG2/... after a visual move. */
export function generatorCardTagPrefix(
  card: Pick<CardDetail, 'row' | 'col' | 'title' | 'telemetryKeyPrefix'>,
): string {
  const explicit = String(card.telemetryKeyPrefix || '').trim().toUpperCase();
  if (/^DG[1-9]\d?$/.test(explicit)) return explicit;
  const number = physicalGeneratorNumber(card.title);
  return number === null ? '' : `DG${number}`;
}

/** Whether displayed cards fit the configurable two-column grid. */
export function suggestedEngineGridColumns(
  cards: readonly Pick<CardDetail, 'row' | 'col' | 'type'>[],
): 0 | 2 {
  if (cards.length < 2 || cards.length > REALTIME_MAX_ROWS * REALTIME_MAX_COLUMNS) return 0;
  const slots = new Set(cards.map((card) => `${card.row}:${card.col}`));
  if (slots.size !== cards.length) return 0;
  return cards.every((card) => !!engineSlot(card.row, card.col)) ? 2 : 0;
}

function isOldGridSlot(row: number, col: number): boolean {
  return Number.isInteger(row) && row >= 1 && row <= 2 &&
    Number.isInteger(col) && col >= 1 && col <= 3;
}

/**
 * Old 2x3 Realtime placements are reflowed row-major to 1:1,1:2,2:1,2:2,3:1,3:2.
 * Explicit physical identity is attached BEFORE changing coordinates.
 * A 2x2 arrangement or a modern 3x2 layout is left alone.
 */
export function normalizeLegacyEngineCards(cards: readonly CardDetail[]): CardDetail[] {
  const visible = cards.filter((card) => !!card.type && !!card.title);
  const hasOldThirdColumn = visible.some((card) => card.col === 3);
  const oldLayout = hasOldThirdColumn && visible.length <= 6 &&
    visible.every((card) => isOldGridSlot(card.row, card.col)) &&
    new Set(visible.map((card) => `${card.row}:${card.col}`)).size === visible.length;

  const arranged = [...visible].sort((a, b) => a.row - b.row || a.col - b.col);
  return arranged.map((card, index) => {
    const canonical = String(card.telemetryKeyPrefix || '').trim().toUpperCase() ||
      canonicalEnginePrefix(card.type, card.title);
    const shaft = String(card.shaftTelemetryPrefix || '').trim().toUpperCase() ||
      canonicalShaftPrefix(canonical);
    return {
      ...card,
      ...(canonical ? { telemetryKeyPrefix: canonical } : {}),
      ...(shaft ? { shaftTelemetryPrefix: shaft } : {}),
      ...(oldLayout ? { row: Math.floor(index / 2) + 1, col: (index % 2) + 1 } : {}),
    };
  });
}

/**
 * Normalize persisted Settings assignments only when an OLD third column exists.
 * Never mutate API/storage objects or any manually configured modern layout.
 * Preserve IDs, profile links, per-vessel physical tag overrides, and source fields.
 */
export function normalizeLegacyEngineAssignments(
  assignments: readonly VesselEngineAssignment[],
): VesselEngineAssignment[] {
  const result = assignments.map((item) => ({ ...item }));
  const active = result.filter((item) => item.source === 'realtime' || !!item.realtimeKey);
  if (!active.length) return result;
  const validOld = active.length <= 6 &&
    active.some((item) => Number(item.realtimeCol) === 3) &&
    active.every((item) => isOldGridSlot(Number(item.realtimeRow), Number(item.realtimeCol))) &&
    new Set(active.map((item) => `${item.realtimeRow}:${item.realtimeCol}`)).size === active.length;
  if (!validOld) return result;
  active.sort((a, b) => Number(a.realtimeRow) - Number(b.realtimeRow) ||
    Number(a.realtimeCol) - Number(b.realtimeCol));
  active.forEach((item, index) => {
    const row = Math.floor(index / 2) + 1;
    const col = index % 2 + 1;
    item.realtimeRow = row;
    item.realtimeCol = col;
    item.realtimeKey = `profile-${row}-${col}`;
  });
  return result;
}

/** Kept as an alias for older imports; modern migration supports all engine types. */
export function normalizeLegacyFourGeneratorGrid(
  assignments: readonly VesselEngineAssignment[],
): VesselEngineAssignment[] {
  return normalizeLegacyEngineAssignments(assignments);
}

// 2. Screen positions and assignment validation (slot/assignment rules)
export const REALTIME_MAX_ROWS = 10;
export const REALTIME_MAX_COLUMNS = 2;

export const REALTIME_SLOTS = Array.from(
  { length: REALTIME_MAX_ROWS * REALTIME_MAX_COLUMNS }, (_, index) => {
    const row = Math.floor(index / REALTIME_MAX_COLUMNS) + 1;
    const col = index % REALTIME_MAX_COLUMNS + 1;
    return { row, col, label: `Row ${row} · Col ${col} — ${col === 1 ? 'Left' : 'Right'}` };
  },
);

export function engineSlot(row: number | undefined, col: number | undefined) {
  if (typeof row !== 'number' || typeof col !== 'number' ||
      !Number.isInteger(row) || !Number.isInteger(col) ||
      row < 1 || row > REALTIME_MAX_ROWS || col < 1 || col > REALTIME_MAX_COLUMNS) return undefined;
  return REALTIME_SLOTS[(row - 1) * REALTIME_MAX_COLUMNS + col - 1];
}

/** All existing card renderers can occupy any dashboard slot. */
export function canRenderInSlot(type: string, row: number, col: number): boolean {
  if (!engineSlot(row, col)) return false;
  return ['ME1', 'AE1', 'DG_RPM', 'DG_NO_RPM', 'DG_NO_RPM_VTOTAL', 'MOTOR']
    .includes(String(type || '').trim().toUpperCase());
}

/** Offer the next available location. Admins can explicitly adjust it in Settings. */
export function preferredEngineSlot(
  category: EngineProfileCategory, engineType: string,
  existing: readonly VesselEngineAssignment[], position = '',
): { row: number; col: number; type: string } | null {
  const motor = /motor/i.test(`${engineType} ${position}`);
  if (category === 'other' && !motor) return null;
  const type = motor ? 'MOTOR' : category === 'main' ? 'ME1'
    : category === 'generator' || /diesel generator/i.test(`${engineType} ${position}`) ? 'DG_NO_RPM' : 'AE1';
  const used = new Set(existing.filter((a) => a.realtimeRow && a.realtimeCol)
    .map((a) => `${a.realtimeRow}:${a.realtimeCol}`));
  const available = REALTIME_SLOTS.filter((slot) => !used.has(`${slot.row}:${slot.col}`));
  if (!available.length) return null;
  // These are suggestions, never automatic telemetry identities.
  const name = position.toUpperCase();
  const favored = motor && /\bPORT\b/.test(name) ? '1:2'
    : motor && /\bSTARBOARD\b/.test(name) ? '3:1' : '';
  const selected = available.find((slot) => `${slot.row}:${slot.col}` === favored) || available[0];
  return { row: selected.row, col: selected.col, type };
}

/** Reject ambiguous sensor IDs instead of showing another physical engine's values. */
export function validateEngineAssignments(assignments: readonly VesselEngineAssignment[]): string | null {
  const usedSlots = new Set<string>();
  const generators = new Set<string>();
  const identities = new Set<string>();
  for (const assignment of assignments.filter((a) => a.source === 'realtime' || !!a.realtimeKey)) {
    const label = assignment.position || assignment.displayName || 'Unnamed engine';
    if (!assignment.profileId) return `Select a shared Engine Profile for ${label}.`;
    const { realtimeRow: row, realtimeCol: col, realtimeType: renderer } = assignment;
    if (!engineSlot(row, col) || !canRenderInSlot(renderer || '', Number(row), Number(col))) {
      return `Unsupported card type / dashboard position for ${label}. Use Row 1–${REALTIME_MAX_ROWS}, Col 1–${REALTIME_MAX_COLUMNS}.`;
    }
    const invalidSections = validateVisibleSections(renderer || '', assignment.hiddenRealtimeSections || [], assignment.hiddenRealtimeParameters || []);
    if (invalidSections) return `${label}: ${invalidSections}`;
    const type = String(renderer || '').toUpperCase();
    if (type.startsWith('DG_')) {
      const number = physicalGeneratorNumber(label);
      if (number === null) return `${label}: include the physical generator number (e.g. DIESEL GENERATOR 3).`;
      if (generators.has(`DG${number}`)) return `Physical generator DG${number} is assigned more than once.`;
      generators.add(`DG${number}`);
    }
    const identity = canonicalEnginePrefix(type, label);
    if (!identity) return `${label}: cannot identify the physical engine. Use Port / Center / Starboard or DIESEL GENERATOR N.`;
    if (identities.has(identity)) return `${label}: physical telemetry identity ${identity} is used twice.`;
    identities.add(identity);
    const key = `${row}:${col}`;
    if (usedSlots.has(key)) return `Realtime position row ${row}, column ${col} is assigned twice.`;
    usedSlots.add(key);
    if (assignment.telemetryPrefix && !/^[a-zA-Z0-9_-]{1,48}$/.test(assignment.telemetryPrefix)) {
      return `Invalid telemetry prefix for ${label}. Use letters, numbers, _ or -.`;
    }
  }
  return null;
}

// 3. Safe vessel layout reuse (layout copy rules)
export interface ReusableVesselEngineLayout {
  assignments: VesselEngineAssignment[];
  realtimeCount: number;
  manualCount: number;
  error?: string;
}

/**
 * Clone only configuration that is safe to reuse for another physical vessel.
 * Reset per-vessel telemetry prefix, tag overrides, and IDs so a newly added vessel
 * cannot accidentally display the source vessel's readings.
 * Validate the full source layout before returning it (never copy half a layout).
 */
export function cloneReusableVesselEngineLayout(
  source: readonly VesselEngineAssignment[],
  idSeed: string,
): ReusableVesselEngineLayout {
  const slots = new Set<string>();
  const positions = new Set<string>();
  const assignments: VesselEngineAssignment[] = [];
  let realtimeCount = 0;
  let manualCount = 0;

  // Migrate legacy 2x3 layouts in memory before copying to a new 3x2 vessel.
  const normalizedSource = normalizeLegacyEngineAssignments(source);
  for (const [index, entry] of normalizedSource.entries()) {
    const position = String(entry.position || entry.displayName || '').trim();
    if (!position) {
      return { assignments: [], realtimeCount: 0, manualCount: 0, error: 'Source vessel contains an engine without a name / position.' };
    }
    const normalizedName = position.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (positions.has(normalizedName)) {
      return { assignments: [], realtimeCount: 0, manualCount: 0, error: `Source vessel has a duplicate engine name: ${position}.` };
    }
    positions.add(normalizedName);

    const isRealtime = entry.source === 'realtime' || !!entry.realtimeKey;
    const row = Number(entry.realtimeRow);
    const col = Number(entry.realtimeCol);
    if (isRealtime) {
      if (!canRenderInSlot(entry.realtimeType || '', row, col)) {
        return { assignments: [], realtimeCount: 0, manualCount: 0, error: `Invalid Realtime position or renderer for ${position}. Correct the source vessel first.` };
      }
      const slot = `${row}:${col}`;
      if (slots.has(slot)) {
        return { assignments: [], realtimeCount: 0, manualCount: 0, error: `Source vessel has duplicate Realtime slot ${slot}.` };
      }
      slots.add(slot);
      realtimeCount += 1;
    } else {
      manualCount += 1;
    }

    assignments.push({
      id: `new-vessel-engine-${idSeed}-${index + 1}`,
      profileId: entry.profileId || '',
      position,
      displayName: entry.displayName || position,
      quantity: isRealtime ? 1 : Math.max(1, Number(entry.quantity) || 1),
      source: isRealtime ? 'realtime' : 'manual',
      ...(isRealtime ? {
        realtimeRow: row,
        realtimeCol: col,
        realtimeType: entry.realtimeType,
        realtimeKey: `profile-${row}-${col}`,
        hiddenRealtimeSections: [...(entry.hiddenRealtimeSections || [])],
        hiddenRealtimeParameters: [...(entry.hiddenRealtimeParameters || [])],
      } : {}),
      // Deliberately DO NOT copy source physical tags or per-vessel API overrides.
      telemetryPrefix: '',
      telemetryOverrides: {},
    });
  }
  return { assignments, realtimeCount, manualCount };
}
