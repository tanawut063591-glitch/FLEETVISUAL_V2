/** No billing account or API key. Use public tiles only within the OSM tile policy.
 * For production at scale, replace url/attribution with an approved company tile server.
 * Do not prefetch, bulk download or force cache bypass. */
export const MAP_PROVIDER = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  exportAttribution: '© OpenStreetMap contributors · openstreetmap.org/copyright',
  maxZoom: 19,
} as const;

export const DARK_TILE_FILTER = 'invert(1) hue-rotate(180deg) saturate(.65) brightness(.82)';
