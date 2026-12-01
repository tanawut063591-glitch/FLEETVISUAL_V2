/** Metadata is not telemetry. Match only stable vessel identifiers, never display names. */
export const VESSEL_SETTINGS_STORAGE_KEY = 'fleet-settings-vessels-v1';

export interface VesselRosterMetadata {
  id: string;
  prefix: string;
  name: string;
  image: string;
  description: string;
  source?: string;
}

export function normalizeRosterMetadata(raw: any): VesselRosterMetadata | null {
  const value = raw?.fvInfo ?? raw?.fv ?? raw;
  const text = (input: unknown) => String(input ?? '').trim();
  const id = text(value?.id ?? value?.Id ?? value?._id ?? value?.vesselId);
  const prefix = text(value?.prefix ?? value?.Prefix ?? value?.fvPrefix ?? value?.code);
  const name = text(value?.name ?? value?.Name ?? value?.vesselName ?? value?.VesselName);
  if (!id || !prefix || !name) return null;
  return { id, prefix, name,
    image: text(value?.image ?? value?.Image ?? value?.imageUrl ?? value?.img),
    description: text(value?.description ?? value?.Description ?? value?.desc),
    source: text(value?.source),
  };
}

const key = (value: unknown): string => String(value ?? '').trim().toUpperCase();

/** Keep live identities and telemetry intact. Never transfer telemetry between prefixes. */
export function mergeVesselRoster(
  live: any[], metadata: VesselRosterMetadata[], allowNew: (record: VesselRosterMetadata) => boolean,
): any[] {
  const result = live.map(row => ({ ...row }));
  const ids = new Map<string, number>();
  const prefixes = new Map<string, number>();
  const index = (row: any, i: number) => {
    if (key(row.id)) ids.set(key(row.id), i);
    if (key(row.prefix)) prefixes.set(key(row.prefix), i);
  };
  result.forEach(index);
  for (const record of metadata) {
    const byId = ids.get(key(record.id));
    const byPrefix = prefixes.get(key(record.prefix));
    // Conflicting identity: do not attach another vessel's metadata or telemetry.
    if (byId !== undefined && byPrefix !== undefined && byId !== byPrefix) continue;
    const match = byId ?? byPrefix;
    if (match !== undefined) {
      const row = result[match];
      if (key(row.prefix) !== key(record.prefix)) continue;
      result[match] = { ...row, name: record.name, desc: record.description || row.desc,
        img: record.image || row.img };
      continue;
    }
    if (!allowNew(record)) continue;
    const row = { id: record.id, prefix: record.prefix, name: record.name,
      desc: record.description || record.prefix, img: record.image,
      status: 'nodata', timestamp: '', lastSeen: '', metadataOnly: true };
    index(row, result.length);
    result.push(row);
  }
  return result.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}
