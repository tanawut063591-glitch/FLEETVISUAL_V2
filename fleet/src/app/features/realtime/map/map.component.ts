import {
  AfterViewInit,
  Component,
  ElementRef,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import * as L from 'leaflet';
import { createFleetMap, isMapCoordinate, svgMapIcon } from '../../../shared/map/fleet-map';
import { FleetVesselDataService, OverviewPayloadRow } from '../../../shared/services/fleet-vessel-data.service';
import { getVesselStatusFromTimestamp, toVesselStatusLabel, VesselOperationalStatus } from '../../../shared/utils/vessel-status.util';

interface VesselPin {
  key: string;
  name: string;
  position: L.LatLngTuple;
  status: VesselOperationalStatus;
}

interface RenderedPin {
  data: VesselPin;
  marker: L.Marker;
}

@Component({
  selector: 'app-map',
  standalone: false,
  templateUrl: './map.component.html',
  styleUrls: ['./map.component.css'],
})
export class MapComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() selectedVessel: any = null;

  @ViewChild('mapContainer', { static: true })
  mapContainer!: ElementRef<HTMLDivElement>;

  private map: L.Map | null = null;
  private renderedPin: RenderedPin | null = null;
  private rows: OverviewPayloadRow[] = [];
  private readonly destroy$ = new Subject<void>();
  private icon: L.Icon | null = null;
  private readonly defaultCenter: L.LatLngTuple = [9.5, 101];
  // Regional view: keep the surrounding coastline and province/city labels in view.
  private readonly defaultZoom = 6;
  private autoFrame = true;
  private hasFramed = false;
  private framing = false;
  private frameRequest: number | null = null;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private positionNotice: HTMLDivElement | null = null;

  constructor(private vesselData: FleetVesselDataService, private zone: NgZone) {}

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      this.map = createFleetMap(this.mapContainer.nativeElement, this.defaultCenter, this.defaultZoom, {
        // The Realtime workspace scrolls vertically; use map zoom controls instead.
        scrollWheelZoom: false,
      });
      this.map.on('dragstart zoomstart', this.onUserNavigation);
      this.map.on('resize', this.onResize);
      this.positionNotice = L.DomUtil.create('div', 'realtime-map-position-notice', this.mapContainer.nativeElement);
      this.positionNotice.setAttribute('role', 'status');
      this.positionNotice.hidden = true;
    });

    // The existing Sidebar subscription shares this observable (including its
    // permission-filtered vessel list and refresh timer). Do not start fleet polling again.
    this.vesselData.getSidebarVessels().pipe(takeUntil(this.destroy$)).subscribe((rows) => {
      this.rows = rows;
      this.renderSelectedPin();
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['selectedVessel'] || !this.map) return;
    const previous = changes['selectedVessel'].previousValue;
    if (this.vesselKey(previous) !== this.vesselKey(this.selectedVessel)) {
      this.autoFrame = true;
      this.hasFramed = false;
      this.map.closePopup();
    }
    this.renderSelectedPin();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
    this.frameRequest = null;
    if (this.resizeTimer !== null) clearTimeout(this.resizeTimer);
    this.resizeTimer = null;
    this.positionNotice?.remove();
    this.positionNotice = null;
    this.map?.remove();
    this.map = null;
    this.renderedPin = null;
    this.icon = null;
  }

  private vesselInfo(value: any): any {
    return value?.fvInfo || value?.fv || value?.vessel || value || {};
  }

  private normalize(value: unknown): string {
    return String(value ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private vesselKey(value: any): string {
    const fv = this.vesselInfo(value);
    return this.normalize(fv.prefix) || this.normalize(fv.id) || this.normalize(fv.name);
  }

  private isSelected(value: any): boolean {
    const selected = this.vesselInfo(this.selectedVessel);
    const vessel = this.vesselInfo(value);
    for (const field of ['prefix', 'id', 'name']) {
      const a = this.normalize(selected[field]);
      const b = this.normalize(vessel[field]);
      if (a && b) return a === b;
    }
    return false;
  }

  private toNumber(value: unknown): number | null {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (String(value).trim() === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  private buildSelectedPin(): VesselPin | null {
    // Use only the selected vessel from the permission-filtered Sidebar roster.
    // Never fall back to another vessel or to a previous selection's GPS.
    if (!this.vesselKey(this.selectedVessel)) return null;
    for (const row of this.rows) {
      if (!this.isSelected(row)) continue;
      const fv = this.vesselInfo(row);
      const key = this.vesselKey(fv);
      // The roster supplies a coherent latitude/longitude pair; the Sidebar
      // latitude tag is used for freshness only.
      const lat = this.toNumber(fv.lat);
      const lng = this.toNumber(fv.long ?? fv.lng);
      if (!key || lat === null || lng === null || !isMapCoordinate(lat, lng)) continue;
      return {
        key,
        name: String(fv.name || fv.prefix || 'Vessel'),
        position: [lat, lng],
        status: getVesselStatusFromTimestamp(row.newData?.['VES_GPS_LAT']?.timestamp || fv.timestamp),
      };
    }
    return null;
  }

  private renderSelectedPin(): void {
    const map = this.map;
    if (!map) return;
    const pin = this.buildSelectedPin();
    this.zone.runOutsideAngular(() => {
      // Remove the previous marker before adding a different vessel. At most
      // one marker may exist, including during rapid Sidebar selection changes.
      if (this.renderedPin && (!pin || this.renderedPin.data.key !== pin.key)) {
        this.renderedPin.marker.remove();
        this.renderedPin = null;
        this.hasFramed = false;
      }
      if (pin && !this.renderedPin) {
        const marker = L.marker(pin.position, {
          icon: this.getIcon(),
          title: pin.name,
          alt: pin.name,
        }).addTo(map);
        marker.bindTooltip(this.textNode(pin.name), { direction: 'top', offset: [0, -24] });
        marker.bindPopup(this.popupContent(pin), { maxWidth: 240 });
        this.renderedPin = { data: pin, marker };
      } else if (pin && this.renderedPin) {
        const { marker, data } = this.renderedPin;
        const moved = !marker.getLatLng().equals(pin.position);
        if (moved) marker.setLatLng(pin.position);
        if (data.name !== pin.name) {
          marker.options.title = pin.name;
          marker.options.alt = pin.name;
          marker.getElement()?.setAttribute('title', pin.name);
          marker.getElement()?.setAttribute('alt', pin.name);
          marker.setTooltipContent(this.textNode(pin.name));
        }
        if (moved || data.name !== pin.name || data.status !== pin.status) {
          marker.setPopupContent(this.popupContent(pin));
        }
        this.renderedPin.data = pin;
      }
      if (this.positionNotice) {
        const message = pin ? '' : this.vesselKey(this.selectedVessel)
          ? 'Selected vessel: no GPS position' : 'No vessel selected';
        this.positionNotice.textContent = message;
        this.positionNotice.hidden = !message;
      }
      if (!pin) {
        this.hasFramed = false;
        if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
        this.frameRequest = null;
      }
      if (pin && this.autoFrame && (!this.hasFramed || !map.getBounds().contains(pin.position))) {
        this.scheduleFit();
      }
    });
  }

  private getIcon(): L.Icon {
    // Restore the original Realtime blue position pin. Status remains in the popup.
    if (!this.icon) {
      this.icon = svgMapIcon('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40" viewBox="0 0 30 40"><path d="M15 1C7 1 1 7 1 15C1 25 15 39 15 39S29 25 29 15C29 7 23 1 15 1Z" fill="#2563eb" stroke="#fff" stroke-width="2"/><circle cx="15" cy="15" r="5" fill="#fff"/></svg>', [30, 40], [15, 39]);
    }
    return this.icon;
  }

  private textNode(text: string): HTMLElement {
    const element = document.createElement('span');
    element.textContent = text;
    return element;
  }

  private popupContent(pin: VesselPin): HTMLElement {
    const content = document.createElement('div');
    content.className = 'realtime-vessel-map-popup';
    const name = document.createElement('strong');
    name.textContent = pin.name;
    const status = document.createElement('div');
    status.textContent = toVesselStatusLabel(pin.status);
    status.dataset['status'] = pin.status;
    const coordinates = document.createElement('div');
    coordinates.textContent = `${pin.position[0].toFixed(5)}, ${pin.position[1].toFixed(5)}`;
    content.append(name, status, coordinates);
    if (pin.status !== 'online') content.append(this.textNode('Last known position'));
    return content;
  }

  private readonly onUserNavigation = (): void => {
    if (!this.framing) this.autoFrame = false;
  };

  private readonly onResize = (): void => {
    if (!this.autoFrame) return;
    if (this.resizeTimer !== null) clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      if (this.autoFrame) this.scheduleFit();
    }, 120);
  };

  private scheduleFit(): void {
    if (this.frameRequest !== null) return;
    this.frameRequest = requestAnimationFrame(() => {
      this.frameRequest = null;
      if (this.autoFrame) this.fitSelectedVessel();
    });
  }

  private fitSelectedVessel(): void {
    const map = this.map;
    const pin = this.renderedPin?.data;
    if (!map || !pin || map.getSize().x <= 0 || map.getSize().y <= 0) return;
    this.framing = true;
    try {
      map.setView(pin.position, this.defaultZoom, { animate: false });
      this.hasFramed = true;
    } finally {
      this.framing = false;
    }
  }
}
