import { getVesselImageSource, recoverVesselImage } from '../../../shared/utils/vessel-image.util';
import {
  AfterViewInit,
  Component,
  ElementRef,
  OnInit,
  OnDestroy,
  Input,
  NgZone,
  ViewChild,
} from '@angular/core';

import { Router } from '@angular/router';
import { Subscription, finalize, map, of, switchMap, take, timeout } from 'rxjs';

import { VesselPopupService } from '../../../shared/services/vessel-popup.service';
import { FvRealtimeService } from '../../../shared/services/fv-realtime.service';
import { NewHttpClientService } from '../../../shared/services/http-client1.service';
import { getVesselStatusFromTimestamp } from '../../../shared/utils/vessel-status.util';
import { LiveReportService } from '../../../shared/services/live-report.service';
import { LiveReportSnapshot } from '../../report/models/live-report.model';

import * as L from 'leaflet';
import { createFleetMap, isMapCoordinate } from '../../../shared/map/fleet-map';

type MapStatus = 'online' | 'idle' | 'offline';

@Component({
  selector: 'app-maps-all',
  standalone: false,
  templateUrl: './maps-all.component.html',
  styleUrls: ['./maps-all.component.css'],
})
export class MapsAllComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('mapElement', { static: true })
  mapElement?: ElementRef<HTMLDivElement>;
  private vesselPopupElement?: ElementRef<HTMLElement>;
  private popupResizeObserver?: ResizeObserver;

  @ViewChild('vesselPopup')
  set popupView(element: ElementRef<HTMLElement> | undefined) {
    this.popupResizeObserver?.disconnect();
    this.popupResizeObserver = undefined;
    this.vesselPopupElement = element;
    if (!element || this.destroyed) return;
    // *ngIf creates the card after selection. Measure only once the view exists.
    if (typeof ResizeObserver !== 'undefined') {
      this.zone.runOutsideAngular(() => {
        this.popupResizeObserver = new ResizeObserver(() => this.schedulePopupPositionUpdate());
        this.popupResizeObserver.observe(element.nativeElement);
      });
    }
    this.schedulePopupPositionUpdate();
  }

  map: L.Map | null = null;
  markers: any[] = [];
  markerMap: Record<string, any> = Object.create(null);

  _data: any[] = [];

  centerPosition = { lat: 10.25, lng: 102.25 };
  defaultZoom = 7;

  activeFilter: 'all' | MapStatus = 'all';

  totalVessels = 0;
  onlineCount = 0;
  idleCount = 0;
  offlineCount = 0;

  selectedVessel: any = null;
  selectedStatus: MapStatus = 'online';
  selectedMarker: any = null;

  private popupPositionRaf: number | null = null;
  private readonly popupDesktopBreakpointPx = 900;

  private readonly selectedLabelRightOffsetPx = 146;
  private readonly selectedLabelCenterYOffsetPx = -25.5;
  private readonly popupArrowReachPx = 15;
  private readonly popupArrowHeightPx = 24;
  private readonly popupPreferredArrowCenterYpx = 58;
  private destroyed = false;

  private popupSub?: Subscription;
  private popupSummarySub?: Subscription;
  private popupSummaryCache: Record<
    string,
    { newData: Record<string, any>; snapshot: LiveReportSnapshot; fetchedAt: number }
  > = {};
  popupSnapshot: LiveReportSnapshot | null = null;
  popupSummaryLoading = false;
  popupSummaryError = false;
  private popupSummaryRequestKey = '';
  private readonly popupSummaryCacheTtlMs = 55_000 + Math.floor(Math.random() * 15_001);
  private readonly popupSummaryRetryAfter: Record<string, number> = {};
  private readonly popupSummaryFailureBackoffMs = 60_000;
  private realtimeTimer: any = null;
  private mapInitRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly realtimeRefreshMs = 60_000;

  @Input('data')
  set data(value: any[]) {
    const selectedKey = this.getVesselKey(this.selectedVessel);

    this._data = this.normalizeMapData(value || []);
    this.calculateStatusCount(this._data);

    if (this.map) {
      this.renderMap(this._data);
      this.syncSelectedPopup(selectedKey);
    }
  }

  get allowDay(): any[] {
    return this._data;
  }

  constructor(
    private router: Router,
    private zone: NgZone,
    private vesselPopup: VesselPopupService,
    private fvRealtimeService: FvRealtimeService,
    private newHttp: NewHttpClientService,
    private liveReportService: LiveReportService,
  ) {}

  ngOnInit(): void {
    this.popupSub = this.vesselPopup.vesselPopup$.subscribe((vessel) => {
      if (!vessel) {
        this.closeSelectedCard();
        return;
      }

      this.openVesselFromOverview(vessel);
    });

    this.startRealtimeWatcher();
  }

  ngAfterViewInit(): void {
    setTimeout(() => {
      this.initMap();
    }, 0);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.popupResizeObserver?.disconnect();
    this.popupResizeObserver = undefined;
    this.clearOverlays();
    this.map?.remove();
    this.map = null;
    this.popupSub?.unsubscribe();
    this.popupSummarySub?.unsubscribe();

    if (this.popupPositionRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.popupPositionRaf);
      this.popupPositionRaf = null;
    }

    if (this.realtimeTimer) {
      clearInterval(this.realtimeTimer);
      this.realtimeTimer = null;
    }

    if (this.mapInitRetryTimer) {
      clearTimeout(this.mapInitRetryTimer);
      this.mapInitRetryTimer = null;
    }
  }

  initMap(): void {
    this.mapInitRetryTimer = null;
    const mapElement = this.mapElement?.nativeElement;

    if (this.destroyed || this.map || !mapElement) {
      return;
    }

    if (mapElement.clientWidth <= 0 || mapElement.clientHeight <= 0) {
      this.mapInitRetryTimer = setTimeout(() => this.initMap(), 120);
      return;
    }

    this.zone.runOutsideAngular(() => {
      this.map = createFleetMap(mapElement, this.centerPosition, this.defaultZoom, {
        fullscreenTarget: mapElement.parentElement || mapElement,
      });
      this.map.on('move zoom resize', () => this.schedulePopupPositionUpdate());
    });

    if (this._data.length > 0) {
      this.renderMap(this._data);
    }
  }

  private schedulePopupPositionUpdate(): void {
    if (this.destroyed || !this.selectedVessel || !this.selectedMarker || !this.map) {
      return;
    }

    if (typeof requestAnimationFrame !== 'function') {
      this.updatePopupPosition();
      return;
    }

    // Coalesce map motion and ResizeObserver notifications into one frame.
    if (this.popupPositionRaf !== null) return;
    this.zone.runOutsideAngular(() => {
      this.popupPositionRaf = requestAnimationFrame(() => {
        this.popupPositionRaf = null;
        this.updatePopupPosition();
      });
    });
  }

  private updatePopupPosition(): void {
    const popup = this.vesselPopupElement?.nativeElement;
    const mapElement = this.mapElement?.nativeElement;
    if (this.destroyed || !popup || !mapElement || !this.selectedMarker || !this.map) return;

    const mapWidth = mapElement.clientWidth;
    const mapHeight = mapElement.clientHeight;
    if (!mapWidth || !mapHeight) return;
    const edgePadding = 10;
    const bottomPadding = 26; // Keep the OSM attribution visible.
    const filter = mapElement.parentElement?.querySelector<HTMLElement>('.map-filter-bar');
    const topPadding = Math.max(64, (filter ? filter.offsetTop + filter.offsetHeight : 54) + 8);
    popup.style.maxHeight = `${Math.max(0, mapHeight - topPadding - bottomPadding)}px`;

    if (mapWidth <= this.popupDesktopBreakpointPx) {
      for (const property of ['left', 'right', 'top']) popup.style.removeProperty(property);
      popup.classList.remove('popup-right-of-marker', 'popup-left-of-marker', 'popup-scrollable');
      return;
    }

    const markerPosition = this.selectedMarker.getLatLng?.();
    if (!markerPosition) return;
    const point = this.map.latLngToContainerPoint(markerPosition);
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;

    const popupWidth = popup.offsetWidth;
    const popupHeight = popup.offsetHeight;
    if (!popupWidth || !popupHeight) return;
    const targetY = point.y + this.selectedLabelCenterYOffsetPx;
    const rightAnchor = point.x + this.selectedLabelRightOffsetPx;
    const leftAnchor = point.x - 24; // Left edge of the selected vessel icon.
    const desiredRight = rightAnchor + this.popupArrowReachPx;
    const desiredLeft = leftAnchor - this.popupArrowReachPx - popupWidth;
    const maxLeft = Math.max(edgePadding, mapWidth - popupWidth - edgePadding);
    const rightFits = desiredRight >= edgePadding && desiredRight <= maxLeft;
    const leftFits = desiredLeft >= edgePadding && desiredLeft <= maxLeft;
    const rightSpace = mapWidth - rightAnchor;
    const leftSpace = leftAnchor;
    const placeRight = rightFits || (!leftFits && rightSpace >= leftSpace);
    const desired = placeRight ? desiredRight : desiredLeft;
    const left = this.clampNumber(desired, edgePadding, maxLeft);
    const top = this.clampNumber(targetY - this.popupPreferredArrowCenterYpx, topPadding,
      Math.max(topPadding, mapHeight - popupHeight - bottomPadding));
    const arrowTop = this.clampNumber(targetY - top - this.popupArrowHeightPx / 2,
      22, Math.max(22, popupHeight - this.popupArrowHeightPx - 22));

    popup.style.left = `${Math.round(left)}px`;
    popup.style.right = 'auto';
    popup.style.top = `${Math.round(top)}px`;
    popup.classList.toggle('popup-right-of-marker', placeRight);
    popup.classList.toggle('popup-left-of-marker', !placeRight);
    // Small-height layouts must keep the actions accessible by scrolling.
    popup.classList.toggle('popup-scrollable', popup.scrollHeight > popup.clientHeight + 1);
    const arrow = popup.querySelector<HTMLElement>('.popup-arrow');
    if (arrow) {
      arrow.style.top = `${Math.round(arrowTop)}px`;
      arrow.style.visibility = Math.abs(desired - left) > 3 || targetY < top || targetY > top + popupHeight ? 'hidden' : 'visible';
    }
  }

  private clampNumber(value: number, min: number, max: number): number {
    if (max < min) {
      return min;
    }

    return Math.min(Math.max(value, min), max);
  }

  startRealtimeWatcher(): void {
    if (this.realtimeTimer) {
      clearInterval(this.realtimeTimer);
    }

    this.realtimeTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }

      if (!this._data || this._data.length === 0) {
        return;
      }

      const selectedKey = this.getVesselKey(this.selectedVessel);
      this.calculateStatusCount(this._data);
      this.renderMap(this._data);
      this.syncSelectedPopup(selectedKey);

      if (this.selectedVessel) {
        this.loadPopupSummary(this.selectedVessel);
      }
    }, this.realtimeRefreshMs);
  }

  normalizeMapData(data: any[]): any[] {
    return (data || []).map((row: any, index: number) => {
      const newData = row?.newData || this.buildTagMap(row?.datas || []);

      return {
        ...row,
        newData,
        markerNo: index + 1,
      };
    });
  }

  renderMap(data: any[]): void {
    if (!this.map) return;
    const next: Record<string, any> = Object.create(null);
    const selectedKey = this.getVesselKey(this.selectedVessel);
    this.getFilteredData(data || []).forEach((vessel, index) => {
      const lat = this.toNumberOrNull(this.getLatValue(vessel));
      const lng = this.toNumberOrNull(this.getLngValue(vessel));
      if (lat === null || lng === null || !isMapCoordinate(lat, lng)) return;
      const status = this.getVesselStatus(vessel);
      const vesselName = this.getVesselName(vessel);
      const vesselKey = this.getVesselKey(vessel) || `__row_${index}`;
      if (next[vesselKey]) return;
      const isSelected = vesselKey === selectedKey;
      const previous = this.markerMap[vesselKey];
      const visualKey = JSON.stringify([status, vesselName, isSelected]);
      const zIndex = isSelected ? 1000 : this.getMarkerZIndex(status);
      const marker: L.Marker = previous?.marker || L.marker([lat, lng], {
        title: vesselName, alt: vesselName,
        icon: this.getPremiumShipIcon(status, vesselName, isSelected), zIndexOffset: zIndex,
      }).addTo(this.map!);
      if (previous) {
        if (!marker.getLatLng().equals([lat, lng])) marker.setLatLng([lat, lng]);
        if (previous.visualKey !== visualKey) {
          marker.setIcon(this.getPremiumShipIcon(status, vesselName, isSelected));
          marker.setZIndexOffset(zIndex);
          marker.options.title = vesselName;
          marker.options.alt = vesselName;
        }
      }
      const icon = marker.getElement();
      if (icon) {
        icon.title = vesselName;
        icon.setAttribute('aria-label', vesselName);
      }
      next[vesselKey] = { marker, vessel, status, visualKey };
      if (!previous) marker.on('click', () => {
        const item = this.markerMap[vesselKey];
        if (item) this.openVesselPopup(item.vessel, item.status, item.marker, false);
      });
    });
    for (const key of Object.keys(this.markerMap)) {
      if (!next[key]) this.markerMap[key].marker.remove();
    }
    this.markerMap = next;
    this.markers = Object.values(next).map(item => item.marker);
    if (selectedKey && !next[selectedKey]) this.closeSelectedCard();

  }

  openVesselPopup(vessel: any, status: MapStatus, marker: any, ensureVisible = false): void {
    this.zone.run(() => {
      this.restoreSelectedMarkerVisual();

      const normalizedVessel = this.normalizePopupVessel(vessel);

      if (this.selectedMarker && this.selectedMarker !== marker) {
        this.selectedMarker.setZIndexOffset?.(this.getMarkerZIndex(this.selectedStatus));
      }

      this.selectedVessel = normalizedVessel;
      this.selectedStatus = status;
      this.selectedMarker = marker;
      this.applySelectedMarkerVisual(marker, normalizedVessel, status);

      const summaryCacheKey = this.getSummaryCacheKey(normalizedVessel);
      const cachedSummary = this.popupSummaryCache[summaryCacheKey];
      this.popupSnapshot = cachedSummary?.snapshot || null;
      this.popupSummaryError = false;

      try {
        localStorage.setItem('selectedVessel', JSON.stringify(normalizedVessel));
        localStorage.setItem('realtimeVessel', JSON.stringify(normalizedVessel));
        localStorage.setItem('pastTrackVessel', JSON.stringify(normalizedVessel));
      } catch {}

      this.fvRealtimeService.setActiveVessel(normalizedVessel);

      this.loadPopupSummary(normalizedVessel);

      if (ensureVisible && this.map && marker) {
        this.map.setView(marker.getLatLng(), Math.max(this.map.getZoom(), 8), { animate: false });
      }

      this.schedulePopupPositionUpdate();
    });
  }

  syncSelectedPopup(selectedKey: string): void {
    if (!selectedKey) {
      return;
    }

    const item = this.markerMap?.[selectedKey];

    if (item) {
      this.selectedVessel = this.normalizePopupVessel(item.vessel);
      this.selectedStatus = item.status;
      this.selectedMarker = item.marker;
      this.schedulePopupPositionUpdate();
    }
  }

  openVesselFromOverview(vesselFromOverview: any): void {
    if (!vesselFromOverview) {
      return;
    }

    setTimeout(() => {
      if (this.destroyed) return;
      let item = this.findMarkerItem(vesselFromOverview);

      if (!item && this.activeFilter !== 'all') {
        this.activeFilter = 'all';
        this.renderMap(this._data);
        item = this.findMarkerItem(vesselFromOverview);
      }

      if (!item) {
        console.warn('[MapsAllComponent] marker target not found:', vesselFromOverview);
        return;
      }

      this.openVesselPopup(item.vessel, item.status, item.marker, true);
    }, 0);
  }

  private findMarkerItem(vesselFromOverview: any): any {
    if (!vesselFromOverview || !this.markerMap) {
      return null;
    }

    const key = this.getVesselKey(vesselFromOverview);

    if (key && this.markerMap[key]) {
      return this.markerMap[key];
    }

    const targetCandidates = [
      key,
      this.getVesselPrefix(vesselFromOverview),
      this.getVesselName(vesselFromOverview),
      this.getVesselKey(vesselFromOverview?.fv),
      this.getVesselName(vesselFromOverview?.fv),
    ]
      .map((value) => this.normalizeKey(value))
      .filter((value) => value.length > 0);

    const keys = Object.keys(this.markerMap);

    for (const itemKey of keys) {
      const item = this.markerMap[itemKey];

      if (!item?.vessel) {
        continue;
      }

      const itemCandidates = [
        itemKey,
        this.getVesselKey(item.vessel),
        this.getVesselPrefix(item.vessel),
        this.getVesselName(item.vessel),
        this.getVesselKey(item.vessel?.fv),
        this.getVesselName(item.vessel?.fv),
      ].map((value) => this.normalizeKey(value));

      if (targetCandidates.some((candidate) => itemCandidates.includes(candidate))) {
        return item;
      }
    }

    return null;
  }

  setFilter(status: 'all' | MapStatus): void {
    this.closeSelectedCard();
    this.activeFilter = status;
    this.renderMap(this._data);
  }

  getFilteredData(data: any[]): any[] {
    if (this.activeFilter === 'all') {
      return data;
    }

    return data.filter((vessel) => this.getVesselStatus(vessel) === this.activeFilter);
  }

  calculateStatusCount(data: any[]): void {
    this.totalVessels = data.length;
    this.onlineCount = 0;
    this.idleCount = 0;
    this.offlineCount = 0;

    data.forEach((vessel) => {
      const status = this.getVesselStatus(vessel);

      if (status === 'online') this.onlineCount++;
      else if (status === 'idle') this.idleCount++;
      else this.offlineCount++;
    });
  }

  clearOverlays(): void {
    this.markers.forEach((marker) => marker.remove());
    this.markers = [];
    this.markerMap = Object.create(null);
  }

  closeSelectedCard(): void {
    this.restoreSelectedMarkerVisual();

    if (this.popupPositionRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.popupPositionRaf);
      this.popupPositionRaf = null;
    }

    this.selectedMarker?.setZIndexOffset?.(this.getMarkerZIndex(this.selectedStatus));

    this.popupSummarySub?.unsubscribe();
    this.popupSummarySub = undefined;
    this.popupSummaryRequestKey = '';
    this.popupSummaryLoading = false;
    this.popupSummaryError = false;
    this.popupSnapshot = null;
    this.selectedVessel = null;
    this.selectedMarker = null;

  }

  private applySelectedMarkerVisual(marker: any, vessel: any, status: MapStatus): void {
    if (!marker) {
      return;
    }

    try {
      marker.setIcon?.(this.getPremiumShipIcon(status, this.getVesselName(vessel), true));
      marker.setZIndexOffset?.(1000);
      const item = this.markerMap[this.getVesselKey(vessel)];
      if (item) item.visualKey = JSON.stringify([status, this.getVesselName(vessel), true]);
    } catch {}
  }

  private restoreSelectedMarkerVisual(): void {
    if (!this.selectedMarker || !this.selectedVessel) {
      return;
    }

    try {
      const status = this.getVesselStatus(this.selectedVessel);
      this.selectedMarker.setIcon?.(
        this.getPremiumShipIcon(status, this.getVesselName(this.selectedVessel), false),
      );
      this.selectedMarker.setZIndexOffset?.(this.getMarkerZIndex(status));
      const item = this.markerMap[this.getVesselKey(this.selectedVessel)];
      if (item) item.visualKey = JSON.stringify([status, this.getVesselName(this.selectedVessel), false]);
    } catch {}
  }

  resetView(): void {
    if (!this.map) {
      return;
    }

    this.map.setView(this.centerPosition, this.defaultZoom);
  }

  getVesselStatus(vessel: any): MapStatus {
    const timestamp = this.getLatestTimestamp(vessel);
    if (timestamp) {
      const date = new Date(timestamp);

      if (!Number.isNaN(date.getTime())) {
        const timestampStatus = getVesselStatusFromTimestamp(timestamp);

        if (timestampStatus === 'offline' || timestampStatus === 'idle') {
          return timestampStatus;
        }
      }
    }

    const textStatus = this.getTextStatus(vessel);

    if (textStatus) {
      return textStatus;
    }

    if (
      this.toNumberOrNull(this.getLatValue(vessel)) === null ||
      this.toNumberOrNull(this.getLngValue(vessel)) === null
    ) {
      return 'offline';
    }

    return 'online';
  }

  getTextStatus(vessel: any): MapStatus | '' {
    const value =
      this.getFirstTagValue(vessel, [
        'VES_STATUS_TEXT',
        'STATUS_TEXT',
        'VES_STATE',
        'STATE',
        'VES_STATUS',
        'STATUS',
      ]) ||
      this.getObjectValue(vessel, 'fv.status') ||
      this.getObjectValue(vessel, 'fv.state') ||
      this.getObjectValue(vessel, 'status') ||
      this.getObjectValue(vessel, 'statusKey') ||
      this.getObjectValue(vessel, 'state');

    if (!this.hasValue(value)) {
      return '';
    }

    const text = String(value).toLowerCase();

    if (text.includes('offline') || text === 'false' || text === '0') return 'offline';
    if (text.includes('idle') || text.includes('standby') || text.includes('stop')) return 'idle';
    if (
      text.includes('online') ||
      text.includes('running') ||
      text.includes('active') ||
      text === 'true' ||
      text === '1'
    )
      return 'online';

    return '';
  }

  getPremiumShipIcon(status: string, name: string, selected = false): L.DivIcon {
    const color = this.getStatusColor(status);
    const text = this.escapeSvgText(this.truncateText(name, 18));
    const svg = `<svg width="190" height="54" viewBox="0 0 190 54" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
      <g class="fleet-vessel-pin-hit">
      ${selected ? '<circle cx="24" cy="21" r="20" fill="none" stroke="#60a5fa" stroke-width="2.5"/>' : ''}
      <path class="fleet-vessel-pin" d="M24 2C13.8 2 5.5 10.1 5.5 20C5.5 33.6 24 52 24 52C24 52 42.5 33.6 42.5 20C42.5 10.1 34.2 2 24 2Z" fill="${color}"/>
      <circle cx="24" cy="21" r="12" fill="white"/>
      <path d="M15.5 24.5L19 17.5H29L32.5 24.5H15.5Z M19.5 17.5L21.5 13.5H26.5L28.5 17.5H19.5Z" fill="${color}"/>
      <path d="M17.5 26.2C21 28.3 27 28.3 30.5 26.2" stroke="${color}" stroke-width="2.2" stroke-linecap="round" fill="none"/>
      <circle cx="21" cy="21" r="1.2" fill="white"/>
      <circle cx="24" cy="21" r="1.2" fill="white"/>
      <circle cx="27" cy="21" r="1.2" fill="white"/>
      </g>
      <g class="fleet-vessel-label-hit">
      <rect class="fleet-vessel-label-bg" x="45" y="14" width="125" height="25" rx="4" fill="white" stroke="${selected ? '#60a5fa' : '#d5e1eb'}" stroke-width="1"/>
      <text class="fleet-vessel-label-text" x="53" y="31" font-family="Arial, sans-serif" font-size="12" font-weight="700" fill="#0f172a">${text}</text>
      </g>
    </svg>`;
    return L.divIcon({
      html: svg,
      className: `fleet-map-marker fleet-overview-marker${selected ? ' is-selected' : ''}`,
      iconSize: [190, 54],
      iconAnchor: [24, 52],
    });
  }

  getStatusColor(status: string): string {
    if (status === 'online') return '#16a34a';
    if (status === 'idle') return '#f59e0b';
    return '#ef4444';
  }

  getStatusText(status: string): string {
    if (status === 'online') return 'Online';
    if (status === 'idle') return 'Idle';
    return 'Offline';
  }

  getMarkerZIndex(status: string): number {
    if (status === 'offline') return 40;
    if (status === 'idle') return 30;
    return 20;
  }

  getVesselName(vessel: any): string {
    return (
      vessel?.fv?.name ||
      vessel?.fvInfo?.name ||
      vessel?.name ||
      vessel?.vesselName ||
      vessel?.prefix ||
      'VESSEL'
    );
  }

  getVesselType(vessel: any): string {
    return vessel?.fv?.desc || vessel?.fvInfo?.desc || vessel?.desc || vessel?.type || 'AHTS';
  }

  getVesselPrefix(vessel: any): string {
    return (
      vessel?.fv?.prefix ||
      vessel?.fvInfo?.prefix ||
      vessel?.prefix ||
      vessel?.id ||
      this.getVesselName(vessel)
    );
  }

  getVesselKey(vessel: any): string {
    if (!vessel) {
      return '';
    }

    return String(
      vessel?.fv?.id ||
        vessel?.fvInfo?.id ||
        vessel?.id ||
        vessel?._id ||
        vessel?.fv?.prefix ||
        vessel?.fvInfo?.prefix ||
        vessel?.prefix ||
        vessel?.fv?.name ||
        vessel?.fvInfo?.name ||
        vessel?.name ||
        '',
    );
  }

  getVesselImage(vessel: any): string {
    return getVesselImageSource(vessel,
      vessel?.fv?.img || vessel?.fvInfo?.img || vessel?.img || vessel?.image);
  }

  onImageError(event: Event): void {
    recoverVesselImage(event, this.selectedVessel);
  }

  getCoordinateText(vessel: any): string {
    const lat = this.toNumberOrNull(this.getLatValue(vessel));
    const lng = this.toNumberOrNull(this.getLngValue(vessel));

    if (lat === null || lng === null) {
      return '-';
    }

    const latDir = lat >= 0 ? 'N' : 'S';
    const lngDir = lng >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(5)} ${latDir}, ${Math.abs(lng).toFixed(5)} ${lngDir}`;
  }

  getLastUpdateText(vessel: any): string {
    const timestamp = this.getLatestTimestamp(vessel);

    if (!timestamp) {
      return '-';
    }

    const date = new Date(timestamp);

    if (Number.isNaN(date.getTime())) {
      return String(timestamp);
    }

    const diffMs = Date.now() - date.getTime();
    const diffSec = Math.floor(diffMs / 1000);
    const diffMin = Math.floor(diffSec / 60);
    const diffHour = Math.floor(diffMin / 60);
    const diffDay = Math.floor(diffHour / 24);

    if (diffSec < 60) return 'Now';
    if (diffMin < 60) return `${diffMin}M`;
    if (diffHour < 24) return `${diffHour}H`;
    return `${diffDay}D`;
  }

  getSpeedText(vessel: any): string {
    return this.formatNumber(
      this.getFirstTagValue(vessel, [
        'VES_GPS_SPEED',
        'VES_GPS_SOG',
        'GPS_SPEED',
        'SPEED',
        'SOG',
      ]) ?? this.getDirectValue(vessel, ['speed', 'sog']),
      1,
    );
  }

  getEngineLoadText(vessel: any): string {
    const values = this.getAllNumericValues(
      vessel,
      [
        'PME_ENGINE_LOAD',
        'CME_ENGINE_LOAD',
        'SME_ENGINE_LOAD',
        'PAE_ENGINE_LOAD',
        'CAE_ENGINE_LOAD',
        'SAE_ENGINE_LOAD',
        'VES_ENGINE_LOAD',
        'ENGINE_LOAD',
        'ENG_LOAD',
        'MAIN_ENGINE_LOAD',
        'LOAD',
      ],
      ['engineLoad', 'engine_load', 'load'],
    );

    const activeLoads = values.filter((value) => value > 0);
    const value =
      activeLoads.length > 0
        ? activeLoads.reduce((sum, current) => sum + current, 0) / activeLoads.length
        : values[0];

    return this.formatNumber(value, 0);
  }

  getFuelConsumptionText(vessel: any): string {
    return this.formatNumber(
      this.getFirstTagValue(vessel, [
        'VES_CONS_TODAY',
        'VES_FUEL_CONSUMPTION',
        'VES_FUEL_CONS_TODAY',
        'FUEL_CONSUMPTION',
        'FUEL_CONSUMPTION_TODAY',
        'CONS_TODAY',
        'PME_CONS_TODAY',
        'CME_CONS_TODAY',
        'SME_CONS_TODAY',
      ]) ?? this.getDirectValue(vessel, ['fuelConsumption', 'fuel_consumption']),
      0,
    );
  }

  getCourseText(vessel: any): string {
    return this.formatNumber(
      this.getFirstTagValue(vessel, [
        'VES_GPS_HEAD',
        'VES_GPS_COURSE',
        'GPS_HEAD',
        'GPS_COURSE',
        'COURSE',
        'HEADING',
      ]) ?? this.getDirectValue(vessel, ['course', 'heading']),
      0,
    );
  }

  getDistanceText(vessel: any): string {
    const values = this.getAllNumericValues(
      vessel,
      [
        'VES_GPS_DIS_TODAY',
        'VES_GPS_DIS',
        'VES_DISTANCE',
        'VES_GPS_DIS_TOTAL',
        'GPS_DIS_TODAY',
        'GPS_DIS',
        'DISTANCE_TODAY',
        'TODAY_DISTANCE',
        'DISTANCE',
      ],
      ['distance', 'distanceToday', 'todayDistance', 'tripDistance'],
    );

    const value = values.find((item) => item > 0) ?? values[0];

    return this.formatNumber(value, 1);
  }

  goPastTrack(vessel: any, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();

    const selected = this.normalizePopupVessel(vessel);

    if (selected) {
      localStorage.setItem('pastTrackVessel', JSON.stringify(selected));
      localStorage.setItem('selectedVessel', JSON.stringify(selected));
    }

    const routeId = this.getVesselRouteId(selected);
    this.zone.run(() => {
      this.router.navigate(routeId ? ['/main/past-track', routeId] : ['/main/past-track']);
    });
  }

  goRealtime(vessel: any, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();

    const selected = this.normalizePopupVessel(vessel);

    if (selected) {
      localStorage.setItem('realtimeVessel', JSON.stringify(selected));
      localStorage.setItem('selectedVessel', JSON.stringify(selected));
    }

    this.zone.run(() => {
      this.router.navigate(['/main/realtime']).then(() => {
        if (selected) {
          setTimeout(() => this.fvRealtimeService.setActiveVessel(selected), 50);
        }
      });
    });
  }

  private loadPopupSummary(vessel: any): void {
    const prefix = this.getBackendPrefix(vessel);
    const cacheKey = this.getSummaryCacheKey(vessel);

    if (!prefix || !cacheKey) {
      return;
    }

    const cached = this.popupSummaryCache[cacheKey];
    const cacheAge = cached ? Date.now() - cached.fetchedAt : Number.POSITIVE_INFINITY;

    if (cached?.snapshot) {
      this.popupSnapshot = cached.snapshot;
    }

    if (cached && cacheAge < this.popupSummaryCacheTtlMs) {
      this.popupSummaryLoading = false;
      this.popupSummaryError = false;
      return;
    }

    if ((this.popupSummaryRetryAfter[cacheKey] || 0) > Date.now()) {
      this.popupSummaryLoading = false;
      this.popupSummaryError = true;
      return;
    }

    if (this.popupSummaryLoading && this.popupSummaryRequestKey === cacheKey) {
      return;
    }

    this.popupSummarySub?.unsubscribe();
    this.popupSummaryRequestKey = cacheKey;
    this.popupSummaryLoading = true;
    this.popupSummaryError = false;

    this.popupSummarySub = this.liveReportService.profileDocument$
      .pipe(
        take(1),
        switchMap((document) => {
          const suffixes = this.liveReportService.getOverviewMetricTagSuffixes(vessel, document);
          const tags = this.buildPopupSummaryTags(prefix, suffixes);

          if (tags.length === 0) {
            return of({ document, response: [] });
          }

          return this.newHttp.getCurrentValues(tags, prefix).pipe(
            timeout(15_000),
            map((response: any) => ({ document, response })),
          );
        }),
        finalize(() => {
          if (this.popupSummaryRequestKey === cacheKey) {
            this.popupSummaryLoading = false;
            this.popupSummaryRequestKey = '';
          }
        }),
      )
      .subscribe({
        next: ({ document, response }) => {
          const summaryData = this.buildTagMapFromCurrentResponse(response, prefix);

          if (Object.keys(summaryData).length === 0) {
            this.popupSummaryRetryAfter[cacheKey] = Date.now() + this.popupSummaryFailureBackoffMs;
            this.popupSummaryError = true;
            return;
          }

          const mergedData = {
            ...this.getTagMap(vessel),
            ...summaryData,
          };
          const updatedAt = this.getNewestSummaryTimestamp(summaryData);
          const snapshot = this.liveReportService.buildSnapshot(
            vessel,
            mergedData,
            updatedAt,
            document,
          );

          this.popupSummaryCache[cacheKey] = {
            newData: summaryData,
            snapshot,
            fetchedAt: Date.now(),
          };
          delete this.popupSummaryRetryAfter[cacheKey];

          if (!this.selectedVessel || this.getSummaryCacheKey(this.selectedVessel) !== cacheKey) {
            return;
          }

          this.zone.run(() => {
            this.popupSnapshot = snapshot;
            this.popupSummaryError = false;
            this.selectedVessel = this.normalizePopupVessel({
              ...this.selectedVessel,
              newData: {
                ...this.getTagMap(this.selectedVessel),
                ...summaryData,
              },
            });
          });
        },
        error: (error: any) => {
          this.popupSummaryRetryAfter[cacheKey] = Date.now() + this.popupSummaryFailureBackoffMs;
          if (this.getSummaryCacheKey(this.selectedVessel) === cacheKey) {
            this.popupSummaryError = true;
          }
          console.warn('[MapsAllComponent] popup KPI load failed:', error);
        },
      });
  }

  private buildPopupSummaryTags(prefix: string, suffixes: string[]): any[] {
    const seen = new Set<string>();

    return (suffixes || [])
      .map((suffix) =>
        String(suffix || '')
          .trim()
          .replace(/_/g, '-'),
      )
      .filter((suffix) => suffix.length > 0)
      .map((suffix) => `${prefix}-${suffix}`)
      .filter((tagName) => {
        const normalized = this.normalizeKey(tagName);
        if (seen.has(normalized)) {
          return false;
        }
        seen.add(normalized);
        return true;
      })
      .map((tagName) => ({
        name: this.toShortTagName(tagName),
        tagName,
        cal: false,
      }));
  }

  private getNewestSummaryTimestamp(data: Record<string, any>): Date | null {
    let newest = 0;

    Object.values(data || {}).forEach((item: any) => {
      const raw = item?.timestamp || item?.dateTime || item?.DateTime || item?.TimeStamp;
      if (!raw) {
        return;
      }

      const time = new Date(raw).getTime();
      if (Number.isFinite(time) && time > newest) {
        newest = time;
      }
    });

    return newest > 0 ? new Date(newest) : null;
  }

  getPopupMetricValue(key: string): string {
    const metric = this.popupSnapshot?.metrics?.find((item) => item.key === key);
    if (metric) {
      return metric.value;
    }

    const vessel = this.selectedVessel;
    if (!vessel) {
      return '—';
    }

    switch (key) {
      case 'fuel': {
        const direct = this.toCleanNumber(
          this.getFirstTagValue(vessel, ['VES_CONS_TODAY', 'VES_FUEL_CONS_TODAY']),
        );
        return direct === null
          ? '—'
          : direct.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      }
      case 'distance': {
        const value = this.toCleanNumber(
          this.getFirstTagValue(vessel, [
            'VES_GPS_DIS_TODAY',
            'VES_DISTANCE_TODAY',
            'VES_DISTANCE',
          ]) ?? this.getDirectValue(vessel, ['distance', 'distanceToday']),
        );
        return value === null ? '—' : value.toFixed(2);
      }
      case 'speed': {
        const value = this.toCleanNumber(
          this.getFirstTagValue(vessel, ['VES_GPS_SPEED', 'GPS_SPEED']) ??
            this.getDirectValue(vessel, ['speed']),
        );
        return value === null ? '—' : value.toFixed(2);
      }
      case 'average': {
        const value = this.toCleanNumber(
          this.getFirstTagValue(vessel, ['VES_GPS_SPEED_AVG', 'GPS_SPEED_AVG']),
        );
        return value === null ? '—' : value.toFixed(2);
      }
      case 'maximum': {
        const value = this.toCleanNumber(
          this.getFirstTagValue(vessel, ['VES_GPS_SPEED_MAX', 'GPS_SPEED_MAX']),
        );
        return value === null ? '—' : value.toFixed(2);
      }
      default:
        return '—';
    }
  }

  private buildTagMapFromCurrentResponse(response: any, prefix: string): Record<string, any> {
    const map: Record<string, any> = {};
    const rows = this.flattenCurrentResponse(response);

    rows.forEach((item: any) => {
      const tagName = this.getCurrentResponseTagName(item);

      if (!tagName) {
        return;
      }

      const shortName = this.toShortTagName(tagName);
      const value =
        item?.Value ??
        item?.value ??
        item?.IValue ??
        item?.ivalue ??
        item?.iValue ??
        item?.ActualValue ??
        item?.actualValue ??
        item?.CurrentValue ??
        item?.currentValue ??
        item?.Val ??
        item?.val ??
        item?.Data ??
        item?.data;

      const timestamp =
        item?.TimeStamp ||
        item?.timestamp ||
        item?.DateTime ||
        item?.dateTime ||
        item?.timeStamp ||
        item?.time;

      const tagValue = {
        value,
        timestamp,
        tagName,
      };

      this.addTagAlias(map, tagName, tagValue);
      this.addTagAlias(map, shortName, tagValue);
      this.addTagAlias(map, tagName.replace(`${prefix}-`, '').replace(/-/g, '_'), tagValue);
    });

    return map;
  }

  private flattenCurrentResponse(response: any): any[] {
    if (Array.isArray(response)) {
      return response;
    }

    const candidates = [
      response?.data,
      response?.Data,
      response?.result,
      response?.Result,
      response?.results,
      response?.Results,
      response?.items,
      response?.Items,
      response?.rows,
      response?.Rows,
    ];

    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        return candidate;
      }
    }

    if (response && typeof response === 'object') {
      return Object.keys(response).map((key) => {
        const value = response[key];

        if (value && typeof value === 'object') {
          return {
            Name: key,
            ...value,
          };
        }

        return {
          Name: key,
          Value: value,
        };
      });
    }

    return [];
  }

  private getCurrentResponseTagName(item: any): string {
    return String(
      item?.Name ||
        item?.name ||
        item?.TagName ||
        item?.tagName ||
        item?.tagname ||
        item?.Tag ||
        item?.tag ||
        item?.FullName ||
        item?.fullName ||
        item?.fulltagname ||
        item?.FullTagName ||
        item?.Key ||
        item?.key ||
        '',
    );
  }

  private getBackendPrefix(vessel: any): string {
    const prefix = String(
      vessel?.prefix ||
        vessel?.fv?.prefix ||
        vessel?.fvInfo?.prefix ||
        vessel?.id ||
        vessel?.fv?.id ||
        vessel?.fvInfo?.id ||
        '',
    ).trim();

    if (prefix) {
      return prefix;
    }

    return this.nameToPrefix(this.getVesselName(vessel));
  }

  private getSummaryCacheKey(vessel: any): string {
    return this.normalizeKey(
      this.getBackendPrefix(vessel) || this.getVesselKey(vessel) || this.getVesselName(vessel),
    );
  }

  getLatValue(vessel: any): any {
    return (
      this.getFirstTagValue(vessel, ['VES_GPS_LAT', 'GPS_LAT', 'LAT', 'LATITUDE']) ??
      this.getDirectValue(vessel, ['lat', 'latitude', 'lattitude'])
    );
  }

  getLngValue(vessel: any): any {
    return (
      this.getFirstTagValue(vessel, [
        'VES_GPS_LONG',
        'VES_GPS_LNG',
        'GPS_LONG',
        'GPS_LNG',
        'LNG',
        'LONG',
        'LONGITUDE',
      ]) ?? this.getDirectValue(vessel, ['lng', 'long', 'longitude', 'longtitude'])
    );
  }

  getLatestTimestamp(vessel: any): any {
    return (
      this.getFirstTagTimestamp(vessel, [
        'VES_GPS_LAT',
        'VES_GPS_LONG',
        'VES_GPS_LNG',
        'GPS_LAT',
        'GPS_LONG',
        'GPS_LNG',
        'LAT',
        'LONG',
        'LNG',
      ]) ||
      this.getFirstTagTimestamp(vessel, [
        'VES_GPS_SPEED',
        'VES_GPS_SOG',
        'GPS_SPEED',
        'SPEED',
        'SOG',
      ]) ||
      this.getDirectValue(vessel, [
        'timestamp',
        'lastUpdate',
        'updatedAt',
        'lastSeenAt',
        'dateTime',
        'DateTime',
      ])
    );
  }

  getFirstTagValue(vessel: any, names: string[]): any {
    const newData = this.getTagMap(vessel);

    for (const name of names) {
      const tag = this.findTag(newData, name);
      const value =
        tag?.value ??
        tag?.Value ??
        tag?.ivalue ??
        tag?.IValue ??
        tag?.iValue ??
        tag?.actualValue ??
        tag?.ActualValue ??
        tag?.currentValue ??
        tag?.CurrentValue ??
        tag?.val ??
        tag?.Val;

      if (this.hasValue(value)) {
        return value;
      }
    }

    return undefined;
  }

  getFirstTagTimestamp(vessel: any, names: string[]): any {
    const newData = this.getTagMap(vessel);

    for (const name of names) {
      const tag = this.findTag(newData, name);
      const value =
        tag?.timestamp ||
        tag?.dateTime ||
        tag?.DateTime ||
        tag?.TimeStamp ||
        tag?.timeStamp ||
        tag?.time;

      if (this.hasValue(value)) {
        return value;
      }
    }

    return undefined;
  }

  getObjectValue(source: any, path: string): any {
    if (!source || !path) {
      return undefined;
    }

    return path.split('.').reduce((obj: any, key: string) => obj?.[key], source);
  }

  hasValue(value: any): boolean {
    return value !== undefined && value !== null && value !== '';
  }

  private buildTagMap(datas: any[]): Record<string, any> {
    const map: Record<string, any> = {};

    if (!Array.isArray(datas)) {
      return map;
    }

    datas.forEach((data: any) => {
      const name = data?.name || data?.Name || data?.tagName || data?.TagName;
      const tagName = data?.tagName || data?.TagName || name;

      if (!name && !tagName) {
        return;
      }

      const tagValue = {
        value:
          data.value ??
          data.Value ??
          data.ivalue ??
          data.IValue ??
          data.iValue ??
          data.actualValue ??
          data.ActualValue ??
          data.currentValue ??
          data.CurrentValue ??
          data.val ??
          data.Val,
        timestamp:
          data.dateTime ||
          data.timestamp ||
          data.DateTime ||
          data.TimeStamp ||
          data.timeStamp ||
          data.time,
        tagName,
      };

      this.addTagAlias(map, name, tagValue);
      this.addTagAlias(map, tagName, tagValue);
      this.addTagAlias(map, this.toShortTagName(tagName), tagValue);
    });

    return map;
  }

  private getTagMap(vessel: any): Record<string, any> {
    const direct = {
      ...(vessel?.newData || {}),
      ...(vessel?.rawData || {}),
      ...(vessel?.fv?.newData || {}),
      ...(vessel?.fvInfo?.newData || {}),
    };

    const fromDatas = this.buildTagMap([
      ...(Array.isArray(vessel?.datas) ? vessel.datas : []),
      ...(Array.isArray(vessel?.fv?.datas) ? vessel.fv.datas : []),
      ...(Array.isArray(vessel?.fvInfo?.datas) ? vessel.fvInfo.datas : []),
    ]);

    const map: Record<string, any> = { ...fromDatas };

    Object.keys(direct).forEach((key) => {
      const value = direct[key];
      this.addTagAlias(map, key, value);
      this.addTagAlias(map, this.toShortTagName(value?.tagName || key), value);
    });

    return map;
  }

  private findTag(map: Record<string, any>, name: string): any {
    if (!map || !name) {
      return null;
    }

    const candidates = [
      name,
      name.toUpperCase(),
      name.toLowerCase(),
      name.replace(/-/g, '_'),
      name.replace(/_/g, '-'),
      this.toShortTagName(name),
    ];

    for (const candidate of candidates) {
      if (map[candidate]) {
        return map[candidate];
      }
    }

    const normalizedName = this.normalizeKey(name);
    const foundKey = Object.keys(map).find((key) => {
      const normalizedKey = this.normalizeKey(key);
      return normalizedKey === normalizedName || normalizedKey.endsWith(normalizedName);
    });

    return foundKey ? map[foundKey] : null;
  }

  private addTagAlias(map: Record<string, any>, key: any, value: any): void {
    if (!key) {
      return;
    }

    const text = String(key);
    map[text] = value;
    map[text.toUpperCase()] = value;
    map[text.toLowerCase()] = value;
    map[text.replace(/-/g, '_')] = value;
    map[text.replace(/_/g, '-')] = value;
  }

  private toShortTagName(fullName: any): string {
    const parts = String(fullName || '').split('-');

    if (parts.length > 1) {
      parts.shift();
    }

    return parts.join('-').replace(/-/g, '_');
  }

  private getAllNumericValues(
    vessel: any,
    tagNames: string[],
    directKeys: string[] = [],
  ): number[] {
    const values: number[] = [];
    const used = new Set<string>();
    const tagMap = this.getTagMap(vessel);

    tagNames.forEach((name) => {
      const tag = this.findTag(tagMap, name);
      const rawValue =
        tag?.value ??
        tag?.Value ??
        tag?.ivalue ??
        tag?.IValue ??
        tag?.iValue ??
        tag?.actualValue ??
        tag?.ActualValue ??
        tag?.currentValue ??
        tag?.CurrentValue ??
        tag?.val ??
        tag?.Val;

      const num = this.toCleanNumber(rawValue);
      const identity = `${name}:${num}`;

      if (num !== null && !used.has(identity)) {
        used.add(identity);
        values.push(num);
      }
    });

    directKeys.forEach((key) => {
      const num = this.toCleanNumber(this.getDirectValue(vessel, [key]));
      const identity = `${key}:${num}`;

      if (num !== null && !used.has(identity)) {
        used.add(identity);
        values.push(num);
      }
    });

    return values;
  }

  private getDirectValue(vessel: any, keys: string[]): any {
    const sources = [
      vessel,
      vessel?.fv,
      vessel?.fvInfo,
      vessel?.raw,
      vessel?.raw?.fv,
      vessel?.raw?.fvInfo,
    ];

    for (const source of sources) {
      if (!source) {
        continue;
      }

      for (const key of keys) {
        const value = source?.[key];

        if (this.hasValue(value)) {
          return value;
        }
      }
    }

    return undefined;
  }

  private normalizePopupVessel(vessel: any): any {
    if (!vessel) {
      return vessel;
    }

    const fv = vessel?.fv || vessel?.fvInfo || vessel;
    const cacheKey = this.getSummaryCacheKey(vessel);
    const cached = this.popupSummaryCache[cacheKey]?.newData || {};

    const mergedNewData = {
      ...this.getTagMap(vessel),
      ...cached,
    };

    const mergedVessel = {
      ...vessel,
      newData: mergedNewData,
    };

    return {
      ...mergedVessel,
      id: vessel?.id || fv?.id || fv?.prefix || fv?.name,
      prefix: vessel?.prefix || fv?.prefix || fv?.id || fv?.name,
      name: this.getVesselName(vessel),
      desc: this.getVesselType(vessel),
      img: this.getVesselImage(vessel),
      lat: this.getLatValue(mergedVessel),
      lng: this.getLngValue(mergedVessel),
      long: this.getLngValue(mergedVessel),
      speed: this.getSpeedText(mergedVessel),
      engineLoad: this.getEngineLoadText(mergedVessel),
      fuelConsumption: this.getFuelConsumptionText(mergedVessel),
      course: this.getCourseText(mergedVessel),
      distance: this.getDistanceText(mergedVessel),

      timestamp: this.getLatestTimestamp(vessel),
      newData: mergedNewData,
    };
  }

  private getVesselRouteId(vessel: any): string {
    return String(
      vessel?.prefix ||
        vessel?.id ||
        vessel?.fv?.prefix ||
        vessel?.fvInfo?.prefix ||
        vessel?.fv?.id ||
        vessel?.fvInfo?.id ||
        this.getVesselName(vessel),
    ).trim();
  }

  private nameToPrefix(name: string): string {
    return String(name || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  private normalizeKey(value: any): string {
    if (value === undefined || value === null) {
      return '';
    }

    return String(value).toLowerCase().replace(/\s+/g, '').replace(/_/g, '').replace(/-/g, '');
  }

  private toNumberOrNull(value: any): number | null {
    return this.toCleanNumber(value);
  }

  private toCleanNumber(value: any): number | null {
    if (value === undefined || value === null || value === '') {
      return null;
    }

    const rawValue =
      typeof value === 'object'
        ? (value?.value ??
          value?.Value ??
          value?.ivalue ??
          value?.IValue ??
          value?.iValue ??
          value?.val ??
          value?.Val)
        : value;

    if (rawValue === undefined || rawValue === null || rawValue === '') {
      return null;
    }

    const num = Number.parseFloat(String(rawValue).replace(/,/g, ''));

    if (!Number.isFinite(num)) {
      return null;
    }

    if (num === 999999 || num === -999999) {
      return 0;
    }

    return num;
  }

  private formatNumber(value: any, digit: number): string {
    const num = this.toNumberOrNull(value);
    return num === null ? '0' : num.toFixed(digit);
  }

  private truncateText(value: string, max: number): string {
    const text = String(value || '');
    return text.length > max ? text.slice(0, max - 1) + '…' : text;
  }

  private escapeSvgText(value: string): string {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }


}
