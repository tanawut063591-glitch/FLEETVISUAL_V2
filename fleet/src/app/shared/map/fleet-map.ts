import * as L from 'leaflet';
import { MAP_PROVIDER, DARK_TILE_FILTER } from './map-provider.config';

export function isMapCoordinate(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
}

/** A single, independently owned Leaflet instance per view; never shares mutable layers. */
export function createFleetMap(element: HTMLElement, center: L.LatLngExpression, zoom: number,
  options: { scrollWheelZoom?: boolean; fullscreenTarget?: HTMLElement } = {}): L.Map {
  const map = L.map(element, {
    center, zoom, minZoom: 2, maxZoom: MAP_PROVIDER.maxZoom,
    zoomControl: false, scrollWheelZoom: options.scrollWheelZoom ?? true,
    attributionControl: true,
  });
  element.classList.add('fleet-leaflet-map');
  element.style.setProperty('--fleet-map-dark-filter', DARK_TILE_FILTER);
  map.attributionControl.setPrefix(false).setPosition('bottomright');
  L.control.zoom({ position: 'topright' }).addTo(map);
  const tiles = L.tileLayer(MAP_PROVIDER.url, {
    attribution: MAP_PROVIDER.attribution, maxZoom: MAP_PROVIDER.maxZoom,
    crossOrigin: 'anonymous', updateWhenIdle: true, updateWhenZooming: false,
    keepBuffer: 2,
  }).addTo(map);

  // Tile errors must not hide valid GPS markers/routes or trigger a paid fallback.
  const notice = L.DomUtil.create('div', 'fleet-map-tile-notice', element);
  notice.setAttribute('role', 'status');
  notice.textContent = 'Basemap unavailable · GPS data unaffected';
  notice.hidden = true;
  let tileFailed = false;
  tiles.on('loading', () => { tileFailed = false; });
  tiles.on('tileerror', () => { tileFailed = true; notice.hidden = false; });
  tiles.on('load', () => { notice.hidden = !tileFailed; });

  const fullscreenTarget = options.fullscreenTarget || element;
  const fullscreen = new L.Control({ position: 'topright' });
  fullscreen.onAdd = () => {
    const bar = L.DomUtil.create('div', 'leaflet-bar fleet-map-fullscreen');
    const button = L.DomUtil.create('button', '', bar);
    button.type = 'button';
    button.title = 'Toggle fullscreen';
    button.setAttribute('aria-label', 'Toggle fullscreen map');
    button.textContent = '⛶';
    L.DomEvent.disableClickPropagation(bar);
    L.DomEvent.on(button, 'click', () => {
      if (document.fullscreenElement === fullscreenTarget) {
        void document.exitFullscreen().catch(() => {});
      } else if (fullscreenTarget.requestFullscreen) {
        void fullscreenTarget.requestFullscreen().catch(() => {});
      }
    });
    return bar;
  };
  if (document.fullscreenEnabled) fullscreen.addTo(map);

  let frame: number | null = null;
  const resize = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = null;
      map.invalidateSize({ pan: false, debounceMoveend: true });
    });
  };
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  observer?.observe(element);
  document.addEventListener('fullscreenchange', resize);
  map.once('unload', () => {
    observer?.disconnect();
    if (frame !== null) cancelAnimationFrame(frame);
    document.removeEventListener('fullscreenchange', resize);
    notice.remove();
    element.classList.remove('fleet-leaflet-map');
    element.style.removeProperty('--fleet-map-dark-filter');
  });
  return map;
}

export function svgMapIcon(svg: string, size: L.PointTuple, anchor: L.PointTuple): L.Icon {
  return L.icon({ iconUrl: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
    iconSize: size, iconAnchor: anchor, className: 'fleet-map-marker' });
}

export function endpointIcon(label: 'S' | 'E', color: string, stroke = '#fff', text = '#fff'): L.Icon {
  return svgMapIcon(`<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28"><circle cx="14" cy="14" r="11" fill="${color}" stroke="${stroke}" stroke-width="2.5"/><text x="14" y="14" dy=".35em" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="${text}">${label}</text></svg>`, [28, 28], [14, 14]);
}

export function vesselArrowIcon(heading: number, color: string, stroke: string): L.Icon {
  return svgMapIcon(`<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 34 34"><g transform="rotate(${Number.isFinite(heading) ? heading : 0} 17 17)"><path d="M17 3 28 29 17 23 6 29Z" fill="${color}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/></g></svg>`, [34, 34], [17, 17]);
}
