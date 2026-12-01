import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  ViewChild,
} from '@angular/core';

import { PastTrackPoint } from '../../models/past-track.model';

import * as L from 'leaflet';
import { createFleetMap, endpointIcon, svgMapIcon, isMapCoordinate } from '../../../../shared/map/fleet-map';
import { DARK_TILE_FILTER } from '../../../../shared/map/map-provider.config';

interface UiMapPoint {
  point: PastTrackPoint;
  x: number;
  y: number;
}

@Component({
  selector: 'app-past-track-map',
  standalone: false,
  templateUrl: './past-track-map.component.html',
  styleUrls: ['./past-track-map.component.css'],
})
export class PastTrackMapComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('pastTrackMap') mapElement!: ElementRef<HTMLDivElement>;

  @Input() trackPoints: PastTrackPoint[] = [];
  @Input() selectedPoint: PastTrackPoint | null = null;

  @Output() pointSelected = new EventEmitter<PastTrackPoint>();

  map: L.Map | null = null;
  polylines: L.Polyline[] = [];
  markers: L.Marker[] = [];
  selectedMarker: L.Marker | null = null;

  mapReady = false;
  mapError = '';
  useFallbackMap = false;

  uiMapPoints: UiMapPoint[] = [];
  uiRoutePoints = '';

  private readonly maxPolylinePoints = 5_000;
  private readonly maxFallbackPoints = 500;
  private markerAnimationFrame: number | null = null;

  constructor(private readonly zone: NgZone) {}

  ngAfterViewInit(): void {
    this.initMap();
    this.buildFallbackMap();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['trackPoints']) {
      this.buildFallbackMap();

      if (this.mapReady) {
        this.drawRoute();
      }
      return;
    }

    if (changes['selectedPoint']) {
      if (this.useFallbackMap) {
        this.buildFallbackMap();
      }

      if (this.mapReady) {
        this.updateSelectedMarker(true);
      }
    }
  }

  ngOnDestroy(): void {
    this.clearRoute();
    this.map?.remove();
    this.map = null;
  }

  private initMap(): void {
    if (!this.mapElement?.nativeElement) {
      this.useFallbackMap = true;
      return;
    }

    try {
      const element = this.mapElement.nativeElement;
      this.map = this.zone.runOutsideAngular(() => createFleetMap(element, this.getInitialCenter(), 8, {
        fullscreenTarget: element.parentElement || element,
      }));

      this.mapReady = true;
      this.useFallbackMap = false;
      this.drawRoute();
    } catch (error) {
      console.warn('[PastTrackMap] Map initialization failed:', error);
      this.map?.remove();
      this.map = null;
      this.mapReady = false;
      this.useFallbackMap = true;
    }
  }

  private drawRoute(): void {
    this.clearRoute();

    const validPoints = (this.trackPoints || []).filter((point: PastTrackPoint) =>
      this.isValidPoint(point),
    );

    if (!this.map || validPoints.length === 0) {
      return;
    }

    const linePoints = this.downsample(validPoints, this.maxPolylinePoints);
    const path = linePoints.map((point: PastTrackPoint) => ({
      lat: Number(point.lat),
      lng: Number(point.lng),
    }));
    const bounds = L.latLngBounds(validPoints.map(point => [Number(point.lat), Number(point.lng)] as L.LatLngTuple));

    const routeSegments = this.buildRouteSegments(linePoints);

    for (const segment of routeSegments) {
      const segmentPath = segment.points.map((point: PastTrackPoint) => ({
        lat: Number(point.lat),
        lng: Number(point.lng),
      }));

      const halo = L.polyline(segmentPath, {
        color: '#ffffff', opacity: 0.72, weight: 8, interactive: false,
      }).addTo(this.map);
      const polyline = L.polyline(segmentPath, {
        color: segment.color, opacity: 0.98, weight: 4, interactive: false,
      }).addTo(this.map);

      this.polylines.push(halo, polyline);
    }

    this.addEndpointMarker(validPoints[0], 'START', '#10b981', 40);

    if (validPoints.length > 1) {
      this.addEndpointMarker(validPoints[validPoints.length - 1], 'END', '#ef4444', 41);
    }

    if (path.length > 1) {
      this.map.fitBounds(bounds, { padding: [52, 52], maxZoom: 16, animate: false });
    } else {
      this.map.setView(path[0], 13, { animate: false });
    }

    this.updateSelectedMarker(false);
  }

  private buildRouteSegments(points: PastTrackPoint[]): Array<{
    points: PastTrackPoint[];
    color: string;
  }> {
    if (points.length < 2) {
      return [];
    }

    const maxGapMs = 90 * 60_000;
    const result: Array<{ points: PastTrackPoint[]; color: string }> = [];
    let currentPoints: PastTrackPoint[] = [points[0]];
    let currentColor = this.getStatusColor(points[1]);

    for (let index = 1; index < points.length; index += 1) {
      const previous = points[index - 1];
      const current = points[index];
      const previousTime = this.parseTrackTime(previous.time);
      const currentTime = this.parseTrackTime(current.time);
      const hasGap =
        previousTime !== null && currentTime !== null && currentTime - previousTime > maxGapMs;
      const nextColor = this.getStatusColor(current);
      const statusChanged = nextColor !== currentColor;

      if (hasGap) {
        if (currentPoints.length > 1) {
          result.push({ points: currentPoints, color: currentColor });
        }
        currentPoints = [current];
        currentColor = nextColor;
        continue;
      }

      if (statusChanged && currentPoints.length > 1) {
        currentPoints.push(current);
        result.push({ points: currentPoints, color: currentColor });
        currentPoints = [current];
        currentColor = nextColor;
        continue;
      }

      currentPoints.push(current);
      currentColor = nextColor;
    }

    if (currentPoints.length > 1) {
      result.push({ points: currentPoints, color: currentColor });
    }

    return result;
  }

  private getStatusColor(point: PastTrackPoint): string {
    if (point.status === 'Idle') {
      return '#f59e0b';
    }

    if (point.status === 'No Data') {
      return '#94a3b8';
    }

    return '#10b981';
  }

  private parseTrackTime(value: string): number | null {
    const nativeTime = new Date(value).getTime();

    if (!Number.isNaN(nativeTime)) {
      return nativeTime;
    }

    const match = String(value || '').match(
      /^(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/,
    );

    if (!match) {
      return null;
    }

    const months: Record<string, number> = {
      JAN: 0,
      FEB: 1,
      MAR: 2,
      APR: 3,
      MAY: 4,
      JUN: 5,
      JUL: 6,
      AUG: 7,
      SEP: 8,
      OCT: 9,
      NOV: 10,
      DEC: 11,
    };
    const month = months[match[2].toUpperCase()];

    if (month === undefined) {
      return null;
    }

    return new Date(
      Number(match[3]),
      month,
      Number(match[1]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] || 0),
    ).getTime();
  }

  private addEndpointMarker(
    point: PastTrackPoint,
    label: string,
    color: string,
    zIndex: number,
  ): void {
    if (!this.map) return;
    const marker = L.marker([Number(point.lat), Number(point.lng)], {
      title: `${label}: ${point.time}`,
      icon: endpointIcon(label === 'START' ? 'S' : 'E', color),
      zIndexOffset: zIndex,
    }).addTo(this.map);
    marker.on('click', () => this.zone.run(() => this.pointSelected.emit(point)));

    this.markers.push(marker);
  }

  private updateSelectedMarker(panToPoint: boolean): void {
    if (!this.map || !this.selectedPoint || !this.isValidPoint(this.selectedPoint)) {
      if (this.selectedMarker) {
        this.selectedMarker.remove();
        this.selectedMarker = null;
      }
      return;
    }

    const target = {
      lat: Number(this.selectedPoint.lat),
      lng: Number(this.selectedPoint.lng),
    };

    if (!this.selectedMarker) {
      this.selectedMarker = L.marker(target, {
        title: `Selected: ${this.selectedPoint.time}`,
        icon: this.getRoutePointIcon(this.selectedPoint, true),
        zIndexOffset: 1000, interactive: false, keyboard: false,
      }).addTo(this.map);
    } else {
      this.selectedMarker.options.title = `Selected: ${this.selectedPoint.time}`;
      const element = this.selectedMarker.getElement();
      if (element) element.title = this.selectedMarker.options.title;
      this.animateSelectedMarker(target);
    }

    if (panToPoint && !this.map.getBounds().pad(-0.15).contains(target)) {
      this.map.panTo(target, { animate: false });
    }
  }

  private animateSelectedMarker(target: { lat: number; lng: number }): void {
    if (!this.selectedMarker) {
      return;
    }

    if (this.markerAnimationFrame !== null) {
      cancelAnimationFrame(this.markerAnimationFrame);
      this.markerAnimationFrame = null;
    }

    const currentPosition = this.selectedMarker.getLatLng();
    const start = {
      lat: Number(currentPosition.lat ?? target.lat),
      lng: Number(currentPosition.lng ?? target.lng),
    };
    const startedAt = performance.now();
    const durationMs = 620;

    const step = (now: number): void => {
      if (!this.selectedMarker) {
        this.markerAnimationFrame = null;
        return;
      }

      const progress = Math.min(1, (now - startedAt) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);

      this.selectedMarker.setLatLng({
        lat: start.lat + (target.lat - start.lat) * eased,
        lng: start.lng + (target.lng - start.lng) * eased,
      });

      if (progress < 1) {
        this.markerAnimationFrame = requestAnimationFrame(step);
      } else {
        this.markerAnimationFrame = null;
      }
    };

    this.markerAnimationFrame = requestAnimationFrame(step);
  }

  private clearRoute(): void {
    if (this.markerAnimationFrame !== null) {
      cancelAnimationFrame(this.markerAnimationFrame);
      this.markerAnimationFrame = null;
    }

    for (const polyline of this.polylines) {
      polyline.remove();
    }
    this.polylines = [];

    for (const marker of this.markers) {
      marker.remove();
    }
    this.markers = [];

    if (this.selectedMarker) {
      this.selectedMarker.remove();
      this.selectedMarker = null;
    }
  }

  private getInitialCenter(): any {
    const first = (this.trackPoints || []).find((point: PastTrackPoint) =>
      this.isValidPoint(point),
    );

    return first ? { lat: Number(first.lat), lng: Number(first.lng) } : { lat: 9.5, lng: 101 };
  }

  private getRoutePointIcon(point: PastTrackPoint, selected: boolean): any {
    let color = '#10b981';

    if (point.status === 'Idle') {
      color = '#f59e0b';
    } else if (point.status === 'No Data') {
      color = '#94a3b8';
    }

    if (selected) {
      color = '#1769ff';
    }

    const size = selected ? 30 : 18;
    const radius = selected ? 8 : 5;
    const center = size / 2;
    const svg =
      `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg">` +
      `<circle cx="${center}" cy="${center}" r="${radius + (selected ? 4 : 0)}" fill="${selected ? 'rgba(23,105,255,0.18)' : '#ffffff'}" stroke="none"/>` +
      `<circle cx="${center}" cy="${center}" r="${radius}" fill="${color}" stroke="#ffffff" stroke-width="${selected ? 3 : 2}"/>` +
      '</svg>';

    return svgMapIcon(svg, [size, size], [center, center]);
  }

  /** Export only already-loaded visible tiles; no separate map request or API key.
   * If the full route is off-screen, tiles are incomplete or canvas is blocked,
   * the caller exports its existing full coordinate plot instead. */
  captureRouteCanvas(): HTMLCanvasElement | null {
    const map = this.map;
    if (!map || !this.mapReady || this.useFallbackMap || this.markerAnimationFrame !== null) return null;
    if (map.getContainer().classList.contains('leaflet-zoom-anim') || map.getContainer().querySelector('.leaflet-zoom-anim')) return null;
    const element = map.getContainer();
    const size = map.getSize();
    if (!size.x || !size.y) return null;
    const valid = this.trackPoints.filter(point => this.isValidPoint(point));
    if (!valid.length || valid.some(point => !map.getBounds().contains([point.lat, point.lng]))) return null;
    const levels = Array.from(element.querySelectorAll<HTMLElement>('.leaflet-tile-container'));
    const activeLevel = levels.sort((a, b) => Number(b.style.zIndex) - Number(a.style.zIndex))[0];
    const images = Array.from(activeLevel?.querySelectorAll<HTMLImageElement>('.leaflet-tile') || []);
    const bounds = element.getBoundingClientRect();
    const visible = images.filter(img => {
      const r = img.getBoundingClientRect();
      return r.right > bounds.left && r.left < bounds.right && r.bottom > bounds.top && r.top < bounds.bottom;
    });
    if (!visible.length || visible.some(img => !img.complete || !img.naturalWidth || !img.classList.contains('leaflet-tile-loaded'))) return null;
    // At a settled zoom, visible tiles must cover the viewport. If a new tile is
    // still pending (or map container dimensions changed), use the coordinate export.
    const coveredArea = visible.reduce((area, img) => {
      const r = img.getBoundingClientRect();
      return area + Math.max(0, Math.min(r.right, bounds.right) - Math.max(r.left, bounds.left)) *
        Math.max(0, Math.min(r.bottom, bounds.bottom) - Math.max(r.top, bounds.top));
    }, 0);
    if (coveredArea < bounds.width * bounds.height * 0.99) return null;
    const canvas = document.createElement('canvas');
    const scale = Math.min(2, 2048 / Math.max(size.x, size.y));
    canvas.width = Math.round(size.x * scale);
    canvas.height = Math.round(size.y * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.scale(scale, scale);
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    ctx.fillStyle = dark ? '#17212b' : '#dbeafe';
    ctx.fillRect(0, 0, size.x, size.y);
    try {
      ctx.filter = dark ? DARK_TILE_FILTER : 'none';
      // Draw only tiles already present in the viewport, in DOM paint order.
      for (const img of visible) {
        const r = img.getBoundingClientRect();
        ctx.drawImage(img, r.left - bounds.left, r.top - bounds.top, r.width, r.height);
      }
      ctx.filter = 'none';
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const segment of this.buildRouteSegments(this.downsample(valid, this.maxPolylinePoints))) {
        ctx.beginPath();
        segment.points.forEach((point, index) => {
          const pixel = map.latLngToContainerPoint([point.lat, point.lng]);
          if (index === 0) ctx.moveTo(pixel.x, pixel.y); else ctx.lineTo(pixel.x, pixel.y);
        });
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 8; ctx.stroke();
        ctx.strokeStyle = segment.color; ctx.lineWidth = 4; ctx.stroke();
      }
      const drawMarker = (point: PastTrackPoint, color: string, label: string) => {
        const pixel = map.latLngToContainerPoint([point.lat, point.lng]);
        ctx.beginPath(); ctx.arc(pixel.x, pixel.y, 11, 0, Math.PI * 2);
        ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
        ctx.font = 'bold 11px Arial'; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(label, pixel.x, pixel.y);
      };
      drawMarker(valid[0], '#10b981', 'S');
      if (valid.length > 1) drawMarker(valid[valid.length - 1], '#ef4444', 'E');
      if (this.selectedPoint && this.isValidPoint(this.selectedPoint)) drawMarker(this.selectedPoint, '#1769ff', 'P');
      // Verify origin-clean before handing the canvas to the PNG exporter.
      ctx.getImageData(0, 0, 1, 1);
      return canvas;
    } catch { return null; }
  }

  selectFallbackPoint(point: PastTrackPoint): void {
    this.pointSelected.emit(point);
  }

  private buildFallbackMap(): void {
    this.uiMapPoints = [];
    this.uiRoutePoints = '';

    const validPoints = (this.trackPoints || []).filter((point: PastTrackPoint) =>
      this.isValidPoint(point),
    );

    if (validPoints.length === 0) {
      return;
    }

    const routePoints = this.downsample(validPoints, this.maxFallbackPoints);
    const lats = routePoints.map((point: PastTrackPoint) => point.lat);
    const lngs = routePoints.map((point: PastTrackPoint) => point.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latRange = maxLat - minLat || 1;
    const lngRange = maxLng - minLng || 1;
    const toUiPoint = (point: PastTrackPoint): UiMapPoint => ({
      point,
      x: 16 + ((point.lng - minLng) / lngRange) * 70,
      y: 76 - ((point.lat - minLat) / latRange) * 56,
    });
    const routeUiPoints = routePoints.map(toUiPoint);

    this.uiRoutePoints = routeUiPoints
      .map((mapPoint: UiMapPoint) => `${mapPoint.x},${mapPoint.y}`)
      .join(' ');
    this.uiMapPoints = this.buildFallbackDisplayPoints(validPoints).map(toUiPoint);
  }

  private buildFallbackDisplayPoints(points: PastTrackPoint[]): PastTrackPoint[] {
    if (!points.length) {
      return [];
    }

    const candidates: PastTrackPoint[] = [points[0]];

    if (this.selectedPoint && this.isValidPoint(this.selectedPoint)) {
      candidates.push(this.selectedPoint);
    }

    if (points.length > 1) {
      candidates.push(points[points.length - 1]);
    }

    return candidates.filter(
      (point, index, items) =>
        items.findIndex((item) => item.no === point.no && item.time === point.time) === index,
    );
  }

  private downsample(points: PastTrackPoint[], maxPoints: number): PastTrackPoint[] {
    if (points.length <= maxPoints) {
      return points.slice();
    }

    const result: PastTrackPoint[] = [];
    const step = (points.length - 1) / (maxPoints - 1);

    for (let index = 0; index < maxPoints; index += 1) {
      result.push(points[Math.round(index * step)]);
    }

    return result;
  }

  private isValidPoint(point: PastTrackPoint): boolean {
    const lat = Number(point?.lat);
    const lng = Number(point?.lng);

    return isMapCoordinate(lat, lng);
  }

  isSelected(point: PastTrackPoint): boolean {
    return !!this.selectedPoint && this.selectedPoint.no === point.no;
  }

  getFallbackPointClass(point: PastTrackPoint): Record<string, boolean> {
    return {
      selected: this.isSelected(point),
      idle: point.status === 'Idle',
      nodata: point.status === 'No Data',
      start: this.isStartPoint(point),
      end: this.isEndPoint(point),
    };
  }

  getFallbackPointLabel(point: PastTrackPoint): string {
    if (this.isStartPoint(point)) {
      return 'S';
    }

    if (this.isEndPoint(point)) {
      return 'E';
    }

    return '';
  }

  private isStartPoint(point: PastTrackPoint): boolean {
    return this.trackPoints.length > 0 && this.trackPoints[0].no === point.no;
  }

  private isEndPoint(point: PastTrackPoint): boolean {
    return (
      this.trackPoints.length > 0 && this.trackPoints[this.trackPoints.length - 1].no === point.no
    );
  }

  formatLat(lat: number): string {
    return `${Math.abs(Number(lat) || 0).toFixed(6)}${Number(lat) >= 0 ? ' N' : ' S'}`;
  }

  formatLng(lng: number): string {
    return `${Math.abs(Number(lng) || 0).toFixed(6)}${Number(lng) >= 0 ? ' E' : ' W'}`;
  }
}
