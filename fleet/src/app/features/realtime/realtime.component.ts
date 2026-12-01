import { normalizeTodaySummaryConfig } from '../../shared/models/settings.model';
import { getVesselImageSource, recoverVesselImage } from '../../shared/utils/vessel-image.util';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Store } from '@ngrx/store';
import { Observable, Subject, combineLatest, of } from 'rxjs';
import { catchError, distinctUntilChanged, map, shareReplay, startWith, takeUntil } from 'rxjs/operators';

import * as fvInfoReducer from '../../store/reducers/fv-info.reducer';
import * as fvInfoActions from '../../store/actions/fv-info.action';

import { FvRealtimeService } from '../../shared/services/fv-realtime.service';
import { AlertStateService } from '../../shared/services/alert-state.service';
import { AlertRecord } from '../../shared/models/alert.model';
import {
  getVesselStatusFromTimestamp,
  toVesselStatusLabel,
} from '../../shared/utils/vessel-status.util';

import { CardInfo, CardDetail } from './models/card-info.model';
import { CardConfiguration } from './card-config';
import { canonicalEnginePrefix, canonicalShaftPrefix, normalizeLegacyEngineCards, suggestedEngineGridColumns, engineSlot } from './config/engine-layout.config';
import { motorRpmValue, selectMotorSpeed } from './config/engine-telemetry.config';
import { SettingsDataService } from '../../shared/services/settings-data.service';
import { EngineProfileService } from '../../shared/services/engine-profile.service';
import { RealtimeEngineResolverService } from './services/engine-telemetry-resolver.service';
import { VesselSettingsRecord } from '../../shared/models/settings.model';
import { hasRealtimeEquipmentAlarm, hasRealtimeTagAlarm } from './realtime-alarm.util';

interface RealtimeAlertContext {
  readonly alerts: readonly AlertRecord[];
  readonly count: number;
}

@Component({
  selector: 'app-realtime',
  standalone: false,
  templateUrl: './realtime.component.html',
  styleUrls: ['./realtime.component.css'],
})
export class RealtimeComponent implements OnInit, OnDestroy {
  data$!: Observable<Record<string, any>>;
  activeVessel$!: Observable<any>;
  selectedVesselAlerts$!: Observable<readonly AlertRecord[]>;
  selectedVesselAlarmCount$!: Observable<number>;
  selectedVesselAlertContext$!: Observable<RealtimeAlertContext>;

  todaySummary = normalizeTodaySummaryConfig(undefined);
  get hasTodaySummary(): boolean { return Object.values(this.todaySummary).some(Boolean); }
  cardInfos: CardInfo[] = [];
  prefixName = '';
  /** Null means the untouched legacy vessel layout. */
  private assignedCardDetails: CardDetail[] | null = null;
  private lastResolverWarning = '';
  private cachedLegacyPrefix = '';
  private cachedAssignedCards: CardDetail[] | null = null;
  private cachedEngineCards: CardDetail[] = [];

  private destroy$ = new Subject<void>();

  constructor(
    private store: Store<any>,
    private route: ActivatedRoute,
    private fvRealtimeService: FvRealtimeService,
    private alertState: AlertStateService,
    private settingsData: SettingsDataService,
    private engineProfileService: EngineProfileService,
    private engineResolver: RealtimeEngineResolverService,
  ) {
    this.cardInfos = new CardConfiguration().getConfig();
  }

