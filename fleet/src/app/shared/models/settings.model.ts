export const TODAY_SUMMARY_SECTIONS = [
  { id: 'navigation', label: 'Navigation performance' },
  { id: 'distance', label: 'Distance today' },
  { id: 'course', label: 'Course over ground' },
  { id: 'position', label: 'Live position' },
  { id: 'fuel', label: 'Fuel performance' },
] as const;
export type TodaySummarySection = typeof TODAY_SUMMARY_SECTIONS[number]['id'];
export type TodaySummaryConfig = Record<TodaySummarySection, boolean>;

/** Missing or malformed config retains the existing Realtime display. */
export function normalizeTodaySummaryConfig(value: unknown): TodaySummaryConfig {
  const input = value && typeof value === 'object' ? value as Partial<TodaySummaryConfig> : {};
  return { navigation: input.navigation !== false, distance: input.distance !== false,
    course: input.course !== false, position: input.position !== false, fuel: input.fuel !== false };
}

export type VesselSettingsStatus = 'online' | 'idle' | 'offline' | 'unknown';

export interface VesselSettingsRecord {
  id: string;
  name: string;
  prefix: string;
  image: string;
  description: string;
  nationality: string;
  customer: string;
  owner: string;
  agency: string;
  groups: string[];
  /** Legacy compatibility mirror. Derived from engineAssignments whenever the vessel is saved. */
  engines: string[];
  /** Primary engine configuration for this vessel. One assignment represents one machinery position. */
  engineAssignments?: VesselEngineAssignment[];
  engineSyncMode?: 'manual' | 'realtime';
  todaySummary?: TodaySummaryConfig;
  status: VesselSettingsStatus;
  lastSeenAt?: string;
  lastSeenLabel?: string;
  latitude?: number;
  longitude?: number;
  source: 'backend' | 'local';
  raw?: unknown;
}

export type UserPresenceStatus = 'online' | 'idle' | 'offline' | 'unknown';

export interface UserSessionRecord {
  id: string;
  username: string;
  displayName: string;
  role: string;
  status: UserPresenceStatus;
  loginAt?: string;
  lastActiveAt?: string;
  ipAddress?: string;
  device?: string;
  browser?: string;
  source: 'backend' | 'session';
  raw?: unknown;
}


export type SettingsPersistenceTarget = 'database' | 'browser';

export interface VesselGroupRecord {
  id: string;
  name: string;
  description: string;
  vesselIds: string[];
  createdAt: string;
  updatedAt?: string;
  source: 'backend' | 'local';
}

export const USER_ACCESS_STORAGE_KEY = 'fleet-settings-user-access-v1';
export const VESSEL_GROUP_STORAGE_KEY = 'fleet-settings-vessel-groups-v1';

export type UserAccessRole = 'administrator' | 'operator' | 'viewer' | 'custom';
export type UserAccessScope = 'all' | 'groups' | 'vessels';
export type UserAccountStatus = 'active' | 'suspended';
export type UserAccountProvisioning = 'managed' | 'linked' | 'access-only';
export type FleetModuleKey =
  | 'overview'
  | 'realtime'
  | 'data-logger'
  | 'chart'
  | 'diagram'
  | 'report'
  | 'alarm'
  | 'log'
  | 'settings';

export interface UserModulePermission {
  view: boolean;
  export: boolean;
  manage: boolean;
}

export type UserModulePermissionMap = Record<FleetModuleKey, UserModulePermission>;

export interface UserAccessRecord {
  id: string;
  username: string;
  displayName: string;
  email: string;
  role: UserAccessRole;
  status: UserAccountStatus;

  accountId?: string;
  accountProvisioning?: UserAccountProvisioning;
  accountLastSyncedAt?: string;
  accessScope: UserAccessScope;
  groupIds: string[];
  vesselIds: string[];
  additionalVesselIds: string[];
  excludedVesselIds: string[];
  modulePermissions: UserModulePermissionMap;
  createdAt: string;
  updatedAt?: string;
  source: 'backend' | 'local' | 'session';
  raw?: unknown;
}

export const ENGINE_PROFILE_STORAGE_KEY = 'fleet-settings-engine-profiles-v1';

export type EngineProfileCategory = 'main' | 'auxiliary' | 'generator' | 'other';
export type EngineFormulaPresetId =
  | 'main-diesel-standard-v1'
  | 'generator-standard-v1'
  | 'telemetry-only-v1'
  | 'custom-v1';

/** Raw tag expressions may use {prefix} for the physical engine tag prefix.
 * Example: {prefix}_FIN_RATE. Legacy fixed tag names continue to work. */
/** Raw tag expressions may use {prefix} for the physical engine tag prefix.
 * Example: {prefix}_FIN_RATE. Legacy fixed tag names continue to work. */
export interface EngineTelemetryMapping {
  powerKwTag: string;
  rpmTag: string;
  fuelRateKgPerHourTag: string;
  runningHoursTag: string;
  statusTag: string;
  /** L/h: never substitute the legacy kg/h field without a verified conversion. */
  fuelRateLitresPerHourTag?: string;
  dailyConsumptionLitresTag?: string;
  fuelSupplyFlowTag?: string;
  fuelSupplyTemperatureTag?: string;
  fuelSupplyDensityTag?: string;
  fuelReturnFlowTag?: string;
  fuelReturnTemperatureTag?: string;
  fuelReturnDensityTag?: string;
  shaftRpmTag?: string;
  engineLoadPercentTag?: string;
  generatorLoadTag?: string;
  generatorLoadKwTag?: string;
}

export interface EngineProfileRecord {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  /** User-facing engine type. Kept separate from category so custom labels are preserved. */
  engineType: string;
  category: EngineProfileCategory;
  fuelType: string;
  ratedPowerKw: number | null;
  ratedRpm: number | null;
  cylinders: number | null;
  formulaPresetId: EngineFormulaPresetId;
  telemetryMapping: EngineTelemetryMapping;
  description: string;
  createdAt: string;
  updatedAt?: string;
  source: 'seed' | 'backend' | 'local';
  raw?: unknown;
}

export interface VesselEngineAssignment {
  id: string;
  profileId: string;
  /** Compatibility/display fallback; position is the canonical vessel-specific engine label. */
  displayName: string;
  /** Canonical physical engine or machinery position on the vessel. */
  position: string;
  /** Legacy compatibility. New manual assignments are created with quantity = 1. */
  quantity: number;

  realtimeKey?: string;
  realtimeRow?: number;
  realtimeCol?: number;
  realtimeType?: string;
  /** Physical API tag prefix (e.g. PME or MAIN1); independent of vessel prefix. */
  telemetryPrefix?: string;
  /** Only differing tags need overriding; all other fields inherit shared profile/defaults. */
  telemetryOverrides?: Partial<EngineTelemetryMapping>;
  /** Hide these horizontal bands (e.g. fuelReturn) for this physical engine only. */
  hiddenRealtimeSections?: string[];
  /** Hide unsupported readings without treating missing live data as unsupported. */
  hiddenRealtimeParameters?: (keyof EngineTelemetryMapping)[];
  source?: 'realtime' | 'manual' | 'legacy';
}
