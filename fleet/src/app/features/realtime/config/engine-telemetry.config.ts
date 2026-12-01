/**
 * FLEET VISUAL / REALTIME / ENGINE TELEMETRY CONFIG
 *
 * EDIT HERE: Advanced Tag Mapping field names shown in Settings,
 * plus optional per-vessel display exceptions (no physical tag guesses).
 * Raw API data is resolved by services/engine-telemetry-resolver.service.ts.
 * Only hide permanently unsupported sensors; missing live data is NOT hidden.
 */
import type { EngineTelemetryMapping } from '../../../shared/models/settings.model';
import type { EngineParameterKey, EngineSectionId } from './engine-display.config';

// 1. Tag field definitions for Settings / Advanced Mapping
export const ENGINE_MAPPING_FIELDS: readonly { key: keyof EngineTelemetryMapping; label: string; example: string }[] = [
  { key: 'rpmTag', label: 'Engine RPM', example: '{prefix}_SPD' },
  { key: 'fuelRateLitresPerHourTag', label: 'Fuel rate (L/h)', example: '{prefix}_CONS_RATE' },
  { key: 'dailyConsumptionLitresTag', label: 'Today consumption (L)', example: '{prefix}_CONS_TODAY' },
  { key: 'fuelSupplyFlowTag', label: 'Fuel supply flow (L/h)', example: '{prefix}_FIN_RATE' },
  { key: 'fuelSupplyTemperatureTag', label: 'Fuel supply temperature (°C)', example: '{prefix}_FIN_TEMP' },
  { key: 'fuelSupplyDensityTag', label: 'Fuel supply density (kg/m³)', example: '{prefix}_FIN_DENS' },
  { key: 'fuelReturnFlowTag', label: 'Fuel return flow (L/h)', example: '{prefix}_FOUT_RATE' },
  { key: 'fuelReturnTemperatureTag', label: 'Fuel return temperature (°C)', example: '{prefix}_FOUT_TEMP' },
  { key: 'fuelReturnDensityTag', label: 'Fuel return density (kg/m³)', example: '{prefix}_FOUT_DENS' },
  { key: 'shaftRpmTag', label: 'Shaft / gear RPM', example: '{shaft}_SPD' },
  { key: 'engineLoadPercentTag', label: 'Engine load (%)', example: '{prefix}_ENGINE_LOAD' },
  { key: 'generatorLoadTag', label: 'Generator load', example: '{prefix}_GEN_LOAD' },
  { key: 'generatorLoadKwTag', label: 'Generator load (kW)', example: '{prefix}_GEN_LOAD_KW' },
  { key: 'statusTag', label: 'Generator status', example: '{prefix}_GEN_STATUS' },
];

// 2. Normalize custom tag patterns entered in Settings
export function cleanTagExpression(value: unknown): string {
  return String(value ?? '').trim().slice(0, 160);
}

// 3. Code-only vessel display exceptions
export interface HorizontalSectionOverride {
  /** false means the whole horizontal section is unsupported (not merely offline). */
  readonly enabled?: boolean;
  /** If only some sensors are absent, hide just their readings within the section. */
  readonly hiddenParameters?: readonly EngineParameterKey[];
}

export interface VesselEngineDisplayOverride {
  readonly vesselPrefix: string;
  /** Card position: Configurable row, Column 1..2; sections are INSIDE this card. */
  readonly row: number;
  readonly col: number;
  /** Preferred nested form for code-only customization. */
  readonly sections?: Partial<Record<EngineSectionId, HorizontalSectionOverride>>;
  /** Alternative flat form for migrations; normally edit `sections` instead. */
  readonly hiddenSections?: readonly EngineSectionId[];
  readonly hiddenParameters?: readonly EngineParameterKey[];
}

/**
 * Add entries only for verified vessel-specific exceptions. Does not change legacy vessels.
 * Never paste another boat's physical API tags here.
 */
export const VESSEL_ENGINE_DISPLAY_OVERRIDES: readonly VesselEngineDisplayOverride[] = [
  // Uncomment the example above after replacing prefix with the actual new vessel.
];

export function displayOverrideFor(vesselPrefix: string, row: number, col: number): VesselEngineDisplayOverride | undefined {
  const normalized = String(vesselPrefix || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return VESSEL_ENGINE_DISPLAY_OVERRIDES.find((item) =>
    item.row === row && item.col === col &&
    item.vesselPrefix.toUpperCase().replace(/[^A-Z0-9]/g, '') === normalized,
  );
}

export function getHiddenDisplayOptions(config?: VesselEngineDisplayOverride): {
  hiddenSections: EngineSectionId[];
  hiddenParameters: EngineParameterKey[];
} {
  const hiddenSections = new Set<EngineSectionId>(config?.hiddenSections || []);
  const hiddenParameters = new Set<EngineParameterKey>(config?.hiddenParameters || []);
  for (const [id, rule] of Object.entries(config?.sections || {})) {
    if (rule?.enabled === false) hiddenSections.add(id as EngineSectionId);
    for (const parameter of rule?.hiddenParameters || []) hiddenParameters.add(parameter);
  }
  return { hiddenSections: [...hiddenSections], hiddenParameters: [...hiddenParameters] };
}


// A broad corruption guard, NOT the motor's rated speed or gauge maximum.
// Real reverse rotation remains signed. Confirm engineering limits with vessel data.
export const MOTOR_RPM_SANITY_LIMIT = 100_000;

export function motorRpmValue(input: unknown): number | null {
  let raw: unknown = input;
  if (input !== null && typeof input === 'object') {
    const record = input as Record<string, unknown>;
    if (record['hasValue'] === false) return null;
    raw = record['value'] ?? record['Value'] ?? record['ivalue'] ?? record['IValue'] ?? record['val'];
  }
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const rpm = Number(raw);
  return Number.isFinite(rpm) && Math.abs(rpm) <= MOTOR_RPM_SANITY_LIMIT ? rpm : null;
}

/** Select a valid reading, preserving the configured source priority. */
export function selectMotorSpeed<T>(raw: T, calculated: T, preferMeasured = true): T | null {
  const first = preferMeasured ? raw : calculated;
  const second = preferMeasured ? calculated : raw;
  if (motorRpmValue(first) !== null) return first;
  if (motorRpmValue(second) !== null) return second;
  return null;
}