  ngOnInit(): void {
    const sourceData$ = combineLatest([
      this.store.select(fvInfoReducer.getFvRealtimeData),
      this.fvRealtimeService.currentData$,
    ]).pipe(
      map(([storeData, liveData]) => {
        const normalizedLiveData = this.normalizeRealtimeData(liveData);
        const normalizedStoreData = this.normalizeRealtimeData(storeData);

        return Object.keys(normalizedLiveData).length > 0
          ? normalizedLiveData
          : normalizedStoreData;
      }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    this.activeVessel$ = combineLatest([
      this.store.select(fvInfoReducer.getFvInfosActive),
      this.fvRealtimeService.activeVessel$,
    ]).pipe(
      map(
        ([storeActive, clickedActive]) =>
          clickedActive || storeActive || this.getStoredRealtimeVessel(),
      ),
      distinctUntilChanged(
        (prev, curr) => this.getVesselIdentity(prev) === this.getVesselIdentity(curr),
      ),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    
    // Realtime keeps its original engine-card HTML and up to six logical card positions. For vessels that
    // explicitly enable Engine Profiles in Settings, resolve only the card
    // positions and semantic telemetry aliases. Unconfigured vessels stay legacy.
    this.data$ = combineLatest([
      sourceData$,
      this.activeVessel$,
      this.settingsData.getVessels().pipe(startWith([] as VesselSettingsRecord[]), catchError(() => of([] as VesselSettingsRecord[]))),
      this.engineProfileService.getProfiles().pipe(startWith([]), catchError(() => of([]))),
    ]).pipe(
      map(([raw, active, vessels, profiles]) => {
        this.assignedCardDetails = null;
        const identity = this.getActiveVesselInfo(active);
        const normalized = (value: unknown) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        const id = normalized(identity?.id);
        const prefix = normalized(identity?.prefix);
        const vessel = vessels.find((row) =>
          (!!id && normalized(row.id) === id) || (!!prefix && normalized(row.prefix) === prefix),
        );
        this.todaySummary = normalizeTodaySummaryConfig(vessel?.todaySummary);
        if (!vessel) return raw;
        const resolved = this.engineResolver.resolve(vessel, profiles, raw);
        if (!resolved) return raw;
        // Invalid or still-loading profiles must not replace a working legacy view with blanks.
        if (resolved.cards.length === 0 && resolved.warnings.length) {
          this.lastResolverWarning = resolved.warnings.slice(0, 4).join('; ');
          return raw;
        }
        this.assignedCardDetails = resolved.cards;
        // A missing telemetry tag is a configuration warning, not a reason to
        // replace the real sensor value with an invented zero.
        const warning = resolved.warnings.slice(0, 4).join('; ');
        if (warning && warning !== this.lastResolverWarning) {
          console.warn('[Fleet Realtime Engine Config]', warning);
        }
        this.lastResolverWarning = warning;
        return resolved.telemetry;
      }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    this.selectedVesselAlerts$ = combineLatest([
      this.activeVessel$,
      this.alertState.activeAlerts$,
    ]).pipe(
      map(([vessel, alerts]) => this.getActiveAlertsForVessel(alerts, vessel)),
      distinctUntilChanged((previous, current) => this.isSameAlertSnapshot(previous, current)),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    this.selectedVesselAlarmCount$ = this.selectedVesselAlerts$.pipe(
      map((alerts) => alerts.length),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    this.selectedVesselAlertContext$ = this.selectedVesselAlerts$.pipe(
      map((alerts) => ({ alerts, count: alerts.length })),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    this.syncActiveVesselFromRoute();
    this.activateStoredVessel();
    this.watchSelectedVesselForLiveUpdate();
    this.watchRealtimePrefix();
  }

  private getActiveAlertsForVessel(
    alerts: readonly AlertRecord[] | null | undefined,
    activeVessel: any,
  ): readonly AlertRecord[] {
    if (!Array.isArray(alerts) || alerts.length === 0 || !activeVessel) {
      return [];
    }

    const vesselKeys = this.collectVesselAlarmKeys(activeVessel);
    if (vesselKeys.size === 0) {
      return [];
    }

    return alerts.filter((alert) => {
      if (!alert || alert.state === 'resolved') {
        return false;
      }

      const alertKeys = this.collectAlertVesselKeys(alert);
      return Array.from(alertKeys).some((key) => vesselKeys.has(key));
    });
  }

  private isSameAlertSnapshot(
    previous: readonly AlertRecord[],
    current: readonly AlertRecord[],
  ): boolean {
    if (previous === current) {
      return true;
    }

    if (previous.length !== current.length) {
      return false;
    }

    return previous.every((alert, index) => {
      const next = current[index];
      return (
        alert.id === next.id &&
        alert.state === next.state &&
        alert.severity === next.severity &&
        alert.value === next.value &&
        alert.occurredAt === next.occurredAt
      );
    });
  }

  hasRealtimeAlarm(alerts: readonly AlertRecord[], ...tagNames: string[]): boolean {
    return hasRealtimeTagAlarm(alerts, ...tagNames);
  }

  hasCardAlarm(
    alerts: readonly AlertRecord[],
    row: number,
    col: number,
    cardType: string,
  ): boolean {
    return hasRealtimeEquipmentAlarm(alerts, ...this.getCardAlarmEquipmentKeys(row, col, cardType));
  }

  private getCardAlarmEquipmentKeys(row: number, col: number, _cardType: string): string[] {
    const card = this.findCardAt(row, col);
    if (!card) return [];
    const prefix = this.getEngineCardPrefix(card);
    const shaft = this.getEngineCardShaftPrefix(card);
    return [prefix, shaft].filter((value) => value.length > 0);
  }

  private collectVesselAlarmKeys(vessel: any): Set<string> {
    const values: unknown[] = [];
    const sources = [vessel, vessel?.fv, vessel?.fvInfo];

    for (const source of sources) {
      if (!source) continue;

      values.push(
        source.id,
        source._id,
        source.vesselId,
        source.VesselID,
        source.shipId,
        source.ShipID,
        source.prefix,
        source.Prefix,
        source.code,
        source.Code,
        source.name,
        source.Name,
        source.vesselName,
        source.VesselName,
        source.shipName,
        source.ShipName,
      );
    }

    return this.toNormalizedAlarmKeys(values);
  }

  private collectAlertVesselKeys(alert: AlertRecord): Set<string> {
    const raw =
      alert.raw && typeof alert.raw === 'object' ? (alert.raw as Record<string, any>) : {};
    const tagPrefix = String(alert.tagName || '').split('-')[0];

    return this.toNormalizedAlarmKeys([
      alert.vesselId,
      alert.vesselName,
      tagPrefix,
      raw['VesselID'],
      raw['vesselId'],
      raw['ShipID'],
      raw['shipId'],
      raw['Prefix'],
      raw['prefix'],
      raw['VesselName'],
      raw['vesselName'],
      raw['ShipName'],
      raw['shipName'],
      raw['PointSource'],
      raw['pointSource'],
    ]);
  }

  private toNormalizedAlarmKeys(values: unknown[]): Set<string> {
    return new Set(
      values
        .map((value) => this.normalizeAlarmVesselKey(value))
        .filter((value) => value.length > 0),
    );
  }

  private normalizeAlarmVesselKey(value: unknown): string {
    return String(value ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  private activateStoredVessel(): void {
    const stored = this.getStoredRealtimeVessel();

    if (!stored) {
      return;
    }

    setTimeout(() => {
      this.fvRealtimeService.setActiveVessel(stored);
    }, 80);
  }

  private watchSelectedVesselForLiveUpdate(): void {
    this.activeVessel$
      .pipe(
        distinctUntilChanged(
          (prev, curr) => this.getVesselIdentity(prev) === this.getVesselIdentity(curr),
        ),
        takeUntil(this.destroy$),
      )
      .subscribe((vessel) => {
        if (!vessel) {
          return;
        }

        this.fvRealtimeService.setActiveVessel(vessel);
      });
  }

  private syncActiveVesselFromRoute(): void {
    const routeId$ = this.route.paramMap.pipe(
      map((params) => (params.get('id') || '').trim()),
      distinctUntilChanged(),
    );

    const vessels$ = this.store.select(fvInfoReducer.getFvInfos);

    combineLatest([routeId$, vessels$])
      .pipe(takeUntil(this.destroy$))
      .subscribe(([id, vessels]) => {
        if (!id || !Array.isArray(vessels) || vessels.length === 0) {
          return;
        }

        const match = vessels.find((item: any) => {
          const fv = this.getActiveVesselInfo(item);

          return (
            String(fv?.prefix || '').toLowerCase() === id.toLowerCase() ||
            String(fv?.name || '').toLowerCase() === id.toLowerCase() ||
            String(fv?.id || '').toLowerCase() === id.toLowerCase()
          );
        });

        if (match) {
          this.store.dispatch(new fvInfoActions.SetFvActive(match));
        }
      });
  }

  private watchRealtimePrefix(): void {
    this.data$.pipe(takeUntil(this.destroy$)).subscribe((data) => {
      if (!data) {
        return;
      }

      const tag = this.getTag(data, 'VES_GPS_SPEED');

      if (tag && tag.tagName) {
        this.prefixName = String(tag.tagName).split('-')[0] || '';
      }
    });
  }

  /** One renderer loop, no six hard-coded copies of the machinery HTML. */
  getVisibleEngineCards(tag: any): CardDetail[] {
    if (this.assignedCardDetails !== null) {
      if (this.cachedAssignedCards !== this.assignedCardDetails) {
        this.cachedAssignedCards = this.assignedCardDetails;
        this.cachedEngineCards = normalizeLegacyEngineCards(this.assignedCardDetails);
      }
      return this.cachedEngineCards;
    }
    const rawName = String(tag?.tagName || '');
    if (this.cachedAssignedCards !== null || this.cachedLegacyPrefix !== rawName) {
      this.cachedAssignedCards = null;
      this.cachedLegacyPrefix = rawName;
      const info = this.cardInfos.find((item) => rawName.startsWith(item.prefix));
      this.cachedEngineCards = normalizeLegacyEngineCards(info?.details || []);
    }
    return this.cachedEngineCards;
  }

  trackEngineCard(_index: number, card: CardDetail): string {
    return `${card.row}:${card.col}:${card.title}`;
  }

  getEngineGridColumns(tag: any): number {
    const cards = this.getVisibleEngineCards(tag);
    if (this.assignedCardDetails !== null && cards.length === 1 && engineSlot(cards[0].row, cards[0].col)) return 2;
    return suggestedEngineGridColumns(cards);
  }

  hasConfiguredEngineGrid(tag: any): boolean {
    return this.assignedCardDetails !== null && this.getEngineGridColumns(tag) === 2;
  }

  /** Read the canonical card data key, independent from its visual row/col. */
  getEngineCardValue(data: Record<string, any>, card: CardDetail, suffix: string): any {
    const prefix = this.getEngineCardPrefix(card);
    if (!prefix) return null;
    const key = `${prefix}_${suffix}`;
    return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
  }

  getEngineCardSpeed(data: Record<string, any>, card: CardDetail): any {
    if (card.type === 'MOTOR') return this.getMotorRealtimeSpeedForCard(data, card);
    return this.getEngineCardValue(data, card, 'SPD_CALC')
      ?? this.getEngineCardValue(data, card, 'SPD');
  }

  getEngineCardShaftSpeed(data: Record<string, any>, card: CardDetail): any {
    const shaft = this.getEngineCardShaftPrefix(card);
    return shaft ? data[`${shaft}_SPD_CALC`] ?? data[`${shaft}_SPD`] ?? null : null;
  }

  private getEngineCardPrefix(card: CardDetail): string {
    const key = String(card.telemetryKeyPrefix || '').trim().toUpperCase();
    return key || canonicalEnginePrefix(card.type, card.title);
  }

  private getEngineCardShaftPrefix(card: CardDetail): string {
    const shaft = String(card.shaftTelemetryPrefix || '').trim().toUpperCase();
    return shaft || canonicalShaftPrefix(this.getEngineCardPrefix(card));
  }

  /** Port / Starboard Motor identity never depends on its screen coordinates. */
  getMotorRealtimeSpeedForCard(data: Record<string, any>, card: CardDetail): any {
    const prefix = this.getEngineCardPrefix(card);
    if (!prefix) return null;
    // SC WINTER uses A09-PPS-SPD / A09-SPS-SPD; these are normalized to
    // PPS_SPD / SPS_SPD by the realtime service. Do not let _CALC override zero.
    const raw = data[`${prefix}_SPD`];
    const calculated = data[`${prefix}_SPD_CALC`];
    const vesselTag = this.getTag(data, 'VES_GPS_SPEED');
    const sourceNames = [vesselTag?.tagName, raw?.tagName, calculated?.tagName];
    const isWinter = sourceNames.some((name) => /^(?:A09|SC[-_ ]?WINTER)(?:[-_]|$)/i.test(String(name ?? '')))
      || (!sourceNames.some(Boolean) && /^(?:A09|SC[-_ ]?WINTER)$/i.test(this.prefixName));
    // Other vessels retain their established calculated-first priority, with the same corruption guard.
    return selectMotorSpeed(raw, calculated, isWinter);
  }

  private findCardAt(row: number, col: number): CardDetail | null {
    const fromSettings = this.assignedCardDetails;
    if (fromSettings !== null) {
      return fromSettings.find((card) => card.row === row && card.col === col) || null;
    }
    return this.cachedEngineCards.find((card) => card.row === row && card.col === col) || null;
  }

  getCardOperatingStateForCard(card: CardDetail, data: Record<string, any>): 'running' | 'stopped' | null {
    const type = String(card.type || '').toUpperCase();
    const prefix = this.getEngineCardPrefix(card);
    if (!prefix) return null; // Do not show RUNNING for the wrong physical unit.
    const normalized = this.normalizeRealtimeData(data);
    if (type === 'DG_NO_RPM' || type === 'DG_NO_RPM_VTOTAL') {
      return this.resolveBinaryStatusState(normalized, [`${prefix}_GEN_STATUS`, `${prefix}_ECM_STATUS`])
        || this.resolveRuntimeState(normalized, [
          `${prefix}_GEN_LOAD_KW`, `${prefix}_GEN_LOAD`, `${prefix}_CONS_RATE`, `${prefix}_FIN_RATE`,
        ]);
    }
    if (type === 'MOTOR') {
      const rpm = motorRpmValue(this.getMotorRealtimeSpeedForCard(normalized, card));
      return rpm === null ? null : Math.abs(rpm) > 0.0001 ? 'running' : 'stopped';
    }
    const speedKeys = [`${prefix}_SPD_CALC`, `${prefix}_SPD`];
    if (type === 'ME1') {
      const shaft = this.getEngineCardShaftPrefix(card);
      if (shaft) speedKeys.push(`${shaft}_SPD_CALC`, `${shaft}_SPD`);
    }
    return this.resolveRuntimeState(normalized, speedKeys);
  }

  private resolveRuntimeState(
    data: Record<string, any>,
    tagNames: readonly string[],
  ): 'running' | 'stopped' | null {
    const values = tagNames
      .map((tagName) => this.getFiniteRealtimeTagValue(data, tagName))
      .filter((value): value is number => value !== null);

    if (values.length === 0) {
      return null;
    }

    return values.some((value) => Math.abs(value) > 0.0001) ? 'running' : 'stopped';
  }

  private resolveBinaryStatusState(
    data: Record<string, any>,
    tagNames: readonly string[],
  ): 'running' | 'stopped' | null {
    const values = tagNames
      .map((tagName) => this.getFiniteRealtimeTagValue(data, tagName))
      .filter((value): value is number => value !== null);

    if (values.length === 0) {
      return null;
    }

    return values.some((value) => value === 1) ? 'running' : 'stopped';
  }

  private getFiniteRealtimeTagValue(data: Record<string, any>, tagName: string): number | null {
    const raw = this.getTagValue(data, tagName);

    if (raw === null || raw === undefined || raw === '') {
      return null;
    }

    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  getActiveVesselInfo(active: any): any {
    if (!active) {
      return null;
    }

    if (active.fvInfo) {
      return active.fvInfo;
    }

    if (active.fv) {
      return active.fv;
    }

    return active;
  }

  getRealtimeVesselName(active: any): string {
    const fv = this.getActiveVesselInfo(active);

    if (fv && fv.name) {
      return fv.name;
    }

    if (this.prefixName) {
      return this.prefixName;
    }

    return 'Selected Vessel';
  }

  getRealtimeVesselType(active: any): string {
    const fv = this.getActiveVesselInfo(active);

    if (fv && fv.desc) {
      return fv.desc;
    }

    if (fv && fv.description) {
      return fv.description;
    }

    return 'AHTS';
  }

  getRealtimeVesselPrefix(active: any): string {
    const fv = this.getActiveVesselInfo(active);

    if (fv && fv.prefix) {
      return fv.prefix;
    }

    return this.prefixName || '-';
  }

  getRealtimeVesselImage(active: any): string {
    const fv = this.getActiveVesselInfo(active);
    return getVesselImageSource({ ...active, fvInfo: fv }, fv?.img || fv?.image);
  }

  getRealtimeLat(active: any, rtData: any): string | number | null {
    const fv = this.getActiveVesselInfo(active);
    const data = this.normalizeRealtimeData(rtData);

    return (
      fv?.lat ??
      fv?.latitude ??
      fv?.lattitude ??
      this.getTagValue(data, 'VES_GPS_LAT') ??
      this.getTagValue(data, 'GPS_LAT') ??
      null
    );
  }

  getRealtimeLng(active: any, rtData: any): string | number | null {
    const fv = this.getActiveVesselInfo(active);
    const data = this.normalizeRealtimeData(rtData);

    return (
      fv?.long ??
      fv?.lng ??
      fv?.longitude ??
      fv?.longtitude ??
      this.getTagValue(data, 'VES_GPS_LONG') ??
      this.getTagValue(data, 'VES_GPS_LNG') ??
      this.getTagValue(data, 'GPS_LONG') ??
      this.getTagValue(data, 'GPS_LNG') ??
      null
    );
  }

  getRealtimeCoordinate(active: any, rtData: any): string {
    const fv = this.getActiveVesselInfo(active);
    const data = this.normalizeRealtimeData(rtData);

    const lat =
      fv?.lat ??
      fv?.latitude ??
      fv?.lattitude ??
      this.getTagValue(data, 'VES_GPS_LAT') ??
      this.getTagValue(data, 'GPS_LAT');

    const lng =
      fv?.long ??
      fv?.lng ??
      fv?.longitude ??
      fv?.longtitude ??
      this.getTagValue(data, 'VES_GPS_LONG') ??
      this.getTagValue(data, 'VES_GPS_LNG') ??
      this.getTagValue(data, 'GPS_LONG') ??
      this.getTagValue(data, 'GPS_LNG');

    if (
      lat === null ||
      lat === undefined ||
      lat === '' ||
      lng === null ||
      lng === undefined ||
      lng === ''
    ) {
      return '-';
    }

    const latitude = Number(lat);
    const longitude = Number(lng);

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return '-';
    }

    return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`;
  }

  getRealtimeStatus(active: any): string {
    const fv = this.getActiveVesselInfo(active);
    const status = getVesselStatusFromTimestamp(fv?.timestamp);
    return status === 'nodata' ? 'Offline' : toVesselStatusLabel(status);
  }

  getRealtimeStatusClass(active: any): string {
    const status = this.getRealtimeStatus(active);

    if (status === 'Offline') {
      return 'offline';
    }

    if (status === 'Idle') {
      return 'idle';
    }

    return 'online';
  }

  getRealtimeLastUpdate(active: any, rtData: any): string {
    const fv = this.getActiveVesselInfo(active);
    const data = this.normalizeRealtimeData(rtData);

    const timestamp =
      this.getTagTimestamp(data, 'VES_GPS_SPEED') ||
      this.getTagTimestamp(data, 'VES_GPS_LAT') ||
      this.getTagTimestamp(data, 'VES_GPS_LONG') ||
      fv?.timestamp;

    if (!timestamp) {
      return '-';
    }

    return this.formatDate(timestamp);
  }

  getRealtimeValue(rtData: any, key: string, fallback: any = '0'): any {
    const data = this.normalizeRealtimeData(rtData);
    const value = this.getTagValue(data, key);

    if (value === null || value === undefined || value === '') {
      return fallback;
    }

    return value;
  }

  getRealtimeNumber(rtData: any, key: string, fallback = 0): string {
    const value = Number(this.getRealtimeValue(rtData, key, fallback));

    if (!Number.isFinite(value)) {
      return fallback.toFixed(2);
    }

    return value.toFixed(2);
  }

  getRealtimeDirection(rtData: any, key: string, fallback: string = '0.00'): string {
    const value = Number(this.getRealtimeValue(rtData, key, fallback));

    if (!Number.isFinite(value)) {
      const fallbackValue = Number(fallback);
      return Number.isFinite(fallbackValue) ? fallbackValue.toFixed(2) : '0.00';
    }

    return value.toFixed(2);
  }

  getRealtimeCoordinateNumber(rtData: any, key: string, fallback: string = '0.000000'): string {
    const value = Number(this.getRealtimeValue(rtData, key, fallback));

    if (!Number.isFinite(value)) {
      const fallbackValue = Number(fallback);
      return Number.isFinite(fallbackValue) ? fallbackValue.toFixed(6) : '0.000000';
    }

    return value.toFixed(6);
  }

  pad(value: number): string {
    return value < 10 ? `0${value}` : String(value);
  }

  onShipImageError(event: Event, activeVessel: any): void {
    recoverVesselImage(event, activeVessel);
  }

  getHour(timestamp: any): number {
    if (!timestamp) {
      return 1;
    }

    const dt = new Date(timestamp);

    if (Number.isNaN(dt.getTime())) {
      return 1;
    }

    const hour = dt.getHours() + dt.getMinutes() / 60;

    return hour > 0 ? hour : 1;
  }

  abs(data: any): any {
    return data !== undefined && data !== null ? data : null;
  }

  getAvg(data: any): any {
    if (data && data.tagName && data.value !== undefined) {
      const hours = this.getHour(data.timestamp);
      const value = Number(data.value) / hours;

      return {
        name: '',
        tagName: `${data.tagName}-AVG`,
        timestamp: new Date(),
        value: Number.isFinite(value) ? value.toFixed(2) : '0.00',
        cal: false,
      };
    }

    return {
      name: '',
      tagName: '-AVG',
      timestamp: new Date(),
      value: '0',
      cal: false,
    };
  }

  getSum(...datas: any[]): any {
    let total = 0;
    let tagName = '';

    if (datas && datas.length > 0) {
      datas.forEach((data) => {
        if (data && data.value !== undefined && data.value !== null) {
          tagName = data.tagName ? String(data.tagName) : '';
          const value = Number(data.value);

          if (Number.isFinite(value) && value > 0) {
            total += value;
          }
        }
      });
    }

    return {
      name: '',
      tagName,
      timestamp: new Date(),
      value: total.toFixed(2),
      cal: false,
    };
  }

  getSummarySpeedProgress(rtData: any): number {
    const current = Number(this.getRealtimeValue(rtData, 'VES_GPS_SPEED', 0));
    const maximum = Number(this.getRealtimeValue(rtData, 'VES_GPS_SPEED_MAX', 0));

    if (!Number.isFinite(current) || !Number.isFinite(maximum) || maximum <= 0) {
      return 0;
    }

    return Math.round(Math.min(100, Math.max(0, (current / maximum) * 100)));
  }

  getSummaryCourseCardinal(rtData: any): string {
    const heading = Number(this.getRealtimeValue(rtData, 'VES_GPS_HEAD', 0));

    if (!Number.isFinite(heading)) {
      return '--';
    }

    const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    const normalized = ((heading % 360) + 360) % 360;
    return directions[Math.round(normalized / 45) % directions.length];
  }

  getSummaryCurrentFuelRate(rtData: any): number {
    const keys = [
      'PME_CONS_RATE',
      'CME_CONS_RATE',
      'SME_CONS_RATE',
      'PAE_CONS_RATE',
      'CAE_CONS_RATE',
      'SAE_CONS_RATE',
      'DG1_CONS_RATE',
      'DG2_CONS_RATE',
      'DG3_CONS_RATE',
      'DG4_CONS_RATE',
    ];

    return keys.reduce((total, key) => {
      const value = Number(this.getRealtimeValue(rtData, key, 0));
      return Number.isFinite(value) && value > 0 ? total + value : total;
    }, 0);
  }

  getSummaryAverageFuelRate(rtData: any): number {
    const data = this.normalizeRealtimeData(rtData);
    const total = Number(this.getRealtimeValue(data, 'VES_CONS_TODAY', 0));
    const tag = this.getTag(data, 'VES_CONS_TODAY');
    const hours = this.getHour(tag?.timestamp || new Date());

    if (!Number.isFinite(total) || total < 0 || !Number.isFinite(hours) || hours <= 0) {
      return 0;
    }

    return total / hours;
  }

  getSummaryFuelState(rtData: any): 'efficient' | 'steady' | 'warning' | 'neutral' {
    const average = this.getSummaryAverageFuelRate(rtData);
    const current = this.getSummaryCurrentFuelRate(rtData);

    if (average <= 0 || current <= 0) {
      return 'neutral';
    }

    const variance = ((current - average) / average) * 100;

    if (variance <= -10) {
      return 'efficient';
    }

    if (variance >= 10) {
      return 'warning';
    }

    return 'steady';
  }

  getSummaryFuelStatusLabel(rtData: any): string {
    switch (this.getSummaryFuelState(rtData)) {
      case 'efficient':
        return 'Efficient';
      case 'warning':
        return 'Above average';
      case 'steady':
        return 'Stable';
      default:
        return 'Awaiting baseline';
    }
  }

  getSummaryFuelVarianceText(rtData: any): string {
    const average = this.getSummaryAverageFuelRate(rtData);
    const current = this.getSummaryCurrentFuelRate(rtData);

    if (average <= 0 || current <= 0) {
      return 'Waiting for a valid daily baseline';
    }

    const variance = ((current - average) / average) * 100;
    const amount = Math.abs(variance).toFixed(1);

    if (Math.abs(variance) < 1) {
      return 'Aligned with the daily average';
    }

    return variance < 0
      ? `${amount}% below the daily average`
      : `${amount}% above the daily average`;
  }

  private normalizeRealtimeData(data: any): Record<string, any> {
    if (!data) {
      return {};
    }

    if (Array.isArray(data)) {
      return this.arrayToTagMap(data);
    }

    if (data.data) {
      if (Array.isArray(data.data)) {
        return this.arrayToTagMap(data.data);
      }

      if (typeof data.data === 'object') {
        return data.data;
      }
    }

    if (typeof data === 'object') {
      return data;
    }

    return {};
  }

  private arrayToTagMap(items: any[]): Record<string, any> {
    const result: Record<string, any> = {};

    items.forEach((item) => {
      const name = item?.name || item?.tagName || item?.TagName || item?.Name;

      if (!name) {
        return;
      }

      const key = this.normalizeKey(name);

      result[key] = {
        ...item,
        name: key,
        tagName: item?.tagName || item?.Name || name,
        value: item?.value ?? item?.Value ?? item?.ivalue ?? item?.IValue,
        timestamp:
          item?.timestamp || item?.dateTime || item?.DateTime || item?.TimeStamp || item?.timeStamp,
      };
    });

    return result;
  }

  getCardSubtitle(type: string): string {
    switch (String(type || '').toUpperCase()) {
      case 'ME1':
        return 'Main engine';
      case 'AE1':
      case 'DG_RPM':
        return 'Aux / generator';
      case 'MOTOR':
        return 'Electric motor';
      case 'DG_NO_RPM':
      case 'DG_NO_RPM_VTOTAL':
        return 'Generator';
      default:
        return 'Telemetry';
    }
  }

  getCardIcon(type: string): string {
    switch (String(type || '').toUpperCase()) {
      case 'ME1':
        return 'fa-cogs';
      case 'MOTOR':
        return 'fa-circle-o-notch';
      case 'AE1':
      case 'DG_RPM':
        return 'fa-cog';
      default:
        return 'fa-bolt';
    }
  }

  getCardHeaderIconClass(type: string): string {
    switch (String(type || '').toUpperCase()) {
      case 'ME1':
        return 'dg-header-icon--main';
      case 'AE1':
      case 'DG_RPM':
        return 'dg-header-icon--aux';
      case 'MOTOR':
        return 'dg-header-icon--motor';
      case 'DG_NO_RPM':
      case 'DG_NO_RPM_VTOTAL':
        return 'dg-header-icon--generator';
      default:
        return 'dg-header-icon--telemetry';
    }
  }

  private getTag(data: Record<string, any>, key: string): any {
    if (!data || !key) {
      return null;
    }

    const target = this.normalizeKey(key);

    if (data[target]) {
      return data[target];
    }

    if (data[key]) {
      return data[key];
    }

    const foundKey = Object.keys(data).find((dataKey) => {
      const normalizedDataKey = this.normalizeKey(dataKey);
      const tag = data[dataKey];
      const normalizedTagName = this.normalizeKey(tag?.tagName || tag?.Name || '');

      return (
        normalizedDataKey === target ||
        normalizedTagName === target ||
        normalizedTagName.endsWith(`_${target}`) ||
        normalizedTagName.endsWith(`-${key}`)
      );
    });

    return foundKey ? data[foundKey] : null;
  }

  private getTagValue(data: Record<string, any>, key: string): any {
    const tag = this.getTag(data, key);

    if (!tag) {
      return null;
    }

    if (typeof tag !== 'object') {
      return tag;
    }

    return tag.value ?? tag.Value ?? tag.ivalue ?? tag.IValue ?? tag.val ?? null;
  }

  private getTagTimestamp(data: Record<string, any>, key: string): any {
    const tag = this.getTag(data, key);

    if (!tag || typeof tag !== 'object') {
      return null;
    }

    return tag.timestamp || tag.dateTime || tag.DateTime || tag.TimeStamp || tag.timeStamp || null;
  }

  private formatDate(value: any): string {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      return String(value);
    }

    return (
      this.pad(date.getDate()) +
      '/' +
      this.pad(date.getMonth() + 1) +
      '/' +
      date.getFullYear() +
      ' ' +
      this.pad(date.getHours()) +
      ':' +
      this.pad(date.getMinutes()) +
      ':' +
      this.pad(date.getSeconds())
    );
  }

  private normalizeKey(key: string): string {
    return String(key || '')
      .replace(/-/g, '_')
      .toUpperCase();
  }

  private getStoredRealtimeVessel(): any {
    try {
      const raw = localStorage.getItem('realtimeVessel') || localStorage.getItem('selectedVessel');

      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  private getVesselIdentity(vessel: any): string {
    const fv = this.getActiveVesselInfo(vessel);

    return String(fv?.prefix || fv?.id || fv?.name || '').toLowerCase();
  }


}
