import { historianMinuteCoverage, parseHistorianNumber, hasHistorianPeriodSamples, observedMonthlyReports } from '../../common/historian-coverage';
import { buildMonthlyDailySlots } from '../../common/monthly-day-slots';
import { Injectable } from '@angular/core';
import { Observable, forkJoin, from, of, throwError } from 'rxjs';
import { catchError, finalize, map, mergeMap, shareReplay, tap, toArray } from 'rxjs/operators';

import { NewHttpClientService } from '../../../../../shared/services/http-client1.service';
import { resetReportCacheForAuthChange, setBoundedReportCache } from '../../common/report-cache.util';
import { reportDayConcurrency, reportPeriodCacheTtlMs } from '../../common/report-load-policy';
import { OfficialPdfModeParityService } from '../../common/official-pdf-mode-parity.service';
import {
  LiveReportProfileDocument,
  LiveReportSnapshot,
} from '../../../models/live-report.model';
import {
  VesselModeHistoryConfig,
  VesselReportAdapter,
} from '../../common/vessel-report-adapter';
import {
  buildGpsPdfParityModeSummary,
  isCompletedDailyWindow,
} from '../../common/pdf-mode-parity';
import {
  SC_GLORY_1_MODE_HISTORIAN_TAG,
  SC_GLORY_1_REPORT_PROFILE,
} from './sc-glory-1-report.profile';

export interface ScGlory1EngineSummaryRow {
  key: 'port' | 'center' | 'starboard';
  label: string;
  averageRpm: number | null;
  maximumRpm: number | null;
  runningHours: number;
  fuelUsed: number;
}

export interface ScGlory1ShaftSummaryRow {
  key: 'port' | 'center' | 'starboard';
  label: string;
  averageRpm: number | null;
  maximumRpm: number | null;
  runningHours: number;
}

export interface ScGlory1AuxSummaryRow {
  key: 'port' | 'center' | 'starboard' | 'fourth';
  label: string;
  runningHours: number;
  fuelUsed: number;
  averageRpm?: number | null;
  maximumRpm?: number | null;
}

export interface ScGlory1UtilizationRow {
  label: string;
  port: number;
  center: number;
  starboard: number;
}

export interface ScGlory1ModeSummaryRow {
  key: string;
  label: string;
  fuelUsed: number;
  fuelPercent: number;
  runningHours: number;
  runningPercent: number;
  distanceNm: number;
  litresPerNm: number | null;
  litresPerHour: number | null;
}

export interface ScGlory1PassageSummary {
  mainEngines: ScGlory1EngineSummaryRow[];
  shafts: ScGlory1ShaftSummaryRow[];
  auxFuel: ScGlory1AuxSummaryRow[];
  mainEngineFuelTotal: number;
  auxiliaryFuelTotal: number;
  averageSpeed: number | null;
  distanceNm: number;
}

export interface ScGlory1TrackingPoint {
  timestamp: Date;
  latitude: number;
  longitude: number;
  speed: number | null;
  heading: number | null;
}

export interface ScGlory1TrackingSummary {
  begin: ScGlory1TrackingPoint | null;
  end: ScGlory1TrackingPoint | null;
  distanceNm: number;
  route: ScGlory1TrackingPoint[];
}

export interface ScGlory1HourlyRow {
  hour: number;
  active: boolean;
  distanceNm: number | null;
  speedKnots: number | null;
  mainFuel: number | null;
  auxFuel: number | null;
  portMainFuel: number | null;
  centerMainFuel: number | null;
  starboardMainFuel: number | null;
  portAuxFuel: number | null;
  starboardAuxFuel: number | null;
  portMainRunningHours: number | null;
  centerMainRunningHours: number | null;
  starboardMainRunningHours: number | null;
  portAuxRunningHours: number | null;
  starboardAuxRunningHours: number | null;
  portShaftRunningHours: number | null;
  centerShaftRunningHours: number | null;
  starboardShaftRunningHours: number | null;
  portShaftRpm: number | null;
  centerShaftRpm: number | null;
  starboardShaftRpm: number | null;
  totalFuel: number | null;
}

export interface ScGlory1SpeedPoint {
  timestamp: Date;
  speed: number;
}

export interface ScGlory1DailyUiReport {
  hasHistorianSamples?: boolean;
  periodStart: Date;
  periodEnd: Date;
  loadedAt: Date;
  coveragePercent: number;
  averageSpeed: number | null;
  maximumSpeed: number | null;
  engineSummary: ScGlory1EngineSummaryRow[];
  shaftSummary: ScGlory1ShaftSummaryRow[];
  auxSummary: ScGlory1AuxSummaryRow[];
  utilization: ScGlory1UtilizationRow[];
  mainEngineFuelTotal: number;
  auxiliaryFuelTotal: number;
  totalFuelUsed: number;
  modeSummary: ScGlory1ModeSummaryRow[];
  passageSummary: ScGlory1PassageSummary;
  tracking: ScGlory1TrackingSummary;
  hourly: ScGlory1HourlyRow[];
  speedSeries: ScGlory1SpeedPoint[];
}

export type ScGlory1UiPeriodKind = 'day' | 'range' | 'month';

export interface ScGlory1DailyTrendRow {
  date: Date;
  totalFuelUsed: number;
  mainEngineFuelTotal: number;
  auxiliaryFuelTotal: number;
  distanceNm: number;
  coveragePercent: number;
  modeRunningHours: number;
}

export interface ScGlory1PeriodUiReport extends ScGlory1DailyUiReport {
  periodKind: ScGlory1UiPeriodKind;
  dayCount: number;
  dailyTrend: ScGlory1DailyTrendRow[];
}

interface NumericPoint {
  timestamp: Date;
  value: number;
}

interface LegacyCounterSample {
  delta: number;
  lost: number;
  running: boolean;
}

interface ReportCacheEntry {
  value: ScGlory1DailyUiReport;
  expiresAt: number;
}

interface HourAccumulator {
  active: boolean;
  distanceNm: number;
  speedSum: number;
  speedCount: number;
  mainFuel: number;
  auxFuel: number;
  portMainFuel: number;
  centerMainFuel: number;
  starboardMainFuel: number;
  portAuxFuel: number;
  starboardAuxFuel: number;
  portMainRunMinutes: number;
  centerMainRunMinutes: number;
  starboardMainRunMinutes: number;
  portAuxRunMinutes: number;
  starboardAuxRunMinutes: number;
  portShaftRunMinutes: number;
  centerShaftRunMinutes: number;
  starboardShaftRunMinutes: number;
  portShaftRpmSum: number;
  portShaftRpmCount: number;
  centerShaftRpmSum: number;
  centerShaftRpmCount: number;
  starboardShaftRpmSum: number;
  starboardShaftRpmCount: number;
}

// 1 นาที = 60,000 ms | Completed Daily cache = 6 ชั่วโมง | โหลด Report สูงสุด 31 วัน
const MINUTE_MS = 60_000;
const COMPLETED_REPORT_CACHE_TTL_MS = 6 * 60 * 60_000;
const LIVE_REPORT_CACHE_TTL_MS = 30_000;
const MAX_INTERPOLATION_GAP_MINUTES = 5;
const MAX_PERIOD_DAYS = 31;

// Historian Tags ที่ใช้: GPS, Main Engine, Shaft, Auxiliary Engine และ Fuel Totalizer
const TAGS = {
  gpsSpeed: 'SC_GLORY1-VES-GPS-SPEED',
  gpsLat: 'SC_GLORY1-VES-GPS-LAT',
  gpsLong: 'SC_GLORY1-VES-GPS-LONG',
  gpsHead: 'SC_GLORY1-VES-GPS-HEAD',
  pmeSpeed: 'SC_GLORY1-PME-SPD',
  cmeSpeed: 'SC_GLORY1-CME-SPD',
  smeSpeed: 'SC_GLORY1-SME-SPD',
  ppsSpeed: 'SC_GLORY1-PPS-SPD',
  cpsSpeed: 'SC_GLORY1-CPS-SPD',
  spsSpeed: 'SC_GLORY1-SPS-SPD',
  paeSpeed: 'SC_GLORY1-PAE-SPD',
  saeSpeed: 'SC_GLORY1-SAE-SPD',
  pmeFuelIn: 'SC_GLORY1-PME-FIN-VTOTAL',
  pmeFuelOut: 'SC_GLORY1-PME-FOUT-VTOTAL',
  cmeFuelIn: 'SC_GLORY1-CME-FIN-VTOTAL',
  cmeFuelOut: 'SC_GLORY1-CME-FOUT-VTOTAL',
  smeFuelIn: 'SC_GLORY1-SME-FIN-VTOTAL',
  smeFuelOut: 'SC_GLORY1-SME-FOUT-VTOTAL',
  paeFuelIn: 'SC_GLORY1-PAE-FIN-VTOTAL',
  paeFuelOut: 'SC_GLORY1-PAE-FOUT-VTOTAL',
  saeFuelIn: 'SC_GLORY1-SAE-FIN-VTOTAL',
  saeFuelOut: 'SC_GLORY1-SAE-FOUT-VTOTAL',
} as const;

const ALL_TAGS = Object.values(TAGS);

// Service นี้ถูกสร้างเป็น Singleton และใช้ร่วมกันทั้ง Angular application
@Injectable({ providedIn: 'root' })
export class ScGlory1ReportService implements VesselReportAdapter {
  readonly id = 'sc-glory-1';
  readonly serviceLabel = 'SC GLORY 1 Report Service';
  readonly profileLabel = SC_GLORY_1_REPORT_PROFILE.label;

  private readonly detailedReportCache = new Map<string, ReportCacheEntry>();
  private readonly detailedReportInFlight = new Map<string, Observable<ScGlory1DailyUiReport>>();
  private readonly periodReportCache = new Map<string, { value: ScGlory1PeriodUiReport; expiresAt: number }>();
  private readonly periodReportInFlight = new Map<string, Observable<ScGlory1PeriodUiReport>>();
  private readonly reportCacheSession = { token: null as string | null };

  // รับ Service สำหรับเรียก Backend / Historian API
  constructor(
    private newHttp: NewHttpClientService,
    private officialPdfMode: OfficialPdfModeParityService,
  ) {}


  // ==================== ตรวจสอบเรือ / Profile / Live Mode ====================
  // ตรวจว่าเรือลำที่เลือกคือ SC GLORY 1 หรือไม่
  supports(vessel: any): boolean {
    const info = vessel?.fvInfo || vessel?.fv || vessel || {};
    const candidates = [
      info?.name,
      info?.Name,
      info?.vesselName,
      info?.VesselName,
      info?.prefix,
      info?.Prefix,
      info?.id,
      info?.Id,
    ];

    return candidates.some((value) => this.normalizeIdentity(value) === 'scglory1');
  }

  // เพิ่ม Profile และกฎ Report ของ SC GLORY 1 เข้าในระบบ
  prepareProfileDocument(baseDocument: LiveReportProfileDocument): LiveReportProfileDocument {
    const profiles = (baseDocument?.profiles || []).filter(
      (profile) => !this.isScGlory1Profile(profile?.id, profile?.aliases, profile?.prefixes),
    );

    return {
      ...baseDocument,
      profiles: [...profiles, SC_GLORY_1_REPORT_PROFILE],
    };
  }

  // คำนวณ Mode ปัจจุบันจาก GPS Speed แล้วอัปเดต Live Snapshot
  enhanceSnapshot(
    snapshot: LiveReportSnapshot,
    _currentData: Record<string, any> | null | undefined,
  ): LiveReportSnapshot {
    const speed = snapshot.tracking.currentSpeed;
    const modeLabel = this.resolveModeFromGpsSpeed(speed);

    if (!modeLabel) {
      return {
        ...snapshot,
        profileLabel: this.profileLabel,
        sourceReport: SC_GLORY_1_REPORT_PROFILE.sourceReport || snapshot.sourceReport,
        currentMode: null,
        currentModeRawValue: speed === null ? null : String(speed),
        modeSourceTag: SC_GLORY_1_MODE_HISTORIAN_TAG,
        modeSource: 'unavailable',
        modeConfidence: null,
        modeReason: 'SC GLORY 1 mode requires a valid GPS speed value.',
        modes: SC_GLORY_1_REPORT_PROFILE.modes.map((mode) => ({
          key: mode.key,
          label: mode.label,
          isCurrent: false,
        })),
      };
    }

    return {
      ...snapshot,
      profileLabel: this.profileLabel,
      sourceReport: SC_GLORY_1_REPORT_PROFILE.sourceReport || snapshot.sourceReport,
      currentMode: modeLabel,
      currentModeRawValue: speed === null ? null : String(speed),
      modeSourceTag: SC_GLORY_1_MODE_HISTORIAN_TAG,
      modeSource: 'estimated-telemetry',
      modeConfidence: 'high',
      modeReason: this.buildModeReason(speed, modeLabel),
      modes: SC_GLORY_1_REPORT_PROFILE.modes.map((mode) => ({
        key: mode.key,
        label: mode.label,
        isCurrent: this.normalizeIdentity(mode.label) === this.normalizeIdentity(modeLabel),
      })),
    };
  }

  // กำหนดวิธีแสดงประวัติ Mode ของ SC GLORY 1
  getModeHistoryConfig(snapshot: LiveReportSnapshot): VesselModeHistoryConfig {
    const enabled = snapshot.tracking.currentSpeed !== null;

    return {
      enabled,
      kind: enabled ? 'derived' : 'none',
      sourceTag: enabled ? SC_GLORY_1_MODE_HISTORIAN_TAG : null,
      eyebrow: 'SC GLORY 1 DAILY REPORT',
      title: 'Mode Summary',
      description: 'Mode values are aggregated inside the full daily historian report.',
      qualityLabel: 'Derived · SC GLORY 1 report rule',
    };
  }

  // แปลงค่าความเร็ว GPS ให้เป็นชื่อ Mode
  resolveHistorianModeLabel(rawValue: unknown): string | null {
    return this.resolveModeFromGpsSpeed(this.parseNumber(rawValue));
  }

  // ==================== โหลดข้อมูล Report ====================
  // โหลด Daily Report: เช็ก Cache → ดึง Historian → คำนวณ Report → เก็บ Cache
  loadDetailedDailyReport(
    periodStart: Date,
    periodEnd: Date,
    force = false,
  ): Observable<ScGlory1DailyUiReport> {
    const start = this.floorToMinute(periodStart);
    const end = this.floorToMinute(periodEnd);
    const nowDate = new Date();
    const isCurrentDayWindow =
      start.getFullYear() === nowDate.getFullYear() &&
      start.getMonth() === nowDate.getMonth() &&
      start.getDate() === nowDate.getDate() &&
      Math.abs(nowDate.getTime() - end.getTime()) <= 10 * MINUTE_MS;
    const key = isCurrentDayWindow
      ? `live-${start.getFullYear()}-${start.getMonth() + 1}-${start.getDate()}`
      : `${start.getTime()}-${end.getTime()}`;
    const now = Date.now();
    resetReportCacheForAuthChange(
      this.reportCacheSession,
      this.detailedReportCache,
      this.periodReportCache,
      this.detailedReportInFlight,
      this.periodReportInFlight,
    );
    const cached = this.detailedReportCache.get(key);

    if (!force && cached && cached.expiresAt > now) {
      return of(cached.value);
    }

    if (!force) {
      const existing = this.detailedReportInFlight.get(key);
      if (existing) {
        return existing;
      }
    }

    const requestTags = ALL_TAGS.map((tagName) => ({ name: tagName, tagName }));
    const completedDaily = isCompletedDailyWindow(start, end, MINUTE_MS);
    const historianEnd = completedDaily
      ? new Date(start.getTime() + 24 * 60 * MINUTE_MS)
      : end;
    const requestStartText = this.formatHistorianRequestTime(start);
    const requestEndText = this.formatHistorianRequestTime(historianEnd);

    // Completed Daily PDF parity uses a source-consistent one-tag logger bundle.
    // The shared loader prefers the same reporting historian as SCReportingService
    // and, on failure, restarts the WHOLE report through API2 instead of mixing sources.
    const historianRequest$: Observable<any> = completedDaily
      ? this.newHttp.getConsistentPdfParityHistorianValues(
          requestStartText,
          requestEndText,
          requestTags,
          force,
        )
      : this.newHttp.getHistorianValues(requestStartText, requestEndText, requestTags);

    // Start the official PDF lookup in parallel with the historian bundle.
    // This preserves the same final Mode values while removing the old serial wait
    // (Historian -> PDF). It shortens completed Daily load time without adding
    // extra requests or increasing historian concurrency.
    const calculatedReport$ = historianRequest$.pipe(
      map((response) => this.buildDetailedDailyReport(response, start, end)),
    );
    const officialModeRows$ = completedDaily
      ? this.officialPdfMode.getDailyModeRows('SC GLORY 1', start)
      : of(null);

    const request$ = forkJoin({
      value: calculatedReport$,
      officialRows: officialModeRows$,
    }).pipe(
      map(({ value, officialRows }) =>
        completedDaily
          ? {
              ...value,
              modeSummary: this.officialPdfMode.overlayModeRows(value.modeSummary, officialRows),
            }
          : value,
      ),
      tap((value) => {
        if (this.detailedReportInFlight.get(key) !== request$) return;
          setBoundedReportCache(this.detailedReportCache, key, {
          value,
          expiresAt: Date.now() + (completedDaily ? COMPLETED_REPORT_CACHE_TTL_MS : LIVE_REPORT_CACHE_TTL_MS),
        });
      }),
      catchError((error) => throwError(() => error)),
      finalize(() => {
          if (this.detailedReportInFlight.get(key) === request$) this.detailedReportInFlight.delete(key);
        }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    this.detailedReportInFlight.set(key, request$);
    return request$;
  }

  // โหลด Report หลายวัน/รายเดือน โดยแยกโหลดทีละวันแล้วรวมผล
  loadPeriodReport(
    periodStart: Date,
    periodEnd: Date,
    periodKind: ScGlory1UiPeriodKind = 'range',
    force = false,
  ): Observable<ScGlory1PeriodUiReport> {
    const start = this.floorToMinute(periodStart);
    const end = this.floorToMinute(periodEnd);

    if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) {
      return throwError(() => new Error('INVALID_REPORT_PERIOD'));
    }

    const chunks = this.buildDailyChunks(start, end);
    if (chunks.length === 0 || chunks.length > MAX_PERIOD_DAYS) {
      return throwError(() => new Error(`REPORT_PERIOD_EXCEEDS_${MAX_PERIOD_DAYS}_DAYS`));
    }

    const key = `${periodKind}|${start.getTime()}|${end.getTime()}`;
    const now = Date.now();
    resetReportCacheForAuthChange(
      this.reportCacheSession,
      this.detailedReportCache,
      this.periodReportCache,
      this.detailedReportInFlight,
      this.periodReportInFlight,
    );
    const cached = this.periodReportCache.get(key);
    if (!force && cached && cached.expiresAt > now) {
      return of(cached.value);
    }

    if (!force) {
      const inFlight = this.periodReportInFlight.get(key);
      if (inFlight) return inFlight;
    }

    // Overlap up to two daily bundles; NewHttpClientService enforces the global
    // two-active-request limit for individual logger tags, including on PDF fallback.
    // Keep each day intact: no aggregation or source mixing before it is complete.
    const request$ = from(chunks).pipe(
      mergeMap(
        (chunk) => this.loadDetailedDailyReport(chunk.start, chunk.end, force),
        reportDayConcurrency(chunks.length),
      ),
      toArray(),
      map((reports) =>
        this.aggregatePeriodReports(
          [...reports].sort((a, b) => a.periodStart.getTime() - b.periodStart.getTime()),
          start,
          end,
          periodKind,
        ),
      ),
      tap((value) => {
        if (this.periodReportInFlight.get(key) !== request$) return;
          setBoundedReportCache(this.periodReportCache, key, {
          value,
          expiresAt: Date.now() + reportPeriodCacheTtlMs(start, end, periodKind),
        });
      }),
      finalize(() => {
          if (this.periodReportInFlight.get(key) === request$) this.periodReportInFlight.delete(key);
        }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    this.periodReportInFlight.set(key, request$);
    return request$;
  }

  // ล้าง Cache ของ Daily Report และ Period Report
  clearDetailedDailyReportCache(): void {
    this.detailedReportCache.clear();
    this.periodReportCache.clear();
  }

  // ==================== Report หลายวัน / รายเดือน ====================
  // แบ่งช่วงวันที่เป็นก้อนละ 1 วัน เพื่อไม่โหลดข้อมูลก้อนใหญ่เกินไป
  private buildDailyChunks(start: Date, end: Date): Array<{ start: Date; end: Date }> {
    const chunks: Array<{ start: Date; end: Date }> = [];
    let cursor = new Date(start);

    while (cursor <= end && chunks.length <= MAX_PERIOD_DAYS) {
      const dayStart = new Date(
        cursor.getFullYear(),
        cursor.getMonth(),
        cursor.getDate(),
        0,
        0,
        0,
        0,
      );
      const nextDay = new Date(
        dayStart.getFullYear(),
        dayStart.getMonth(),
        dayStart.getDate() + 1,
        0,
        0,
        0,
        0,
      );
      const chunkStart = new Date(Math.max(start.getTime(), dayStart.getTime()));
      const chunkEnd = new Date(
        Math.min(end.getTime(), nextDay.getTime() - MINUTE_MS),
      );

      if (chunkEnd >= chunkStart) {
        chunks.push({ start: chunkStart, end: chunkEnd });
      }

      cursor = nextDay;
    }

    return chunks;
  }

  // รวม Daily Report หลายวันให้เป็น Period/Month Report เดียว
  private aggregatePeriodReports(
    reports: readonly ScGlory1DailyUiReport[],
    periodStart: Date,
    periodEnd: Date,
    periodKind: ScGlory1UiPeriodKind,
  ): ScGlory1PeriodUiReport {
    if (reports.length === 0) {
      throw new Error('EMPTY_REPORT_PERIOD');
    }

    // สูตร: เวลารวม (hr) = (เวลาสิ้นสุด - เวลาเริ่ม + 1 นาที) / 3,600,000
    const calendarReports = reports;
    if (periodKind === 'month') reports = observedMonthlyReports(calendarReports);
    const totalElapsedHours = Math.max(
      MINUTE_MS / 3_600_000,
      (periodEnd.getTime() - periodStart.getTime() + MINUTE_MS) / 3_600_000,
    );
    const weightedCoverageMinutes = calendarReports.reduce((sum, report) => {
      const minutes = Math.max(
        1,
        Math.floor((report.periodEnd.getTime() - report.periodStart.getTime()) / MINUTE_MS) + 1,
      );
      return sum + minutes * Math.max(0, Math.min(100, report.coveragePercent));
    }, 0);
    const totalMinutes = calendarReports.reduce(
      (sum, report) =>
        sum +
        Math.max(
          1,
          Math.floor((report.periodEnd.getTime() - report.periodStart.getTime()) / MINUTE_MS) + 1,
        ),
      0,
    );
    const speedWeight = reports.reduce((sum, report) => {
      if (report.averageSpeed === null) return sum;
      const reportMinutes = Math.max(
        1,
        Math.floor((report.periodEnd.getTime() - report.periodStart.getTime()) / MINUTE_MS) + 1,
      );
      return sum + reportMinutes * Math.max(0, Math.min(100, report.coveragePercent)) / 100;
    }, 0);
    // สูตรหลายวัน: Average Speed = Σ(AverageSpeed ของวัน × Weight) / ΣWeight
    // โดย Weight = จำนวนนาทีของวัน × Coverage%
    const averageSpeed =
      speedWeight > 0
        ? reports.reduce((sum, report) => {
            if (report.averageSpeed === null) return sum;
            const reportMinutes = Math.max(
              1,
              Math.floor((report.periodEnd.getTime() - report.periodStart.getTime()) / MINUTE_MS) + 1,
            );
            const weight = reportMinutes * Math.max(0, Math.min(100, report.coveragePercent)) / 100;
            return sum + report.averageSpeed * weight;
          }, 0) / speedWeight
        : null;
    const maximumSpeed = this.maximum(
      reports
        .map((report) => report.maximumSpeed)
        .filter((value): value is number => value !== null && Number.isFinite(value)),
    );
    
    const engineSummary = (['port', 'center', 'starboard'] as const).map((key) => {
      const rows = reports
        .map((report) => report.engineSummary.find((row) => row.key === key))
        .filter((row): row is ScGlory1EngineSummaryRow => !!row);
      // สูตรหลายวัน: Running Hours รวม = Σ Running Hours ของทุกวัน
      const runningHours = rows.reduce((sum, row) => sum + row.runningHours, 0);
      const rpmWeight = rows.reduce(
        (sum, row) => sum + (row.averageRpm !== null ? Math.max(row.runningHours, 1 / 60) : 0),
        0,
      );
      const weightedRpm = rows.reduce(
        (sum, row) =>
          sum +
          (row.averageRpm !== null
            ? row.averageRpm * Math.max(row.runningHours, 1 / 60)
            : 0),
        0,
      );
      return {
        key,
        label: rows[0]?.label || `${key} M/E`,
        averageRpm: rpmWeight > 0 ? weightedRpm / rpmWeight : null,
        maximumRpm: this.maximum(
          rows
            .map((row) => row.maximumRpm)
            .filter((value): value is number => value !== null && Number.isFinite(value)),
        ),
        runningHours,
        fuelUsed: rows.reduce((sum, row) => sum + row.fuelUsed, 0),
      } satisfies ScGlory1EngineSummaryRow;
    });

    const shaftSummary = (['port', 'center', 'starboard'] as const).map((key) => {
      const rows = reports
        .map((report) => report.shaftSummary.find((row) => row.key === key))
        .filter((row): row is ScGlory1ShaftSummaryRow => !!row);
      // สูตรหลายวัน: Running Hours รวม = Σ Running Hours ของทุกวัน
      const runningHours = rows.reduce((sum, row) => sum + row.runningHours, 0);
      const rpmWeight = rows.reduce(
        (sum, row) => sum + (row.averageRpm !== null ? Math.max(row.runningHours, 1 / 60) : 0),
        0,
      );
      const weightedRpm = rows.reduce(
        (sum, row) =>
          sum +
          (row.averageRpm !== null
            ? row.averageRpm * Math.max(row.runningHours, 1 / 60)
            : 0),
        0,
      );
      return {
        key,
        label: rows[0]?.label || `${key} Shaft`,
        averageRpm: rpmWeight > 0 ? weightedRpm / rpmWeight : null,
        maximumRpm: this.maximum(
          rows
            .map((row) => row.maximumRpm)
            .filter((value): value is number => value !== null && Number.isFinite(value)),
        ),
        runningHours,
      } satisfies ScGlory1ShaftSummaryRow;
    });

    const auxSummary = (['port', 'starboard'] as const).map((key) => {
      const rows = reports
        .map((report) => report.auxSummary.find((row) => row.key === key))
        .filter((row): row is ScGlory1AuxSummaryRow => !!row);
      return {
        key,
        label: rows[0]?.label || `${key} A/E`,
        runningHours: rows.reduce((sum, row) => sum + row.runningHours, 0),
        fuelUsed: rows.reduce((sum, row) => sum + row.fuelUsed, 0),
      } satisfies ScGlory1AuxSummaryRow;
    });

    // สูตร: Main Engine Fuel Total = PME + CME + SME
    const mainEngineFuelTotal = engineSummary.reduce((sum, row) => sum + row.fuelUsed, 0);
    // สูตร: Auxiliary Fuel Total = PAE + SAE
    const auxiliaryFuelTotal = auxSummary.reduce((sum, row) => sum + row.fuelUsed, 0);
    // สูตร: Total Fuel Used = Main Engine Fuel Total + Auxiliary Fuel Total
    const totalFuelUsed = mainEngineFuelTotal + auxiliaryFuelTotal;

    const utilization: ScGlory1UtilizationRow[] = [
      {
        label: 'M/E Engine Utilized (%)',
        port: this.percent(engineSummary[0].runningHours, totalElapsedHours),
        center: this.percent(engineSummary[1].runningHours, totalElapsedHours),
        starboard: this.percent(engineSummary[2].runningHours, totalElapsedHours),
      },
      {
        label: 'Shaft Utilized (%)',
        port: this.percent(shaftSummary[0].runningHours, totalElapsedHours),
        center: this.percent(shaftSummary[1].runningHours, totalElapsedHours),
        starboard: this.percent(shaftSummary[2].runningHours, totalElapsedHours),
      },
      {
        label: 'Shaft per M/E Engine Utilized (%)',
        port: this.ratioPercent(shaftSummary[0].runningHours, engineSummary[0].runningHours),
        center: this.ratioPercent(shaftSummary[1].runningHours, engineSummary[1].runningHours),
        starboard: this.ratioPercent(shaftSummary[2].runningHours, engineSummary[2].runningHours),
      },
    ];

    const totalObservedModeHours = reports.reduce(
      (sum, report) =>
        sum + report.modeSummary.reduce((modeSum, row) => modeSum + Math.max(0, row.runningHours), 0),
      0,
    );
    const modeSummary = SC_GLORY_1_REPORT_PROFILE.modes.map((profileMode) => {
      const rows = reports
        .map((report) => report.modeSummary.find((row) => row.key === profileMode.key))
        .filter((row): row is ScGlory1ModeSummaryRow => !!row);
      const fuelUsed = rows.reduce((sum, row) => sum + row.fuelUsed, 0);
      // สูตรหลายวัน: Running Hours รวม = Σ Running Hours ของทุกวัน
      const runningHours = rows.reduce((sum, row) => sum + row.runningHours, 0);
      const distanceNm = rows.reduce((sum, row) => sum + row.distanceNm, 0);
      return {
        key: profileMode.key,
        label: profileMode.label,
        fuelUsed,
        // สูตร: Fuel % = (Fuel ของ Mode / Total Fuel Used) × 100
        fuelPercent: totalFuelUsed > 0 ? (fuelUsed / totalFuelUsed) * 100 : 0,
        runningHours,
        runningPercent:
          // สูตร: Running % = (Running Hours ของ Mode / Running Hours รวมทุก Mode) × 100
          totalObservedModeHours > 0 ? (runningHours / totalObservedModeHours) * 100 : 0,
        distanceNm,
        // สูตร: L/NM = Fuel Used / Distance (NM)
        litresPerNm: distanceNm > 0 ? fuelUsed / distanceNm : null,
        // สูตร: L/H = Fuel Used / Running Hours
        litresPerHour: runningHours > 0 ? fuelUsed / runningHours : null,
      } satisfies ScGlory1ModeSummaryRow;
    });
    // A one-day UI report must preserve the already verified daily values exactly.
    // Re-aggregating the same row can introduce small percentage/LPH rounding drift.
    const pdfParityModeSummary =
      calendarReports.length === 1
        ? reports[0].modeSummary.map((row) => ({ ...row }))
        : modeSummary;

    const passageReports = reports.map((report) => report.passageSummary);
    const passageMainEngines = (['port', 'center', 'starboard'] as const).map((key) => {
      const rows = passageReports
        .map((report) => report.mainEngines.find((row) => row.key === key))
        .filter((row): row is ScGlory1EngineSummaryRow => !!row);
      // สูตรหลายวัน: Running Hours รวม = Σ Running Hours ของทุกวัน
      const runningHours = rows.reduce((sum, row) => sum + row.runningHours, 0);
      const weight = rows.reduce(
        (sum, row) => sum + (row.averageRpm !== null ? Math.max(row.runningHours, 1 / 60) : 0),
        0,
      );
      return {
        key,
        label: rows[0]?.label || `${key} M/E`,
        averageRpm:
          weight > 0
            ? rows.reduce(
                (sum, row) =>
                  sum +
                  (row.averageRpm !== null
                    ? row.averageRpm * Math.max(row.runningHours, 1 / 60)
                    : 0),
                0,
              ) / weight
            : null,
        maximumRpm: this.maximum(
          rows
            .map((row) => row.maximumRpm)
            .filter((value): value is number => value !== null && Number.isFinite(value)),
        ),
        runningHours,
        fuelUsed: rows.reduce((sum, row) => sum + row.fuelUsed, 0),
      } satisfies ScGlory1EngineSummaryRow;
    });
    const passageShafts = (['port', 'center', 'starboard'] as const).map((key) => {
      const rows = passageReports
        .map((report) => report.shafts.find((row) => row.key === key))
        .filter((row): row is ScGlory1ShaftSummaryRow => !!row);
      // สูตรหลายวัน: Running Hours รวม = Σ Running Hours ของทุกวัน
      const runningHours = rows.reduce((sum, row) => sum + row.runningHours, 0);
      const weight = rows.reduce(
        (sum, row) => sum + (row.averageRpm !== null ? Math.max(row.runningHours, 1 / 60) : 0),
        0,
      );
      return {
        key,
        label: rows[0]?.label || `${key} Shaft`,
        averageRpm:
          weight > 0
            ? rows.reduce(
                (sum, row) =>
                  sum +
                  (row.averageRpm !== null
                    ? row.averageRpm * Math.max(row.runningHours, 1 / 60)
                    : 0),
                0,
              ) / weight
            : null,
        maximumRpm: this.maximum(
          rows
            .map((row) => row.maximumRpm)
            .filter((value): value is number => value !== null && Number.isFinite(value)),
        ),
        runningHours,
      } satisfies ScGlory1ShaftSummaryRow;
    });
    const passageAuxFuel = (['port', 'starboard'] as const).map((key) => {
      const rows = passageReports
        .map((report) => report.auxFuel.find((row) => row.key === key))
        .filter((row): row is ScGlory1AuxSummaryRow => !!row);
      return {
        key,
        label: rows[0]?.label || `${key} A/E`,
        runningHours: rows.reduce((sum, row) => sum + row.runningHours, 0),
        fuelUsed: rows.reduce((sum, row) => sum + row.fuelUsed, 0),
      } satisfies ScGlory1AuxSummaryRow;
    });
    const passageDistanceNm = passageReports.reduce((sum, report) => sum + report.distanceNm, 0);
    const passageAverageSpeedWeight = passageReports.reduce(
      (sum, report) => sum + (report.averageSpeed !== null ? Math.max(report.distanceNm, 0.01) : 0),
      0,
    );
    const passageSummary: ScGlory1PassageSummary = {
      mainEngines: passageMainEngines,
      shafts: passageShafts,
      auxFuel: passageAuxFuel,
      mainEngineFuelTotal: passageMainEngines.reduce((sum, row) => sum + row.fuelUsed, 0),
      auxiliaryFuelTotal: passageAuxFuel.reduce((sum, row) => sum + row.fuelUsed, 0),
      averageSpeed:
        passageAverageSpeedWeight > 0
          ? passageReports.reduce(
              (sum, report) =>
                sum +
                (report.averageSpeed !== null
                  ? report.averageSpeed * Math.max(report.distanceNm, 0.01)
                  : 0),
              0,
            ) / passageAverageSpeedWeight
          : null,
      distanceNm: passageDistanceNm,
    };

    const route = this.downsampleRoute(
      reports.flatMap((report) => report.tracking.route || []),
      500,
    );
    const tracking: ScGlory1TrackingSummary = {
      begin: reports.find((report) => !!report.tracking.begin)?.tracking.begin || null,
      end: [...reports].reverse().find((report) => !!report.tracking.end)?.tracking.end || null,
      distanceNm: reports.reduce((sum, report) => sum + report.tracking.distanceNm, 0),
      route,
    };

    const hourly = Array.from({ length: 24 }, (_, hour): ScGlory1HourlyRow => {
      const rows = reports
        .map((report) => report.hourly.find((row) => row.hour === hour))
        .filter((row): row is ScGlory1HourlyRow => !!row && row.active);
      if (rows.length === 0) {
        return {
          hour,
          active: false,
          distanceNm: null,
          speedKnots: null,
          mainFuel: null,
          auxFuel: null,
          portMainFuel: null,
          centerMainFuel: null,
          starboardMainFuel: null,
          portAuxFuel: null,
          starboardAuxFuel: null,
          portMainRunningHours: null,
          centerMainRunningHours: null,
          starboardMainRunningHours: null,
          portAuxRunningHours: null,
          starboardAuxRunningHours: null,
          portShaftRunningHours: null,
          centerShaftRunningHours: null,
          starboardShaftRunningHours: null,
          portShaftRpm: null,
          centerShaftRpm: null,
          starboardShaftRpm: null,
          totalFuel: null,
        };
      }

      const sumNullable = (selector: (row: ScGlory1HourlyRow) => number | null): number =>
        rows.reduce((sum, row) => sum + (selector(row) || 0), 0);
      const averageNullable = (selector: (row: ScGlory1HourlyRow) => number | null): number | null => {
        const values = rows
          .map(selector)
          .filter((value): value is number => value !== null && Number.isFinite(value));
        return values.length ? this.average(values) : null;
      };

      return {
        hour,
        active: true,
        distanceNm: sumNullable((row) => row.distanceNm),
        speedKnots: averageNullable((row) => row.speedKnots),
        mainFuel: sumNullable((row) => row.mainFuel),
        auxFuel: sumNullable((row) => row.auxFuel),
        portMainFuel: sumNullable((row) => row.portMainFuel),
        centerMainFuel: sumNullable((row) => row.centerMainFuel),
        starboardMainFuel: sumNullable((row) => row.starboardMainFuel),
        portAuxFuel: sumNullable((row) => row.portAuxFuel),
        starboardAuxFuel: sumNullable((row) => row.starboardAuxFuel),
        portMainRunningHours: sumNullable((row) => row.portMainRunningHours),
        centerMainRunningHours: sumNullable((row) => row.centerMainRunningHours),
        starboardMainRunningHours: sumNullable((row) => row.starboardMainRunningHours),
        portAuxRunningHours: sumNullable((row) => row.portAuxRunningHours),
        starboardAuxRunningHours: sumNullable((row) => row.starboardAuxRunningHours),
        portShaftRunningHours: sumNullable((row) => row.portShaftRunningHours),
        centerShaftRunningHours: sumNullable((row) => row.centerShaftRunningHours),
        starboardShaftRunningHours: sumNullable((row) => row.starboardShaftRunningHours),
        portShaftRpm: averageNullable((row) => row.portShaftRpm),
        centerShaftRpm: averageNullable((row) => row.centerShaftRpm),
        starboardShaftRpm: averageNullable((row) => row.starboardShaftRpm),
        totalFuel: sumNullable((row) => row.totalFuel),
      };
    });

    const allSpeedPoints = reports.flatMap((report) => report.speedSeries || []);
    const speedSeries = this.downsampleSpeedPoints(allSpeedPoints, 420);
    const dailyTrend: ScGlory1DailyTrendRow[] = calendarReports.map((report) => ({
      date: new Date(report.periodStart),
      totalFuelUsed: report.totalFuelUsed,
      mainEngineFuelTotal: report.mainEngineFuelTotal,
      auxiliaryFuelTotal: report.auxiliaryFuelTotal,
      distanceNm: report.tracking.distanceNm,
      coveragePercent: report.coveragePercent,
      modeRunningHours: report.modeSummary.reduce((sum, row) => sum + row.runningHours, 0),
    }));

    return {
      periodKind,
      dayCount: calendarReports.length,
      hasHistorianSamples: calendarReports.some(report => report.hasHistorianSamples === true),
      dailyTrend,
      periodStart: new Date(periodStart),
      periodEnd: new Date(periodEnd),
      loadedAt: new Date(),
      coveragePercent:
        totalMinutes > 0 ? Math.max(0, Math.min(100, weightedCoverageMinutes / totalMinutes)) : 0,
      averageSpeed,
      maximumSpeed,
      engineSummary,
      shaftSummary,
      auxSummary,
      utilization,
      mainEngineFuelTotal,
      auxiliaryFuelTotal,
      totalFuelUsed,
      modeSummary: pdfParityModeSummary,
      passageSummary,
      tracking,
      hourly: periodKind === 'month' ? buildMonthlyDailySlots(calendarReports, periodStart) : hourly,
      speedSeries,
    };
  }


  // ==================== คำนวณ Daily Report หลัก ====================
  // หัวใจหลักของไฟล์: แปลง Historian แล้วคำนวณ GPS, RPM, Fuel, Mode, Hourly และ Tracking
  private buildDetailedDailyReport(
    response: any,
    periodStart: Date,
    periodEnd: Date,
  ): ScGlory1DailyUiReport {
    const series = this.extractHistorianSeries(response, ALL_TAGS);
    const minuteStart = this.floorToMinute(periodStart).getTime();
    const minuteEnd = Math.max(minuteStart + MINUTE_MS, this.floorToMinute(periodEnd).getTime());
    const completedDaily = isCompletedDailyWindow(
      new Date(minuteStart),
      new Date(minuteEnd),
      MINUTE_MS,
    );
    // SCReportingService creates 1,441 rows for a completed Daily report:
    // 00:00 through next-day 00:00, inclusive.
    const legacyDataEnd = completedDaily ? minuteStart + 24 * 60 * MINUTE_MS : minuteEnd;
    const minuteCount = Math.max(1, Math.floor((minuteEnd - minuteStart) / MINUTE_MS) + 1);

    // Keep the normal UI maps for Engine Summary / hourly charts / tracking.
    // Mode parity uses a separate exact-minute grid below so fixing Mode cannot
    // change totals that already match the legacy PDF.
    const gpsSpeedPoints = series.get(this.tagKey(TAGS.gpsSpeed)) || [];
    const gpsLatPoints = series.get(this.tagKey(TAGS.gpsLat)) || [];
    const gpsLongPoints = series.get(this.tagKey(TAGS.gpsLong)) || [];
    const gpsHeadPoints = series.get(this.tagKey(TAGS.gpsHead)) || [];

    const gpsSpeed = this.buildInstantMap(gpsSpeedPoints);
    
    const gpsLat = this.buildInstantMap(gpsLatPoints);
    const gpsLong = this.buildInstantMap(gpsLongPoints);
    const gpsHead = this.buildInstantMap(gpsHeadPoints);

    // PDF/C# parity path: DataTable.Select uses exact timestamps. A historian
    // record such as 10:15:23 is NOT moved into the 10:15 row. Missing GPS
    // remains 0 in the pre-created grid and therefore falls into Standby.
    const legacyPoints = (points: readonly NumericPoint[]): NumericPoint[] =>
      completedDaily
        ? this.filterLegacyExactMinutePoints(points, minuteStart, legacyDataEnd)
        : [...points];
    const legacyGpsSpeedPoints = legacyPoints(gpsSpeedPoints);
    const legacyGpsLatPoints = legacyPoints(gpsLatPoints);
    const legacyGpsLongPoints = legacyPoints(gpsLongPoints);
    const legacyGpsHeadPoints = legacyPoints(gpsHeadPoints);
    // GPSSpd is System.Single in the legacy DataTable. Keep float32 precision
    // for mode speed sums/distance so L/NM follows the PDF calculation order.
    const legacyGpsSpeed = this.buildLegacySingleInstantMap(legacyGpsSpeedPoints);
    const legacyGpsLat = this.buildInstantMap(legacyGpsLatPoints);
    const legacyGpsLong = this.buildInstantMap(legacyGpsLongPoints);
    const legacyGpsHead = this.buildInstantMap(legacyGpsHeadPoints);

    const pmeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.pmeSpeed)) || [], 12, 2000);
    const cmeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.cmeSpeed)) || [], 12, 2000);
    const smeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.smeSpeed)) || [], 12, 2000);
    const ppsRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.ppsSpeed)) || [], 12, 800);
    const cpsRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.cpsSpeed)) || [], 12, 800);
    const spsRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.spsSpeed)) || [], 12, 800);
    const paeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.paeSpeed)) || [], 8, 2000);
    const saeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.saeSpeed)) || [], 2, 2000);

    const pmeFuelInPoints = series.get(this.tagKey(TAGS.pmeFuelIn)) || [];
    const pmeFuelOutPoints = series.get(this.tagKey(TAGS.pmeFuelOut)) || [];
    const cmeFuelInPoints = series.get(this.tagKey(TAGS.cmeFuelIn)) || [];
    const cmeFuelOutPoints = series.get(this.tagKey(TAGS.cmeFuelOut)) || [];
    const smeFuelInPoints = series.get(this.tagKey(TAGS.smeFuelIn)) || [];
    const smeFuelOutPoints = series.get(this.tagKey(TAGS.smeFuelOut)) || [];
    const paeFuelInPoints = series.get(this.tagKey(TAGS.paeFuelIn)) || [];
    const paeFuelOutPoints = series.get(this.tagKey(TAGS.paeFuelOut)) || [];
    const saeFuelInPoints = series.get(this.tagKey(TAGS.saeFuelIn)) || [];
    const saeFuelOutPoints = series.get(this.tagKey(TAGS.saeFuelOut)) || [];

    // Hourly charts keep the smooth historian maps. Daily totals and mode/passsage
    // calculations below intentionally mirror SCReportingService's legacy rules so
    // the web report and the generated PDF use the same arithmetic.
    const pmeFuel = this.buildFuelMap(pmeFuelInPoints, pmeFuelOutPoints);
    const cmeFuel = this.buildFuelMap(cmeFuelInPoints, cmeFuelOutPoints);
    const smeFuel = this.buildFuelMap(smeFuelInPoints, smeFuelOutPoints);
    const paeFuel = this.buildFuelMap(paeFuelInPoints, paeFuelOutPoints);
    const saeFuel = this.buildFuelMap(saeFuelInPoints, saeFuelOutPoints);
    // The completed Daily PDF never calculates summary fuel from arbitrary raw
    // historian timestamps. GetRawData first performs an exact timestamp join into
    // its 1,441-row minute DataTable, then CalFLowTotalSME/SME3 reads that table.
    // Use the same exact-minute input here; otherwise an off-minute point can change
    // the official total even though it never existed in the legacy PDF DataTable.
    const dailyPmeFuelInPoints = completedDaily ? legacyPoints(pmeFuelInPoints) : pmeFuelInPoints;
    const dailyPmeFuelOutPoints = completedDaily ? legacyPoints(pmeFuelOutPoints) : pmeFuelOutPoints;
    const dailyCmeFuelInPoints = completedDaily ? legacyPoints(cmeFuelInPoints) : cmeFuelInPoints;
    const dailyCmeFuelOutPoints = completedDaily ? legacyPoints(cmeFuelOutPoints) : cmeFuelOutPoints;
    const dailySmeFuelInPoints = completedDaily ? legacyPoints(smeFuelInPoints) : smeFuelInPoints;
    const dailySmeFuelOutPoints = completedDaily ? legacyPoints(smeFuelOutPoints) : smeFuelOutPoints;
    const dailyPaeFuelInPoints = completedDaily ? legacyPoints(paeFuelInPoints) : paeFuelInPoints;
    const dailyPaeFuelOutPoints = completedDaily ? legacyPoints(paeFuelOutPoints) : paeFuelOutPoints;
    const dailySaeFuelInPoints = completedDaily ? legacyPoints(saeFuelInPoints) : saeFuelInPoints;
    const dailySaeFuelOutPoints = completedDaily ? legacyPoints(saeFuelOutPoints) : saeFuelOutPoints;

    const pmeFuelTotal = this.buildLegacyDailyFuelTotal(
      dailyPmeFuelInPoints, dailyPmeFuelOutPoints, 8000, 300,
    );
    const cmeFuelTotal = this.buildLegacyDailyFuelTotal(
      dailyCmeFuelInPoints, dailyCmeFuelOutPoints, 8000, 300,
    );
    // The archived production Daily PDF (period label ends at 23:59) is generated
    // by the catch-up/official branch, which uses CalFLowTotalSME for SME just
    // like PME/CME/AE: span < 8000 and accepted step < / <= 300 (IN / OUT).
    // CalFLowTotalSME3 (5000/200) belongs to the separate test/yesterday branch
    // whose report period ends at next-day 00:00, so using it here can drop a
    // legitimate ~200-300 L SME step and make the UI daily total differ from PDF.
    const smeFuelTotal = this.buildLegacyDailyFuelTotal(
      dailySmeFuelInPoints, dailySmeFuelOutPoints, 8000, 300,
    );
    const paeFuelTotal = this.buildLegacyDailyFuelTotal(
      dailyPaeFuelInPoints, dailyPaeFuelOutPoints, 8000, 300,
    );
    const saeFuelTotal = this.buildLegacyDailyFuelTotal(
      dailySaeFuelInPoints, dailySaeFuelOutPoints, 8000, 300,
    );

    // สูตร: Elapsed Hours = จำนวนเวลาของ Report แปลงจาก millisecond เป็นชั่วโมง
    const elapsedHours = Math.max(MINUTE_MS / 3_600_000, (minuteEnd - minuteStart + MINUTE_MS) / 3_600_000);

    // For a completed Daily report, reproduce CalSpeedSummary /
    // CalSpeedShaftSummary / CalSpeedShaftRunningHr directly on the legacy minute
    // grid. The previous UI interpolated counters across short gaps, which is useful
    // for live charts but changes PDF running hours and RPM statistics.
    const legacyPmeCounterPoints = legacyPoints(series.get(this.tagKey(TAGS.pmeSpeed)) || []);
    const legacyCmeCounterPoints = legacyPoints(series.get(this.tagKey(TAGS.cmeSpeed)) || []);
    const legacySmeCounterPoints = legacyPoints(series.get(this.tagKey(TAGS.smeSpeed)) || []);
    const legacyPpsCounterPoints = legacyPoints(series.get(this.tagKey(TAGS.ppsSpeed)) || []);
    const legacyCpsCounterPoints = legacyPoints(series.get(this.tagKey(TAGS.cpsSpeed)) || []);
    const legacySpsCounterPoints = legacyPoints(series.get(this.tagKey(TAGS.spsSpeed)) || []);
    const legacyPaeCounterPoints = legacyPoints(series.get(this.tagKey(TAGS.paeSpeed)) || []);
    const legacySaeCounterPoints = legacyPoints(series.get(this.tagKey(TAGS.saeSpeed)) || []);

    const pmeLegacyStats = completedDaily
      ? this.calculateLegacySpeedSummary(legacyPmeCounterPoints, minuteStart, legacyDataEnd, 12, 2000)
      : null;
    const cmeLegacyStats = completedDaily
      ? this.calculateLegacySpeedSummary(legacyCmeCounterPoints, minuteStart, legacyDataEnd, 12, 2000)
      : null;
    const smeLegacyStats = completedDaily
      ? this.calculateLegacySpeedSummary(legacySmeCounterPoints, minuteStart, legacyDataEnd, 12, 2000)
      : null;
    const ppsLegacyStats = completedDaily
      ? this.calculateLegacyShaftSpeedSummary(legacyPpsCounterPoints, minuteStart, legacyDataEnd, 12, 800)
      : null;
    const cpsLegacyStats = completedDaily
      ? this.calculateLegacyShaftSpeedSummary(legacyCpsCounterPoints, minuteStart, legacyDataEnd, 12, 800)
      : null;
    const spsLegacyStats = completedDaily
      ? this.calculateLegacyShaftSpeedSummary(legacySpsCounterPoints, minuteStart, legacyDataEnd, 12, 800)
      : null;
    const paeLegacyStats = completedDaily
      ? this.calculateLegacySpeedSummary(legacyPaeCounterPoints, minuteStart, legacyDataEnd, 8, 2000)
      : null;
    const saeLegacyStats = completedDaily
      ? this.calculateLegacySpeedSummary(legacySaeCounterPoints, minuteStart, legacyDataEnd, 2, 2000)
      : null;

    const engineSummary: ScGlory1EngineSummaryRow[] = completedDaily
      ? [
          this.legacyEngineSummary('port', 'Port M/E', pmeLegacyStats!, pmeFuelTotal),
          this.legacyEngineSummary('center', 'Ctr. M/E', cmeLegacyStats!, cmeFuelTotal),
          this.legacyEngineSummary('starboard', 'Stb. M/E', smeLegacyStats!, smeFuelTotal),
        ]
      : [
          this.buildEngineSummary('port', 'Port M/E', pmeRpm, pmeFuel, elapsedHours, pmeFuelTotal),
          this.buildEngineSummary('center', 'Ctr. M/E', cmeRpm, cmeFuel, elapsedHours, cmeFuelTotal),
          this.buildEngineSummary('starboard', 'Stb. M/E', smeRpm, smeFuel, elapsedHours, smeFuelTotal),
        ];

    const shaftSummary: ScGlory1ShaftSummaryRow[] = completedDaily
      ? [
          this.legacyShaftSummary('port', 'Port Shaft', {
            ...ppsLegacyStats!,
            runningHours: this.calculateLegacyShaftRunningHours(
              legacyPmeCounterPoints, legacyPpsCounterPoints, minuteStart, legacyDataEnd,
            ),
          }),
          this.legacyShaftSummary('center', 'Ctr. Shaft', {
            ...cpsLegacyStats!,
            runningHours: this.calculateLegacyShaftRunningHours(
              legacyCmeCounterPoints, legacyCpsCounterPoints, minuteStart, legacyDataEnd,
            ),
          }),
          this.legacyShaftSummary('starboard', 'Stb. Shaft', {
            ...spsLegacyStats!,
            runningHours: this.calculateLegacyShaftRunningHours(
              legacySmeCounterPoints, legacySpsCounterPoints, minuteStart, legacyDataEnd,
            ),
          }),
        ]
      : [
          this.buildShaftSummary('port', 'Port Shaft', ppsRpm, pmeRpm),
          this.buildShaftSummary('center', 'Ctr. Shaft', cpsRpm, cmeRpm),
          this.buildShaftSummary('starboard', 'Stb. Shaft', spsRpm, smeRpm),
        ];

    let legacyPaeHours = paeLegacyStats?.runningHours ?? 0;
    let legacySaeHours = saeLegacyStats?.runningHours ?? 0;
    if (completedDaily) {
      // Same special-case correction as SCReportingService GenerateReport.
      if (legacySaeHours <= 0.2 && legacyPaeHours >= 23.8) {
        legacySaeHours = 0;
        legacyPaeHours = 24;
      } else if (legacyPaeHours <= 0.2 && legacySaeHours >= 23.8) {
        legacyPaeHours = 0;
        legacySaeHours = 24;
      }
    }

    const auxSummary: ScGlory1AuxSummaryRow[] = completedDaily
      ? [
          { key: 'port', label: 'Port A/E', runningHours: legacyPaeHours, fuelUsed: paeFuelTotal },
          { key: 'starboard', label: 'Stb. A/E', runningHours: legacySaeHours, fuelUsed: saeFuelTotal },
        ]
      : [
          this.buildAuxSummary('port', 'Port A/E', paeRpm, paeFuel, paeFuelTotal),
          this.buildAuxSummary('starboard', 'Stb. A/E', saeRpm, saeFuel, saeFuelTotal),
        ];

    // สูตร: Main Engine Fuel Total = PME + CME + SME
    const mainEngineFuelTotal = engineSummary.reduce((sum, row) => sum + row.fuelUsed, 0);
    // สูตร: Auxiliary Fuel Total = PAE + SAE
    const auxiliaryFuelTotal = auxSummary.reduce((sum, row) => sum + row.fuelUsed, 0);
    // สูตร: Total Fuel Used = Main Engine Fuel Total + Auxiliary Fuel Total
    const totalFuelUsed = mainEngineFuelTotal + auxiliaryFuelTotal;

    const utilization: ScGlory1UtilizationRow[] = [
      {
        label: 'M/E Engine Utilized (%)',
        port: this.percent(engineSummary[0].runningHours, elapsedHours),
        center: this.percent(engineSummary[1].runningHours, elapsedHours),
        starboard: this.percent(engineSummary[2].runningHours, elapsedHours),
      },
      {
        label: 'Shaft Utilized (%)',
        port: this.percent(shaftSummary[0].runningHours, elapsedHours),
        center: this.percent(shaftSummary[1].runningHours, elapsedHours),
        starboard: this.percent(shaftSummary[2].runningHours, elapsedHours),
      },
      {
        label: 'Shaft per M/E Engine Utilized (%)',
        port: this.ratioPercent(shaftSummary[0].runningHours, engineSummary[0].runningHours),
        center: this.ratioPercent(shaftSummary[1].runningHours, engineSummary[1].runningHours),
        starboard: this.ratioPercent(shaftSummary[2].runningHours, engineSummary[2].runningHours),
      },
    ];

    const hourlyAccumulators = Array.from({ length: 24 }, (): HourAccumulator => ({
      active: false,
      distanceNm: 0,
      speedSum: 0,
      speedCount: 0,
      mainFuel: 0,
      auxFuel: 0,
      portMainFuel: 0,
      centerMainFuel: 0,
      starboardMainFuel: 0,
      portAuxFuel: 0,
      starboardAuxFuel: 0,
      portMainRunMinutes: 0,
      centerMainRunMinutes: 0,
      starboardMainRunMinutes: 0,
      portAuxRunMinutes: 0,
      starboardAuxRunMinutes: 0,
      portShaftRunMinutes: 0,
      centerShaftRunMinutes: 0,
      starboardShaftRunMinutes: 0,
      portShaftRpmSum: 0,
      portShaftRpmCount: 0,
      centerShaftRpmSum: 0,
      centerShaftRpmCount: 0,
      starboardShaftRpmSum: 0,
      starboardShaftRpmCount: 0,
    }));

    const modeMap = new Map<string, ScGlory1ModeSummaryRow>();
    for (const mode of SC_GLORY_1_REPORT_PROFILE.modes) {
      modeMap.set(mode.key, {
        key: mode.key,
        label: mode.label,
        fuelUsed: 0,
        fuelPercent: 0,
        runningHours: 0,
        runningPercent: 0,
        distanceNm: 0,
        litresPerNm: null,
        litresPerHour: null,
      });
    }

    // Mode fuel must be calculated from the same exact-minute rows that exist
    // in SCReportingService's dtRawData. Do not let non-grid records influence
    // previous/previousAfterLost; C# never copies those records into dtRawData.
    const legacyPmeFuelInPoints = legacyPoints(pmeFuelInPoints);
    const legacyPmeFuelOutPoints = legacyPoints(pmeFuelOutPoints);
    const legacyCmeFuelInPoints = legacyPoints(cmeFuelInPoints);
    const legacyCmeFuelOutPoints = legacyPoints(cmeFuelOutPoints);
    const legacySmeFuelInPoints = legacyPoints(smeFuelInPoints);
    const legacySmeFuelOutPoints = legacyPoints(smeFuelOutPoints);
    const legacyPaeFuelInPoints = legacyPoints(paeFuelInPoints);
    const legacyPaeFuelOutPoints = legacyPoints(paeFuelOutPoints);
    const legacySaeFuelInPoints = legacyPoints(saeFuelInPoints);
    const legacySaeFuelOutPoints = legacyPoints(saeFuelOutPoints);

    const legacyPmeFuel = this.buildLegacyFuelDeltaMap(legacyPmeFuelInPoints, legacyPmeFuelOutPoints, 300, 300);
    const legacyCmeFuel = this.buildLegacyFuelDeltaMap(legacyCmeFuelInPoints, legacyCmeFuelOutPoints, 300, 300);
    const legacySmeFuel = this.buildLegacyFuelDeltaMap(legacySmeFuelInPoints, legacySmeFuelOutPoints, 300, 300);
    const legacyPaeFuel = this.buildLegacyFuelDeltaMap(legacyPaeFuelInPoints, legacyPaeFuelOutPoints, 300, 1000);
    // Passage summary uses the stricter 300-L return-delta rule from
    // GetDataPassageSummary, while the by-mode report allows 1000 L for PAE OUT.
    const legacyPaePassageFuel = this.buildLegacyFuelDeltaMap(legacyPaeFuelInPoints, legacyPaeFuelOutPoints, 300, 300);
    const legacySaeFuel = this.buildLegacyFuelDeltaMap(legacySaeFuelInPoints, legacySaeFuelOutPoints, 300, 300);

    const passageMinuteKeys: number[] = [];

    for (let bucket = minuteStart; bucket <= minuteEnd; bucket += MINUTE_MS) {
      const date = new Date(bucket);
      const hour = date.getHours();
      const hourData = hourlyAccumulators[hour];

      const speedValue = gpsSpeed.get(bucket);
      const speed =
        speedValue !== undefined && Number.isFinite(speedValue) ? Math.max(0, speedValue) : null;
      if (speed !== null) {
        hourData.speedSum += speed;
        hourData.speedCount += 1;
      }
      // สูตร: Distance ต่อ 1 นาที = Speed(knots) / 60
      // เหตุผล: 1 knot = 1 NM ต่อชั่วโมง และข้อมูลถูกคำนวณทีละ 1 นาที
      const distance = speed !== null ? speed / 60 : 0;
      hourData.distanceNm += distance;

      const pmeMinuteFuel = pmeFuel.get(bucket) || 0;
      const cmeMinuteFuel = cmeFuel.get(bucket) || 0;
      const smeMinuteFuel = smeFuel.get(bucket) || 0;
      const paeMinuteFuel = paeFuel.get(bucket) || 0;
      const saeMinuteFuel = saeFuel.get(bucket) || 0;
      // สูตรรายนาที: Main Fuel = PME + CME + SME
      const mainFuel = pmeMinuteFuel + cmeMinuteFuel + smeMinuteFuel;
      // สูตรรายนาที: Aux Fuel = PAE + SAE
      const auxFuel = paeMinuteFuel + saeMinuteFuel;
      // สูตรรายนาที: Total Fuel = Main Fuel + Aux Fuel
      const minuteFuel = mainFuel + auxFuel;

      hourData.portMainFuel += pmeMinuteFuel;
      hourData.centerMainFuel += cmeMinuteFuel;
      hourData.starboardMainFuel += smeMinuteFuel;
      hourData.portAuxFuel += paeMinuteFuel;
      hourData.starboardAuxFuel += saeMinuteFuel;
      hourData.mainFuel += mainFuel;
      hourData.auxFuel += auxFuel;

      const pme = pmeRpm.get(bucket) || 0;
      const cme = cmeRpm.get(bucket) || 0;
      const sme = smeRpm.get(bucket) || 0;
      const pae = paeRpm.get(bucket) || 0;
      const sae = saeRpm.get(bucket) || 0;
      const pps = ppsRpm.get(bucket) || 0;
      const cps = cpsRpm.get(bucket) || 0;
      const sps = spsRpm.get(bucket) || 0;

      const hasMinuteTelemetry =
        speed !== null ||
        pmeFuel.has(bucket) ||
        cmeFuel.has(bucket) ||
        smeFuel.has(bucket) ||
        paeFuel.has(bucket) ||
        saeFuel.has(bucket) ||
        pmeRpm.has(bucket) ||
        cmeRpm.has(bucket) ||
        smeRpm.has(bucket) ||
        paeRpm.has(bucket) ||
        saeRpm.has(bucket) ||
        ppsRpm.has(bucket) ||
        cpsRpm.has(bucket) ||
        spsRpm.has(bucket);
      if (hasMinuteTelemetry) {
        hourData.active = true;
      }

      if (pme >= 100) hourData.portMainRunMinutes += 1;
      if (cme >= 100) hourData.centerMainRunMinutes += 1;
      if (sme >= 100) hourData.starboardMainRunMinutes += 1;
      if (pae >= 100) hourData.portAuxRunMinutes += 1;
      if (sae >= 100) hourData.starboardAuxRunMinutes += 1;
      if (pps > 0 && pme > 0) hourData.portShaftRunMinutes += 1;
      if (cps > 0 && cme > 0) hourData.centerShaftRunMinutes += 1;
      if (sps > 0 && sme > 0) hourData.starboardShaftRunMinutes += 1;

      if (pps > 0) {
        hourData.portShaftRpmSum += pps;
        hourData.portShaftRpmCount += 1;
      }
      if (cps > 0) {
        hourData.centerShaftRpmSum += cps;
        hourData.centerShaftRpmCount += 1;
      }
      if (sps > 0) {
        hourData.starboardShaftRpmSum += sps;
        hourData.starboardShaftRpmCount += 1;
      }

    }

    // Use the same minute model and precision rules as the verified SC GLORY 3 PDF parity path.
    const fullDayWindow = completedDaily;
    const legacyModeEnd = legacyDataEnd;
    const pdfParityOptions = {
      modes: SC_GLORY_1_REPORT_PROFILE.modes,
      minuteStart,
      dataEnd: legacyModeEnd,
      completedDaily: fullDayWindow,
      minuteMs: MINUTE_MS,
      officialTotalFuel: totalFuelUsed,
      gpsSpeed: legacyGpsSpeed,
      minuteFuelAt: (minute: number) =>
        (legacyPmeFuel.get(minute) || 0) +
        (legacyCmeFuel.get(minute) || 0) +
        (legacySmeFuel.get(minute) || 0) +
        (legacyPaeFuel.get(minute) || 0) +
        (legacySaeFuel.get(minute) || 0),
      resolveModeLabel: (speed: number) => this.resolveModeFromGpsSpeed(speed),
      resolveModeKey: (label: string) => this.resolveModeProfileKey(label),
      standbyLabel: 'Standby',
      legacySinglePrecision: true,
    };

    // Use the same Historian/C# formula for every date.
    // No date-specific calibration or PDF target value is substituted here.
    const pdfParityMode = buildGpsPdfParityModeSummary(pdfParityOptions);
    const modeSummary = pdfParityMode.modeSummary as ScGlory1ModeSummaryRow[];
    const passageModeKey = this.resolveModeProfileKey('Passage');
    passageMinuteKeys.push(
      ...(pdfParityMode.minuteKeysByMode.get(passageModeKey) || []).filter(
        (minute) => minute <= minuteEnd,
      ),
    );
    const passageFuelTotal = pdfParityMode.scaledFuelByMode.get(passageModeKey) || 0;

    const passageSummary = this.buildLegacyPassageSummary(
      passageMinuteKeys,
      legacyPoints(series.get(this.tagKey(TAGS.pmeSpeed)) || []),
      legacyPoints(series.get(this.tagKey(TAGS.cmeSpeed)) || []),
      legacyPoints(series.get(this.tagKey(TAGS.smeSpeed)) || []),
      legacyPoints(series.get(this.tagKey(TAGS.ppsSpeed)) || []),
      legacyPoints(series.get(this.tagKey(TAGS.cpsSpeed)) || []),
      legacyPoints(series.get(this.tagKey(TAGS.spsSpeed)) || []),
      legacyPmeFuel,
      legacyCmeFuel,
      legacySmeFuel,
      legacyPaePassageFuel,
      legacySaeFuel,
      legacyGpsSpeed,
      passageFuelTotal,
    );

    const tracking = this.buildTrackingSummary(
      minuteStart,
      completedDaily ? legacyDataEnd : minuteEnd,
      completedDaily ? legacyGpsLat : gpsLat,
      completedDaily ? legacyGpsLong : gpsLong,
      completedDaily ? legacyGpsSpeed : gpsSpeed,
      completedDaily ? legacyGpsHead : gpsHead,
    );
    if (completedDaily) {
      // GenerateReportTracking receives TotalDis from GenerateReportFuelConsumtion.
      // That value is the sum of each displayed mode distance after 2-decimal
      // conversion, not a second independent GPS integration.
      tracking.distanceNm = this.roundLegacy2(
        modeSummary.reduce((sum, row) => sum + row.distanceNm, 0),
      );
    }

    const interpolatedHourly = hourlyAccumulators.map((item, hour): ScGlory1HourlyRow => {
      if (!item.active) {
        return {
          hour,
          active: false,
          distanceNm: null,
          speedKnots: null,
          mainFuel: null,
          auxFuel: null,
          portMainFuel: null,
          centerMainFuel: null,
          starboardMainFuel: null,
          portAuxFuel: null,
          starboardAuxFuel: null,
          portMainRunningHours: null,
          centerMainRunningHours: null,
          starboardMainRunningHours: null,
          portAuxRunningHours: null,
          starboardAuxRunningHours: null,
          portShaftRunningHours: null,
          centerShaftRunningHours: null,
          starboardShaftRunningHours: null,
          portShaftRpm: null,
          centerShaftRpm: null,
          starboardShaftRpm: null,
          totalFuel: null,
        };
      }

      return {
        hour,
        active: true,
        distanceNm: item.distanceNm,
        speedKnots: item.speedCount > 0 ? item.speedSum / item.speedCount : null,
        mainFuel: item.mainFuel,
        auxFuel: item.auxFuel,
        portMainFuel: item.portMainFuel,
        centerMainFuel: item.centerMainFuel,
        starboardMainFuel: item.starboardMainFuel,
        portAuxFuel: item.portAuxFuel,
        starboardAuxFuel: item.starboardAuxFuel,
        portMainRunningHours: item.portMainRunMinutes / 60,
        centerMainRunningHours: item.centerMainRunMinutes / 60,
        starboardMainRunningHours: item.starboardMainRunMinutes / 60,
        portAuxRunningHours: item.portAuxRunMinutes / 60,
        starboardAuxRunningHours: item.starboardAuxRunMinutes / 60,
        portShaftRunningHours: item.portShaftRunMinutes / 60,
        centerShaftRunningHours: item.centerShaftRunMinutes / 60,
        starboardShaftRunningHours: item.starboardShaftRunMinutes / 60,
        portShaftRpm: item.portShaftRpmCount > 0 ? item.portShaftRpmSum / item.portShaftRpmCount : 0,
        centerShaftRpm: item.centerShaftRpmCount > 0 ? item.centerShaftRpmSum / item.centerShaftRpmCount : 0,
        starboardShaftRpm: item.starboardShaftRpmCount > 0 ? item.starboardShaftRpmSum / item.starboardShaftRpmCount : 0,
        totalFuel: item.mainFuel + item.auxFuel,
      };
    });

    const hourly = completedDaily
      ? this.buildLegacyPdfHourlyRows(
          interpolatedHourly,
          minuteStart,
          legacyGpsSpeedPoints,
          legacySmeFuelInPoints, legacySmeFuelOutPoints,
          legacyCmeFuelInPoints, legacyCmeFuelOutPoints,
          legacyPmeFuelInPoints, legacyPmeFuelOutPoints,
          legacySaeFuelInPoints, legacySaeFuelOutPoints,
          legacyPaeFuelInPoints, legacyPaeFuelOutPoints,
        )
      : interpolatedHourly;

    // Keep every exact-minute, non-zero GPS sample for the daily chart. The
    // shared report renderer applies the legacy RptAverageSpd2 display window
    // for every vessel, so SC GLORY 1 follows the same path as the rest of the fleet.
    const speedSeries = completedDaily
      ? legacyGpsSpeedPoints
          .filter((point) => Number.isFinite(point.value) && point.value !== 0)
          .map((point) => ({ timestamp: new Date(point.timestamp.getTime()), speed: Math.fround(point.value) }))
      : this.downsampleSpeedSeries(gpsSpeed, minuteStart, minuteEnd, 1600);
    const speedForSummary = completedDaily ? legacyGpsSpeed : gpsSpeed;
    const validSpeedValues = Array.from(speedForSummary.entries())
      .filter(
        ([bucket, value]) =>
          bucket >= minuteStart && bucket <= minuteEnd && value >= 0 && Number.isFinite(value),
      )
      .map(([, value]) => value);


    return {
      periodStart: new Date(minuteStart),
      periodEnd: new Date(minuteEnd),
      loadedAt: new Date(),
      hasHistorianSamples: hasHistorianPeriodSamples(series, periodStart, periodEnd),
      coveragePercent: historianMinuteCoverage(series.get(this.tagKey(TAGS.gpsSpeed)) || [], periodStart, periodEnd),
      averageSpeed: this.average(validSpeedValues),
      maximumSpeed: this.maximum(validSpeedValues),
      engineSummary,
      shaftSummary,
      auxSummary,
      utilization,
      mainEngineFuelTotal,
      auxiliaryFuelTotal,
      totalFuelUsed,
      modeSummary,
      passageSummary,
      tracking,
      hourly,
      speedSeries,
    };
  }

  // ==================== Summary ของ Engine / Shaft / Auxiliary ====================
  // สรุป Main Engine: Average RPM, Max RPM, Running Hours และ Fuel Used
  private buildEngineSummary(
    key: ScGlory1EngineSummaryRow['key'],
    label: string,
    rpmMap: Map<number, number>,
    fuelMap: Map<number, number>,
    _elapsedHours: number,
    fuelOverride?: number,
  ): ScGlory1EngineSummaryRow {
    const rpmValues = Array.from(rpmMap.values()).filter((value) => value >= 0 && value <= 2000);
    // เงื่อนไข Running: RPM >= 100 ถือว่า Main Engine ทำงาน 1 นาที
    const runningMinutes = rpmValues.filter((value) => value >= 100).length;
    return {
      key,
      label,
      // สูตร: Average RPM = ผลรวม RPM ที่ > 0 / จำนวน Sample ที่ใช้ได้
      averageRpm: this.average(rpmValues.filter((value) => value > 0)),
      // สูตร: Maximum RPM = RPM สูงสุดของช่วง Report
      maximumRpm: this.maximum(rpmValues),
      // สูตร: Running Hours = Running Minutes / 60
      runningHours: runningMinutes / 60,
      // Fuel Used ใช้ค่า Official/Legacy ถ้ามี มิฉะนั้นรวม Fuel ราย minute
      fuelUsed: fuelOverride !== undefined ? fuelOverride : this.sumMap(fuelMap),
    };
  }

  // สรุป Shaft: Average RPM, Max RPM และ Running Hours
  private buildShaftSummary(
    key: ScGlory1ShaftSummaryRow['key'],
    label: string,
    rpmMap: Map<number, number>,
    mainEngineRpm: Map<number, number>,
  ): ScGlory1ShaftSummaryRow {
    const rpmValues = Array.from(rpmMap.values()).filter((value) => value >= 0 && value <= 800);
    let runningMinutes = 0;
    rpmMap.forEach((value, bucket) => {
      // เงื่อนไข Shaft Running: Shaft RPM > 0 และ Main Engine RPM > 0 ในเวลาเดียวกัน
      if (value > 0 && (mainEngineRpm.get(bucket) || 0) > 0) {
        runningMinutes += 1;
      }
    });
    return {
      key,
      label,
      // สูตร: Average RPM = ผลรวม RPM ที่ > 0 / จำนวน Sample ที่ใช้ได้
      averageRpm: this.average(rpmValues.filter((value) => value > 0)),
      // สูตร: Maximum RPM = RPM สูงสุดของช่วง Report
      maximumRpm: this.maximum(rpmValues),
      // สูตร: Running Hours = Running Minutes / 60
      runningHours: runningMinutes / 60,
    };
  }

  // สรุป Auxiliary Engine: Running Hours และ Fuel Used
  private buildAuxSummary(
    key: ScGlory1AuxSummaryRow['key'],
    label: string,
    rpmMap: Map<number, number>,
    fuelMap: Map<number, number>,
    fuelOverride?: number,
  ): ScGlory1AuxSummaryRow {
    const runningMinutes = Array.from(rpmMap.values()).filter((value) => value >= 100).length;
    return {
      key,
      label,
      // สูตร: Running Hours = Running Minutes / 60
      runningHours: runningMinutes / 60,
      // Fuel Used ใช้ค่า Official/Legacy ถ้ามี มิฉะนั้นรวม Fuel ราย minute
      fuelUsed: fuelOverride !== undefined ? fuelOverride : this.sumMap(fuelMap),
    };
  }


  // ==================== Passage Summary ====================
  // สรุปเฉพาะช่วง Passage ให้ตรงกับสูตร PDF/C# เดิม
  private buildLegacyPassageSummary(
    minuteKeys: readonly number[],
    pmePoints: readonly NumericPoint[],
    cmePoints: readonly NumericPoint[],
    smePoints: readonly NumericPoint[],
    ppsPoints: readonly NumericPoint[],
    cpsPoints: readonly NumericPoint[],
    spsPoints: readonly NumericPoint[],
    pmeFuel: Map<number, number>,
    cmeFuel: Map<number, number>,
    smeFuel: Map<number, number>,
    paeFuel: Map<number, number>,
    saeFuel: Map<number, number>,
    gpsSpeed: Map<number, number>,
    totalPassageFuel: number,
  ): ScGlory1PassageSummary {
    const selected = new Set(minuteKeys);
    const pmeStats = this.buildLegacyPassageCounterStats(pmePoints, selected, 8, 2000);
    const cmeStats = this.buildLegacyPassageCounterStats(cmePoints, selected, 8, 2000);
    const smeStats = this.buildLegacyPassageCounterStats(smePoints, selected, 8, 2000);
    const ppsStats = this.buildLegacyPassageCounterStats(ppsPoints, selected, 12, 800);
    const cpsStats = this.buildLegacyPassageCounterStats(cpsPoints, selected, 12, 800);
    const spsStats = this.buildLegacyPassageCounterStats(spsPoints, selected, 12, 800);

    const rawPmeFuel = this.sumSelectedMap(pmeFuel, selected);
    const rawCmeFuel = this.sumSelectedMap(cmeFuel, selected);
    const rawSmeFuel = this.sumSelectedMap(smeFuel, selected);
    const rawPaeFuel = this.sumSelectedMap(paeFuel, selected);
    const rawSaeFuel = this.sumSelectedMap(saeFuel, selected);
    // สูตร: Raw Passage Fuel = PME + CME + SME + PAE + SAE เฉพาะนาที Passage
    const rawPassageFuel = rawPmeFuel + rawCmeFuel + rawSmeFuel + rawPaeFuel + rawSaeFuel;
    // สูตร: Passage Fuel Scale = Official Passage Fuel / Raw Passage Fuel
    // ใช้ Scale เพื่อให้ Fuel รายเครื่องรวมกันตรงกับ Fuel Passage ที่ยืนยันแล้ว
    const scale = rawPassageFuel !== 0 && totalPassageFuel > 0 ? totalPassageFuel / rawPassageFuel : 1;

    const pmeFuelValue = this.roundLegacy2(rawPmeFuel * scale);
    const cmeFuelValue = this.roundLegacy2(rawCmeFuel * scale);
    const smeFuelValue = this.roundLegacy2(rawSmeFuel * scale);
    const paeFuelValue = this.roundLegacy2(rawPaeFuel * scale);
    const saeFuelValue = this.roundLegacy2(rawSaeFuel * scale);

    const speedValues = minuteKeys
      .map((bucket) => gpsSpeed.get(bucket))
      .filter((value): value is number => value !== undefined && Number.isFinite(value) && value > 12);
    const speedBandValues = speedValues.filter((value) => value >= 15 && value < 17);
    const fallbackSpeedValues = speedValues.filter((value) => value < 17);
    // สูตรหลายวัน: Average Speed = Σ(AverageSpeed ของวัน × Weight) / ΣWeight
    // โดย Weight = จำนวนนาทีของวัน × Coverage%
    const averageSpeed =
      speedBandValues.length > 0
        ? this.average(speedBandValues)
        : fallbackSpeedValues.length > 0
          ? this.maximum(fallbackSpeedValues)
          : 0;
    const gpsAverage = this.average(speedValues) || 0;
    // สูตร: Passage Hours = จำนวนนาที Passage / 60
    const passageHours = this.roundLegacy2(speedValues.length / 60);
    // สูตร: Passage Distance = Average GPS Speed × Passage Hours
    const distanceNm = this.roundLegacy2(gpsAverage * passageHours);

    return {
      mainEngines: [
        this.legacyEngineSummary('port', 'Port M/E', pmeStats, pmeFuelValue),
        this.legacyEngineSummary('center', 'Ctr. M/E', cmeStats, cmeFuelValue),
        this.legacyEngineSummary('starboard', 'Stb. M/E', smeStats, smeFuelValue),
      ],
      shafts: [
        this.legacyShaftSummary('port', 'Port Shaft', ppsStats),
        this.legacyShaftSummary('center', 'Ctr. Shaft', cpsStats),
        this.legacyShaftSummary('starboard', 'Stb. Shaft', spsStats),
      ],
      auxFuel: [
        { key: 'port', label: 'Port A/E', runningHours: 0, fuelUsed: paeFuelValue },
        { key: 'center', label: 'Ctr. A/E', runningHours: 0, fuelUsed: 0 },
        { key: 'starboard', label: 'Stb. A/E', runningHours: 0, fuelUsed: saeFuelValue },
      ],
      mainEngineFuelTotal: this.roundLegacy2(pmeFuelValue + cmeFuelValue + smeFuelValue),
      auxiliaryFuelTotal: this.roundLegacy2(paeFuelValue + saeFuelValue),
      averageSpeed: averageSpeed === null ? null : this.roundLegacy2(averageSpeed),
      distanceNm,
    };
  }

  // คำนวณ RPM และ Running Hours ของ Counter เฉพาะช่วง Passage
  private buildLegacyPassageCounterStats(
    points: readonly NumericPoint[],
    selected: ReadonlySet<number>,
    pulse: number,
    maxRpm: number,
  ): { averageRpm: number | null; maximumRpm: number | null; runningHours: number } {
    const samples = this.buildLegacyCounterSamples(points);
    let deltaSum = 0;
    let runningCount = 0;
    let maxLostAdjustedDelta = 0;

    selected.forEach((bucket) => {
      const sample = samples.get(bucket);
      if (!sample) return;
      deltaSum += sample.delta;
      if (sample.running) runningCount += 1;
      if (sample.delta / pulse <= maxRpm) {
        maxLostAdjustedDelta = Math.max(maxLostAdjustedDelta, sample.delta / Math.max(1, sample.lost));
      }
    });

    return {
      // สูตร Legacy: Average RPM = (ΣDelta / Pulse) / จำนวน Running Sample
      averageRpm: runningCount > 0 ? (deltaSum / pulse) / runningCount : 0,
      // สูตร Legacy: Maximum RPM = Max Delta ที่ปรับช่วงข้อมูลหาย / Pulse
      maximumRpm: maxLostAdjustedDelta > 0 ? maxLostAdjustedDelta / pulse : 0,
      // สูตร: Running Hours = Running Sample / 60
      runningHours: runningCount / 60,
    };
  }
  
  // แปลง Counter ดิบเป็น Delta สำหรับใช้คำนวณ RPM แบบ Legacy
  private buildLegacyCounterSamples(points: readonly NumericPoint[]): Map<number, LegacyCounterSample> {
    const result = new Map<number, LegacyCounterSample>();
    const sorted = [...points].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    let seen = 0;
    let lost = 1;
    let previous = 0;

    for (const point of sorted) {
      const value = point.value;
      if (!Number.isFinite(value)) continue;
      if (value !== 0) {
        if (seen === 0) {
          previous = value;
        } else if (value > previous) {
          // สูตรพื้นฐาน Counter: Delta = Counter ปัจจุบัน - Counter ก่อนหน้า
          const delta = value - previous;
          result.set(this.floorToMinute(point.timestamp).getTime(), { delta, lost, running: true });
          previous = value;
        } else {
          previous = value;
        }
        lost = 1;
        seen += 1;
      } else {
        lost += 1;
      }
    }
    return result;
  }

  // ==================== สูตร RPM / Running Hours แบบ Legacy ====================
  // คำนวณ Engine RPM/Running Hours แบบ Legacy ให้ตรง PDF เดิม
  private calculateLegacySpeedSummary(
    points: readonly NumericPoint[],
    start: number,
    end: number,
    pulse: number,
    maxRpm: number,
  ): { averageRpm: number | null; maximumRpm: number | null; runningHours: number } {
    const values = this.buildExactValueMap(points);
    let initialized = false;
    let lost = 1;
    let previous = 0;
    let previousRunStatus = false;
    let deltaSum = 0;
    let averageCount = 0;
    let maxRawDelta = 0;
    let runningMinutes = 0;

    for (let minute = start; minute <= end; minute += MINUTE_MS) {
      const value = values.get(minute) || 0;
      if (value !== 0) {
        if (!initialized) {
          previous = value;
          initialized = true;
          continue;
        }

        previousRunStatus = false;
        if (value > previous) {
          // สูตรพื้นฐาน Counter: Delta = Counter ปัจจุบัน - Counter ก่อนหน้า
          const delta = value - previous;
          if (delta / pulse <= maxRpm) {
            if (lost > 1) {
              maxRawDelta = Math.max(maxRawDelta, delta / lost);
              lost = 1;
            } else {
              maxRawDelta = Math.max(maxRawDelta, delta);
            }
            deltaSum += delta;
            averageCount += 1;
          }

          // CalSpeedSummary counts a running minute from the unadjusted delta.
          // เงื่อนไข Main Engine Running: Delta / Pulse >= 100 RPM
          if (delta / pulse >= 100) {
            runningMinutes += 1;
          }
          previousRunStatus = true;
        }
        previous = value;
      } else if (previousRunStatus) {
        // Legacy behavior assumes the engine keeps running while a counter sample
        // is temporarily missing after a running sample.
        runningMinutes += 1;
        lost += 1;
      }
    }

    return {
      // สูตร Legacy: Average RPM = (ΣDelta / Pulse) / จำนวน Sample ที่ผ่านเงื่อนไข
      averageRpm: averageCount > 0 ? (deltaSum / pulse) / averageCount : 0,
      // สูตร Legacy: Maximum RPM = Max Delta / Pulse
      maximumRpm: maxRawDelta > 0 ? maxRawDelta / pulse : 0,
      // สูตร: Running Hours = Running Minutes / 60
      runningHours: runningMinutes / 60,
    };
  }

  // คำนวณ Shaft RPM/Running Hours แบบ Legacy ให้ตรง PDF เดิม
  private calculateLegacyShaftSpeedSummary(
    points: readonly NumericPoint[],
    start: number,
    end: number,
    pulse: number,
    maxRpm: number,
  ): { averageRpm: number | null; maximumRpm: number | null; runningHours: number } {
    const values = this.buildExactValueMap(points);
    let initialized = false;
    let lost = 1;
    let previous = 0;
    let previousRunStatus = false;
    let deltaSum = 0;
    let averageCount = 0;
    let maxRawDelta = 0;
    let runningMinutes = 0;

    for (let minute = start; minute <= end; minute += MINUTE_MS) {
      const value = values.get(minute) || 0;
      if (value !== 0) {
        if (!initialized) {
          previous = value;
          initialized = true;
          continue;
        }

        previousRunStatus = false;
        if (value > previous) {
          // สูตรพื้นฐาน Counter: Delta = Counter ปัจจุบัน - Counter ก่อนหน้า
          const delta = value - previous;
          if (delta / pulse <= maxRpm) {
            if (lost > 1) {
              maxRawDelta = Math.max(maxRawDelta, delta / lost);
              lost = 1;
            } else {
              maxRawDelta = Math.max(maxRawDelta, delta);
            }
            deltaSum += delta;
            averageCount += 1;
          }

          // CalSpeedShaftSummary increments running hour for every positive
          // counter movement, even when that movement is rejected for RPM stats.
          runningMinutes += 1;
          previousRunStatus = true;
        }
        previous = value;
      } else if (previousRunStatus) {
        runningMinutes += 1;
        lost += 1;
      }
    }

    return {
      // สูตร Legacy: Average RPM = (ΣDelta / Pulse) / จำนวน Sample ที่ผ่านเงื่อนไข
      averageRpm: averageCount > 0 ? (deltaSum / pulse) / averageCount : 0,
      // สูตร Legacy: Maximum RPM = Max Delta / Pulse
      maximumRpm: maxRawDelta > 0 ? maxRawDelta / pulse : 0,
      // สูตร: Running Hours = Running Minutes / 60
      runningHours: runningMinutes / 60,
    };
  }

  // คำนวณชั่วโมงทำงานของ Shaft โดยเทียบกับสถานะ Main Engine
  private calculateLegacyShaftRunningHours(
    mainEnginePoints: readonly NumericPoint[],
    shaftPoints: readonly NumericPoint[],
    start: number,
    end: number,
  ): number {
    const mainValues = this.buildExactValueMap(mainEnginePoints);
    const shaftValues = this.buildExactValueMap(shaftPoints);
    const mainRunningMinutes = new Set<number>();

    let mainInitialized = false;
    let mainPrevious = 0;
    let mainPreviousRunStatus = false;
    for (let minute = start; minute <= end; minute += MINUTE_MS) {
      const value = mainValues.get(minute) || 0;
      if (value !== 0) {
        if (!mainInitialized) {
          mainPrevious = value;
          mainInitialized = true;
          continue;
        }
        mainPreviousRunStatus = false;
        if (value > mainPrevious) {
          mainRunningMinutes.add(minute);
          mainPreviousRunStatus = true;
        }
        mainPrevious = value;
      } else if (mainPreviousRunStatus) {
        mainRunningMinutes.add(minute);
      }
    }

    let shaftInitialized = false;
    let shaftPrevious = 0;
    let shaftPreviousRunStatus = false;
    let runningMinutes = 0;
    for (let minute = start; minute <= end; minute += MINUTE_MS) {
      const value = shaftValues.get(minute) || 0;
      if (value !== 0) {
        if (!shaftInitialized) {
          shaftPrevious = value;
          shaftInitialized = true;
          continue;
        }
        shaftPreviousRunStatus = false;
        if (value > shaftPrevious && mainRunningMinutes.has(minute)) {
          runningMinutes += 1;
          shaftPreviousRunStatus = true;
        }
        shaftPrevious = value;
      } else if (shaftPreviousRunStatus) {
        runningMinutes += 1;
      }
    }

    return runningMinutes / 60;
  }

  // สร้าง Map เฉพาะค่า Timestamp ที่ใช้ในการคำนวณแบบ Exact
  private buildExactValueMap(points: readonly NumericPoint[]): Map<number, number> {
    const result = new Map<number, number>();
    for (const point of points) {
      const time = point.timestamp.getTime();
      if (!Number.isFinite(time) || time % MINUTE_MS !== 0) continue;
      result.set(time, point.value);
    }
    return result;
  }

  // จัดรูปผลลัพธ์ Main Engine ที่คำนวณจากสูตร Legacy
  private legacyEngineSummary(
    key: ScGlory1EngineSummaryRow['key'],
    label: string,
    stats: { averageRpm: number | null; maximumRpm: number | null; runningHours: number },
    fuelUsed: number,
  ): ScGlory1EngineSummaryRow {
    return { key, label, ...stats, fuelUsed };
  }

  // จัดรูปผลลัพธ์ Shaft ที่คำนวณจากสูตร Legacy
  private legacyShaftSummary(
    key: ScGlory1ShaftSummaryRow['key'],
    label: string,
    stats: { averageRpm: number | null; maximumRpm: number | null; runningHours: number },
  ): ScGlory1ShaftSummaryRow {
    return { key, label, ...stats };
  }

  // รวมค่าใน Map เฉพาะนาทีที่ถูกเลือก
  private sumSelectedMap(map: Map<number, number>, selected: ReadonlySet<number>): number {
    let sum = 0;
    selected.forEach((bucket) => {
      sum += map.get(bucket) || 0;
    });
    return sum;
  }

  // สร้างชุดข้อมูล Speed Performance ให้เหมือน PDF เดิม
  private buildLegacyPdfSpeedPerformanceSeries(
    gpsPoints: readonly NumericPoint[],
  ): ScGlory1SpeedPoint[] {
    return [...gpsPoints]
      .filter((point) => Number.isFinite(point.value) && point.value !== 0)
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime())
      .map((point) => {
        const date = point.timestamp;
        const hour = date.getHours();
        const minute = date.getMinutes();
        const visibleWindow =
          (hour >= 5 && hour < 9) ||
          (hour === 9 && minute === 0) ||
          (hour >= 15 && hour < 19) ||
          (hour === 19 && minute === 0);
        return {
          timestamp: new Date(date.getTime()),
          speed: visibleWindow ? point.value : 0,
        };
      });
  }

  // ==================== Hourly Report / Tracking ====================
  // สร้างข้อมูลรายชั่วโมง 24 ชั่วโมงตามสูตร PDF เดิม
  private buildLegacyPdfHourlyRows(
    fallback: readonly ScGlory1HourlyRow[],
    reportStart: number,
    gpsPoints: readonly NumericPoint[],
    smeIn: readonly NumericPoint[],
    smeOut: readonly NumericPoint[],
    cmeIn: readonly NumericPoint[],
    cmeOut: readonly NumericPoint[],
    pmeIn: readonly NumericPoint[],
    pmeOut: readonly NumericPoint[],
    saeIn: readonly NumericPoint[],
    saeOut: readonly NumericPoint[],
    paeIn: readonly NumericPoint[],
    paeOut: readonly NumericPoint[],
  ): ScGlory1HourlyRow[] {
    const speedSum = Array.from({ length: 24 }, () => 0);
    const speedCount = Array.from({ length: 24 }, () => 0);

    for (const point of gpsPoints) {
      if (!Number.isFinite(point.value) || point.value === 0) continue;
      const timestamp = point.timestamp.getTime();
      const hour = timestamp === reportStart
        ? 0
        : new Date(timestamp - MINUTE_MS).getHours();
      speedSum[hour] += point.value;
      speedCount[hour] += 1;
    }

    const smeInDelta = this.buildLegacyHourlyTotalizerDeltaMap(smeIn, 3000, true, 50);
    const smeOutDelta = this.buildLegacyHourlyTotalizerDeltaMap(smeOut, 3000, true, 50);
    const cmeInDelta = this.buildLegacyHourlyTotalizerDeltaMap(cmeIn, 3000, false, 0);
    const cmeOutDelta = this.buildLegacyHourlyTotalizerDeltaMap(cmeOut, 3000, false, 0);
    const pmeInDelta = this.buildLegacyHourlyTotalizerDeltaMap(pmeIn, 3000, false, 0);
    const pmeOutDelta = this.buildLegacyHourlyTotalizerDeltaMap(pmeOut, 3000, false, 0);
    const saeInDelta = this.buildLegacyHourlyTotalizerDeltaMap(saeIn, 1000, false, 0);
    const saeOutDelta = this.buildLegacyHourlyTotalizerDeltaMap(saeOut, 1000, false, 0);
    const paeInDelta = this.buildLegacyHourlyTotalizerDeltaMap(paeIn, 1000, false, 0);
    const paeOutDelta = this.buildLegacyHourlyTotalizerDeltaMap(paeOut, 1000, false, 0);

    const sumByHour = (values: ReadonlyMap<number, number>): number[] => {
      const result = Array.from({ length: 24 }, () => 0);
      values.forEach((value, timestamp) => {
        const hour = new Date(timestamp - MINUTE_MS).getHours();
        result[hour] += value;
      });
      return result;
    };

    const smeInHour = sumByHour(smeInDelta);
    const smeOutHour = sumByHour(smeOutDelta);
    const cmeInHour = sumByHour(cmeInDelta);
    const cmeOutHour = sumByHour(cmeOutDelta);
    const pmeInHour = sumByHour(pmeInDelta);
    const pmeOutHour = sumByHour(pmeOutDelta);
    const saeInHour = sumByHour(saeInDelta);
    const saeOutHour = sumByHour(saeOutDelta);
    const paeInHour = sumByHour(paeInDelta);
    const paeOutHour = sumByHour(paeOutDelta);

    return Array.from({ length: 24 }, (_, hour) => {
      const base = fallback[hour];
      // สูตรรายชั่วโมง: Average Speed = ΣSpeed / จำนวน GPS Sample ในชั่วโมงนั้น
      const speed = speedCount[hour] > 0 ? speedSum[hour] / speedCount[hour] : 0;
      // สูตรรายชั่วโมง: Distance = Average Speed × (จำนวน GPS Sample / 60)
      const distance = speed * (speedCount[hour] / 60);
      const starboardMain = smeInHour[hour] > smeOutHour[hour]
        ? smeInHour[hour] - smeOutHour[hour]
        : 0;
      const centerMain = cmeInHour[hour] > cmeOutHour[hour]
        ? cmeInHour[hour] - cmeOutHour[hour]
        : 0;
      const portMain = pmeInHour[hour] > pmeOutHour[hour]
        ? pmeInHour[hour] - pmeOutHour[hour]
        : 0;
      const starboardAux = saeInHour[hour] > saeOutHour[hour]
        ? saeInHour[hour] - saeOutHour[hour]
        : 0;
      const portAux = paeInHour[hour] > paeOutHour[hour]
        ? paeInHour[hour] - paeOutHour[hour]
        : 0;
      // สูตรรายชั่วโมง: Main Fuel = PME + CME + SME
      const mainFuel = starboardMain + centerMain + portMain;
      // สูตรรายชั่วโมง: Aux Fuel = PAE + SAE
      const auxFuel = starboardAux + portAux;
      const active =
        speedCount[hour] > 0 ||
        mainFuel !== 0 ||
        auxFuel !== 0 ||
        Boolean(base?.active);

      return {
        ...(base || {
          hour,
          active: false,
          distanceNm: null,
          speedKnots: null,
          mainFuel: null,
          auxFuel: null,
          portMainFuel: null,
          centerMainFuel: null,
          starboardMainFuel: null,
          portAuxFuel: null,
          starboardAuxFuel: null,
          portMainRunningHours: null,
          centerMainRunningHours: null,
          starboardMainRunningHours: null,
          portAuxRunningHours: null,
          starboardAuxRunningHours: null,
          portShaftRunningHours: null,
          centerShaftRunningHours: null,
          starboardShaftRunningHours: null,
          portShaftRpm: null,
          centerShaftRpm: null,
          starboardShaftRpm: null,
          totalFuel: null,
        }),
        hour,
        active,
        distanceNm: distance,
        speedKnots: speed,
        mainFuel,
        auxFuel,
        portMainFuel: portMain,
        centerMainFuel: centerMain,
        starboardMainFuel: starboardMain,
        portAuxFuel: portAux,
        starboardAuxFuel: starboardAux,
        // สูตรรายชั่วโมง: Total Fuel = Main Fuel + Aux Fuel
        totalFuel: mainFuel + auxFuel,
      };
    });
  }

  // คำนวณ Delta ของ Fuel Totalizer สำหรับ Hourly Report
  private buildLegacyHourlyTotalizerDeltaMap(
    points: readonly NumericPoint[],
    maximumDelta: number,
    recoverAfterRejectedJump: boolean,
    recoveryMaximumDelta: number,
  ): Map<number, number> {
    const result = new Map<number, number>();
    const sorted = [...points].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    let index = 0;
    let previous = 0;
    let previousAfterLost = 0;

    for (const point of sorted) {
      const value = point.value;
      if (!Number.isFinite(value) || value === 0) continue;

      if (index === 0) {
        previous = value;
        index += 1;
        continue;
      }

      if (value > previous) {
        // สูตรพื้นฐาน Counter: Delta = Counter ปัจจุบัน - Counter ก่อนหน้า
        const delta = value - previous;
        if (delta <= maximumDelta) {
          result.set(point.timestamp.getTime(), delta);
          previous = value;
          previousAfterLost = 0;
        } else if (recoverAfterRejectedJump) {
          if (previousAfterLost !== 0 && previousAfterLost < value) {
            const recoveredDelta = value - previousAfterLost;
            if (recoveredDelta <= recoveryMaximumDelta) {
              result.set(point.timestamp.getTime(), recoveredDelta);
              previous = value;
              previousAfterLost = 0;
            } else {
              previousAfterLost = value;
            }
          }
          // Mirrors the final assignment in the C# rejected-jump branch.
          previousAfterLost = value;
        }
      } else if (index === 1) {
        previous = value;
      } else if (value >= 500 && value <= 20_000) {
        previous = value;
      }
      index += 1;
    }

    return result;
  }
//------------------------------------------------------------------------------------------------//
  // สร้างเส้นทางเรือจาก Latitude/Longitude พร้อมคำนวณระยะทาง
  private buildTrackingSummary(
    minuteStart: number,
    minuteEnd: number,
    latitude: Map<number, number>,
    longitude: Map<number, number>,
    speed: Map<number, number>,
    heading: Map<number, number>,
  ): ScGlory1TrackingSummary {
    const route: ScGlory1TrackingPoint[] = [];
    for (let bucket = minuteStart; bucket <= minuteEnd; bucket += MINUTE_MS) {
      const lat = latitude.get(bucket);
      const lng = longitude.get(bucket);
      if (
        lat === undefined ||
        lng === undefined ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180 ||
        (lat === 0 && lng === 0)
      ) {
        continue;
      }
      route.push({
        timestamp: new Date(bucket),
        latitude: lat,
        longitude: lng,
        speed: speed.get(bucket) ?? null,
        heading: heading.get(bucket) ?? null,
      });
    }

    const compactRoute = this.downsampleRoute(route, 300);
    const distanceNm = Array.from(speed.entries())
      .filter(([bucket, value]) => bucket >= minuteStart && bucket <= minuteEnd && value >= 0)
      // สูตร Tracking Distance = Σ(Speed ของแต่ละนาที / 60)
      .reduce((sum, [, value]) => sum + value / 60, 0);

    return {
      begin: route[0] || null,
      end: route[route.length - 1] || null,
      distanceNm,
      route: compactRoute,
    };
  }

  /**
   * Reproduces SCReportingService.GetRawData's exact DataTable timestamp join.
   * Completed Daily PDF has only whole-minute rows. Non-grid records must be
   * discarded BEFORE any totalizer delta calculation, otherwise they can move
   * fuel from one speed Mode to another while leaving the daily total unchanged.
   */

  // ==================== Exact-Minute / PDF Parity ====================
  // กรองข้อมูลให้เหลือเฉพาะเวลาที่ตรงกับกริดนาทีของ PDF เดิม
  private filterLegacyExactMinutePoints(
    points: readonly NumericPoint[],
    start: number,
    end: number,
  ): NumericPoint[] {
    const exactByMinute = new Map<number, NumericPoint>();

    for (const point of points) {
      const timestamp = point?.timestamp;
      if (!(timestamp instanceof Date)) continue;
      const time = timestamp.getTime();
      if (!Number.isFinite(time)) continue;

      // C# uses: DataTable.Select("TimeStamp = '" + DateTime + "'").
      // DateTime.ToString() keeps seconds but does not include fractional seconds.
      // Therefore xx:xx:00.123 is compared as xx:xx:00 and can hit the minute
      // grid row, while xx:xx:23.xxx cannot. Reproduce that instead of requiring
      // epoch % 60000 === 0, which incorrectly discarded valid PDF samples.
      if (timestamp.getSeconds() !== 0) continue;
      const normalized = new Date(time);
      normalized.setMilliseconds(0);
      const minute = normalized.getTime();
      if (minute < start || minute > end) continue;

      // Multiple records that stringify to the same legacy second overwrite the
      // same DataRow. With the sorted historian stream, the final record wins.
      exactByMinute.set(minute, { timestamp: normalized, value: point.value });
    }

    return Array.from(exactByMinute.values()).sort(
      (a, b) => a.timestamp.getTime() - b.timestamp.getTime(),
    );
  }

  // สร้าง GPS Map แบบ float32 เพื่อให้ precision เหมือน C# System.Single
  private buildLegacySingleInstantMap(points: readonly NumericPoint[]): Map<number, number> {
    const result = new Map<number, number>();
    for (const point of points) {
      const time = point.timestamp.getTime();
      if (!Number.isFinite(time) || !Number.isFinite(point.value)) continue;
      result.set(time, Math.fround(point.value));
    }
    return result;
  }

  // จัดข้อมูล Historian เป็น Map<เวลาเป็นนาที, ค่า>
  private buildInstantMap(points: readonly NumericPoint[]): Map<number, number> {
    const result = new Map<number, number>();
    for (const point of points) {
      const bucket = this.floorToMinute(point.timestamp).getTime();
      result.set(bucket, point.value);
    }
    return result;
  }

  // ==================== สูตร Counter / RPM / Fuel ====================
  // แปลง Counter ของ Engine/Shaft เป็น RPM ราย minute
  private buildCounterRateMap(
    points: readonly NumericPoint[],
    pulse: number,
    maxRpm: number,
  ): Map<number, number> {
    const result = new Map<number, number>();
    const sorted = [...points].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1];
      const current = sorted[index];
      const previousBucket = this.floorToMinute(previous.timestamp).getTime();
      const currentBucket = this.floorToMinute(current.timestamp).getTime();
      const gapMinutes = Math.max(1, Math.round((currentBucket - previousBucket) / MINUTE_MS));
      if (gapMinutes > MAX_INTERPOLATION_GAP_MINUTES) {
        continue;
      }
      const delta = current.value - previous.value;
      if (!Number.isFinite(delta) || delta <= 0) {
        continue;
      }
      // สูตร RPM = (Counter ปัจจุบัน - Counter ก่อนหน้า) / Pulse / GapMinutes
      const rpm = delta / pulse / gapMinutes;
      if (!Number.isFinite(rpm) || rpm < 0 || rpm > maxRpm) {
        continue;
      }
      for (let minute = 1; minute <= gapMinutes; minute += 1) {
        result.set(previousBucket + minute * MINUTE_MS, rpm);
      }
    }
    return result;
  }

  // คำนวณ Fuel Used รวมทั้งวันจาก Fuel IN และ Fuel OUT แบบ Legacy
  private buildLegacyDailyFuelTotal(
    supplyPoints: readonly NumericPoint[],
    returnPoints: readonly NumericPoint[],
    spanLimit = 8000,
    stepLimit = 300,
  ): number {
    // CalFLowTotalSME/SME3 use a strict step for FIN and an inclusive step
    // for FOUT. Keep that asymmetry because values exactly at the threshold
    // are handled differently by the original report service.
    const supply = this.buildLegacyTotalizerSpan(
      supplyPoints, spanLimit, stepLimit, false,
    );
    const returned = this.buildLegacyTotalizerSpan(
      returnPoints, spanLimit, stepLimit, true,
    );
    // สูตร Daily Fuel Used = Fuel IN Span - Fuel OUT Span
    const total = supply - returned;
    return Number.isFinite(total) ? total : 0;
  }

  // หาช่วงการเพิ่มของ Totalizer พร้อมกรองค่ากระโดดผิดปกติ
  private buildLegacyTotalizerSpan(
    points: readonly NumericPoint[],
    spanLimit: number,
    stepLimit: number,
    inclusiveStep: boolean,
  ): number {
    const sorted = [...points].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    let minimum = 0;
    let maximum = 0;

    for (const point of sorted) {
      const value = point.value;
      if (!Number.isFinite(value) || value <= 0) continue;
      if (minimum === 0) {
        if (value < 100_000_000) minimum = value;
        continue;
      }
      if (value - minimum >= spanLimit) continue;
      const validStep = (delta: number) =>
        inclusiveStep ? delta <= stepLimit : delta < stepLimit;
      if (maximum > 0) {
        if (value > maximum && validStep(value - maximum)) maximum = value;
      } else if (validStep(value - minimum)) {
        maximum = value;
      }
    }

    // สูตร Totalizer Span = Maximum Valid Counter - Minimum Valid Counter
    return maximum - minimum;
  }

  // คำนวณ Fuel Used ราย minute จาก Delta ของ Fuel IN และ Fuel OUT
  private buildLegacyFuelDeltaMap(
    supplyPoints: readonly NumericPoint[],
    returnPoints: readonly NumericPoint[],
    supplyMaxDelta: number,
    returnMaxDelta: number,
  ): Map<number, number> {
    const supply = this.buildLegacyTotalizerDeltaMap(supplyPoints, supplyMaxDelta);
    const returned = this.buildLegacyTotalizerDeltaMap(returnPoints, returnMaxDelta);
    const buckets = new Set<number>([...supply.keys(), ...returned.keys()]);
    const result = new Map<number, number>();
    buckets.forEach((bucket) => {
      // สูตร Fuel ราย minute = Delta Fuel IN - Delta Fuel OUT
      result.set(bucket, (supply.get(bucket) || 0) - (returned.get(bucket) || 0));
    });
    return result;
  }

  // คำนวณ Delta ของ Fuel Totalizer ตามพฤติกรรม C# เดิม
  private buildLegacyTotalizerDeltaMap(
    points: readonly NumericPoint[],
    maximumDelta: number,
  ): Map<number, number> {
    const result = new Map<number, number>();
    const sorted = [...points].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    let nonZeroIndex = 0;
    let previous = 0;
    let previousAfterLost = 0;

    for (const point of sorted) {
      const value = point.value;
      // GetDataFuelConsumption() skips only exact zero. Other non-zero samples
      // still advance legacy index i, which affects the special i == 1 repair.
      if (!Number.isFinite(value) || value === 0) continue;
      if (nonZeroIndex === 0) {
        previous = value;
        nonZeroIndex += 1;
        continue;
      }

      const bucket = point.timestamp.getTime();
      if (!Number.isFinite(bucket) || bucket % MINUTE_MS !== 0) {
        nonZeroIndex += 1;
        continue;
      }
      if (value > previous) {
        // สูตรพื้นฐาน Counter: Delta = Counter ปัจจุบัน - Counter ก่อนหน้า
        const delta = value - previous;
        if (delta <= maximumDelta) {
          result.set(bucket, delta);
          previous = value;
          previousAfterLost = 0;
        } else {
          if (previousAfterLost !== 0 && previousAfterLost < value) {
            result.set(bucket, value - previousAfterLost);
            previous = value;
            previousAfterLost = 0;
          }
          // This assignment deliberately follows the legacy code, including its
          // post-recovery write, because the PDF service uses the same behavior.
          previousAfterLost = value;
        }
      } else if (nonZeroIndex === 1) {
        previous = value;
      } else if (value >= 500 && value <= 20_000) {
        previous = value;
      }
      nonZeroIndex += 1;
    }

    return result;
  }

  // ปัดค่าทศนิยม 2 ตำแหน่งให้เหมือนระบบเดิม
  private roundLegacy2(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  // สร้าง Fuel Used ราย minute สำหรับ UI/กราฟ
  private buildFuelMap(
    supplyPoints: readonly NumericPoint[],
    returnPoints: readonly NumericPoint[],
  ): Map<number, number> {
    const supply = this.buildTotalizerDeltaMap(supplyPoints);
    const returned = this.buildTotalizerDeltaMap(returnPoints);
    const buckets = new Set<number>([...supply.keys(), ...returned.keys()]);
    const result = new Map<number, number>();
    buckets.forEach((bucket) => {
      const value = (supply.get(bucket) || 0) - (returned.get(bucket) || 0);
      result.set(bucket, Math.max(0, Number.isFinite(value) ? value : 0));
    });
    return result;
  }

  // คำนวณ Delta ของ Totalizer และกระจายค่าข้ามช่องว่างสั้น ๆ
  private buildTotalizerDeltaMap(points: readonly NumericPoint[]): Map<number, number> {
    const result = new Map<number, number>();
    const sorted = [...points].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1];
      const current = sorted[index];
      const previousBucket = this.floorToMinute(previous.timestamp).getTime();
      const currentBucket = this.floorToMinute(current.timestamp).getTime();
      const gapMinutes = Math.max(1, Math.round((currentBucket - previousBucket) / MINUTE_MS));
      if (gapMinutes > MAX_INTERPOLATION_GAP_MINUTES) {
        continue;
      }
      const delta = current.value - previous.value;
      if (!Number.isFinite(delta) || delta < 0 || delta > 3000) {
        continue;
      }
      // สูตรเมื่อข้อมูลหายช่วงสั้น: Fuel ต่อ minute = Delta Totalizer / GapMinutes
      const perMinute = delta / gapMinutes;
      for (let minute = 1; minute <= gapMinutes; minute += 1) {
        const bucket = previousBucket + minute * MINUTE_MS;
        result.set(bucket, (result.get(bucket) || 0) + perMinute);
      }
    }
    return result;
  }

  // ตรวจว่า Response เป็นรูปแบบ Legacy Historian Bundle หรือไม่
  private isLegacyHistorianBundle(
    response: any,
  ): response is Array<{ __legacyTagName: string; __legacyResponse: any }> {
    return (
      Array.isArray(response) &&
      response.every(
        (item) =>
          item &&
          typeof item === 'object' &&
          typeof item.__legacyTagName === 'string' &&
          Object.prototype.hasOwnProperty.call(item, '__legacyResponse'),
      )
    );
  }

  // แยก Legacy Historian Bundle ออกเป็น Series ของแต่ละ Tag
  private extractLegacyHistorianBundle(
    bundle: Array<{ __legacyTagName: string; __legacyResponse: any }>,
    requestedTags: readonly string[],
  ): Map<string, NumericPoint[]> {
    const result = new Map<string, NumericPoint[]>();
    requestedTags.forEach((tag) => result.set(this.tagKey(tag), []));

    for (const item of bundle) {
      const tagName = item.__legacyTagName;
      const singleSeries = this.extractHistorianSeries(item.__legacyResponse, [tagName], true);
      const key = this.tagKey(tagName);
      const points = singleSeries.get(key) || [];
      result.set(key, [...(result.get(key) || []), ...points]);
    }

    return this.sortSeries(result);
  }

  // ==================== แปลงข้อมูล Historian Response ====================
  // แปลง Response จาก API หลายรูปแบบให้เป็น Series มาตรฐาน
  private extractHistorianSeries(
    response: any,
    requestedTags: readonly string[],
    legacyUtcTimestamps = false,
  ): Map<string, NumericPoint[]> {
    if (this.isLegacyHistorianBundle(response)) {
      return this.extractLegacyHistorianBundle(response, requestedTags);
    }
    const result = new Map<string, NumericPoint[]>();
    requestedTags.forEach((tag) => result.set(this.tagKey(tag), []));

    let source = this.parseJson(response);
    source = this.unwrapResponse(source);

    if (Array.isArray(source) && source.length > 0 && this.looksLikeMultiValueRecord(source[0])) {
      source.forEach((record: any) => {
        const timestamp = legacyUtcTimestamps
          ? this.parseLegacyHistorianDate(this.getRecordTimestamp(record))
          : this.parseDate(this.getRecordTimestamp(record));
        const values = record?.Values || record?.values;
        if (!timestamp || !Array.isArray(values)) return;
        values.forEach((rawValue: any, index: number) => {
          const tagName = this.getTagName(rawValue) || requestedTags[index];
          const value = this.parseNumber(this.getRecordValue(rawValue) ?? rawValue);
          if (!tagName || value === null) return;
          this.pushSeriesPoint(result, tagName, timestamp, value);
        });
      });
      return this.sortSeries(result);
    }

    const seriesArray = this.toSeriesArray(source);
    seriesArray.forEach((series: any, index: number) => {
      const fallbackTag = requestedTags[index] || '';
      const tagName = this.getTagName(series) || fallbackTag;
      const records = this.extractRecords(series);

      if (records.length === 0 && this.looksLikeFlatRecord(series)) {
        const timestamp = legacyUtcTimestamps
          ? this.parseLegacyHistorianDate(this.getRecordTimestamp(series))
          : this.parseDate(this.getRecordTimestamp(series));
        const value = this.parseNumber(this.getRecordValue(series));
        if (timestamp && value !== null && tagName) {
          this.pushSeriesPoint(result, tagName, timestamp, value);
        }
        return;
      }

      records.forEach((record: any) => {
        const timestamp = legacyUtcTimestamps
          ? this.parseLegacyHistorianDate(this.getRecordTimestamp(record))
          : this.parseDate(this.getRecordTimestamp(record));
        const value = this.parseNumber(this.getRecordValue(record));
        const recordTag = this.getTagName(record) || tagName;
        if (!timestamp || value === null || !recordTag) return;
        this.pushSeriesPoint(result, recordTag, timestamp, value);
      });
    });

    return this.sortSeries(result);
  }

  // เพิ่มข้อมูล 1 จุดเข้า Series ของ Tag ที่ตรงกัน
  private pushSeriesPoint(
    result: Map<string, NumericPoint[]>,
    tagName: string,
    timestamp: Date,
    value: number,
  ): void {
    const key = this.tagKey(tagName);
    const targetKey = result.has(key)
      ? key
      : Array.from(result.keys()).find((candidate) => key.endsWith(candidate) || candidate.endsWith(key));
    if (!targetKey) return;
    result.get(targetKey)!.push({ timestamp, value });
  }

  // ลบ Timestamp ซ้ำและเรียงข้อมูลตามเวลา
  private sortSeries(series: Map<string, NumericPoint[]>): Map<string, NumericPoint[]> {
    series.forEach((points, key) => {
      const deduped = new Map<number, NumericPoint>();
      points.forEach((point) => deduped.set(point.timestamp.getTime(), point));
      series.set(
        key,
        Array.from(deduped.values()).sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime()),
      );
    });
    return series;
  }

  // แปลง JSON string เป็น Object อย่างปลอดภัย
  private parseJson(value: any): any {
    if (typeof value !== 'string') return value;
    const text = value.trim();
    if (!text) return [];
    try {
      return JSON.parse(text);
    } catch {
      return [];
    }
  }

  // แกะ Wrapper ของ API เพื่อดึงข้อมูลจริง
  private unwrapResponse(source: any): any {
    if (!source || Array.isArray(source) || typeof source !== 'object') return source;
    const candidates = [
      source.data,
      source.Data,
      source.result,
      source.Result,
      source.results,
      source.Results,
      source.records,
      source.Records,
      source.items,
      source.Items,
      source.values,
      source.Values,
      source.tags,
      source.Tags,
      source.HistorianValues,
      source.historianValues,
      source.history,
      source.History,
      source.payload,
      source.Payload,
    ];
    return candidates.find((candidate) => Array.isArray(candidate)) ?? source;
  }

  // แปลงข้อมูล Response ให้เป็น Array ของ Series
  private toSeriesArray(source: any): any[] {
    if (Array.isArray(source)) {
      if (source.length > 0 && this.looksLikeFlatRecord(source[0]) && this.getTagName(source[0])) {
        const grouped = new Map<string, any[]>();
        source.forEach((record) => {
          const tag = this.getTagName(record) || 'unknown';
          if (!grouped.has(tag)) grouped.set(tag, []);
          grouped.get(tag)!.push(record);
        });
        return Array.from(grouped.entries()).map(([TagName, records]) => ({ TagName, records }));
      }
      return source;
    }

    if (source && typeof source === 'object') {
      return Object.entries(source)
        .map(([key, value]) => {
          if (Array.isArray(value)) return { TagName: key, records: value };
          if (value && typeof value === 'object') return { ...(value as object), TagName: this.getTagName(value) || key };
          return null;
        })
        .filter(Boolean);
    }
    return [];
  }

  // ดึง Record ภายใน Series โดยรองรับชื่อ Field หลายรูปแบบ
  private extractRecords(series: any): any[] {
    const candidates = [
      series?.records,
      series?.Records,
      series?.values,
      series?.Values,
      Array.isArray(series?.Value) ? series.Value : null,
      series?.data,
      series?.Data,
      series?.items,
      series?.Items,
      series?.points,
      series?.Points,
      series?.history,
      series?.History,
      series?.HistorianValues,
      series?.historianValues,
      series?.ValueList,
      series?.valueList,
    ];
    return candidates.find((candidate) => Array.isArray(candidate)) || [];
  }

  // อ่านชื่อ Historian Tag จาก Response
  private getTagName(item: any): string {
    if (!item) return '';
    if (typeof item === 'string') return item;
    return String(
      item.tagName ||
        item.TagName ||
        item.HistorianTagName ||
        item.historianTagName ||
        item.HistorianTag ||
        item.historianTag ||
        item.PointName ||
        item.pointName ||
        item.Name ||
        item.name ||
        item.tag ||
        item.Tag ||
        '',
    ).trim();
  }

  // อ่าน Timestamp จาก Record
  private getRecordTimestamp(record: any): any {
    return (
      record?.TimeStamp ??
      record?.Timestamp ??
      record?.timeStamp ??
      record?.timestamp ??
      record?.Time ??
      record?.time ??
      record?.DateTime ??
      record?.datetime ??
      record?.Date ??
      record?.date ??
      record?.x ??
      null
    );
  }

  // อ่านค่าตัวเลขจาก Record
  private getRecordValue(record: any): any {
    if (!record || typeof record !== 'object') return record;
    return (
      record.Value ??
      record.value ??
      record.Data ??
      record.data ??
      record.Val ??
      record.val ??
      record.NumericValue ??
      record.numericValue ??
      record.IValue ??
      record.iValue ??
      record.y ??
      null
    );
  }

  // ตรวจว่า Object เป็น Historian Record แบบแถวเดียวหรือไม่
  private looksLikeFlatRecord(item: any): boolean {
    return !!item && typeof item === 'object' && this.getRecordTimestamp(item) !== null && this.getRecordValue(item) !== null;
  }

  // ตรวจว่า Record มีหลายค่าใน Timestamp เดียวหรือไม่
  private looksLikeMultiValueRecord(item: any): boolean {
    return (
      !!item &&
      typeof item === 'object' &&
      this.getRecordTimestamp(item) !== null &&
      Array.isArray(item?.Values || item?.values) &&
      !this.getTagName(item)
    );
  }

  // แปลง Timestamp หลายรูปแบบให้เป็น Date
  private parseDate(value: any): Date | null {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    if (typeof value === 'number' && Number.isFinite(value)) {
      const millis = Math.abs(value) < 10_000_000_000 ? value * 1000 : value;
      const date = new Date(millis);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    const text = String(value).trim();
    const dotNet = /\/Date\(([-+]?\d+)/.exec(text);
    if (dotNet) {
      const date = new Date(Number(dotNet[1]));
      return Number.isNaN(date.getTime()) ? null : date;
    }
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  // แปลงเวลา Legacy ให้ตรงกับพฤติกรรมระบบ C# เดิม
  private parseLegacyHistorianDate(value: any): Date | null {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return this.parseDate(value);
    }

    const text = String(value).trim();
    const dotNet = /\/Date\(([-+]?\d+)/.exec(text);
    if (dotNet) {
      const date = new Date(Number(dotNet[1]));
      return Number.isNaN(date.getTime()) ? null : date;
    }

    if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(text)) {
      return this.parseDate(text);
    }

    // SCReportingService applies TimeStamp.AddHours(7). Parsing a naive logger
    // timestamp as UTC produces the same +07:00 alignment in the Thailand UI.
    const parts = /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,7}))?)?$/.exec(text);
    if (parts) {
      const milliseconds = Number(`0.${parts[7] || '0'}`) * 1000;
      const date = new Date(Date.UTC(
        Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]),
        Number(parts[4]), Number(parts[5]), Number(parts[6] || 0), Math.floor(milliseconds),
      ));
      return Number.isNaN(date.getTime()) ? null : date;
    }

    return this.parseDate(text);
  }

  // ==================== กราฟ / Route / Mode / Utility ====================
  // ลดจำนวนจุด Speed สำหรับกราฟ เพื่อให้ UI ไม่หนัก
  private downsampleSpeedSeries(
    speed: Map<number, number>,
    start: number,
    end: number,
    maxPoints: number,
  ): ScGlory1SpeedPoint[] {
    const points = Array.from(speed.entries())
      .filter(([bucket, value]) => bucket >= start && bucket <= end && value >= 0 && Number.isFinite(value))
      .sort((a, b) => a[0] - b[0]);
    if (points.length <= maxPoints) {
      return points.map(([bucket, value]) => ({ timestamp: new Date(bucket), speed: value }));
    }
    const step = Math.max(1, Math.ceil(points.length / maxPoints));
    return points.filter((_, index) => index % step === 0).map(([bucket, value]) => ({ timestamp: new Date(bucket), speed: value }));
  }

  // ลดจำนวน Speed Point โดยยังเก็บจุดสุดท้าย
  private downsampleSpeedPoints(
    source: readonly ScGlory1SpeedPoint[],
    maxPoints: number,
  ): ScGlory1SpeedPoint[] {
    const points = [...source]
      .filter(
        (point) =>
          point?.timestamp instanceof Date &&
          Number.isFinite(point.timestamp.getTime()) &&
          Number.isFinite(point.speed) &&
          point.speed >= 0,
      )
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
    if (points.length <= maxPoints) return points;
    const step = Math.max(1, Math.ceil(points.length / maxPoints));
    const result = points.filter((_, index) => index % step === 0);
    const last = points[points.length - 1];
    if (result[result.length - 1] !== last) result.push(last);
    return result;
  }

  // ลดจำนวนจุด Route ก่อนแสดงบนแผนที่
  private downsampleRoute(route: readonly ScGlory1TrackingPoint[], maxPoints: number): ScGlory1TrackingPoint[] {
    if (route.length <= maxPoints) return [...route];
    const step = Math.max(1, Math.ceil(route.length / maxPoints));
    const result = route.filter((_, index) => index % step === 0);
    const last = route[route.length - 1];
    if (result[result.length - 1] !== last) result.push(last);
    return result;
  }


  // หา key ของ Mode จากชื่อ Mode
  private resolveModeProfileKey(label: string): string {
    const normalized = this.normalizeIdentity(label);
    const mode = SC_GLORY_1_REPORT_PROFILE.modes.find(
      (item) => this.normalizeIdentity(item.label) === normalized,
    );
    return mode?.key || SC_GLORY_1_REPORT_PROFILE.modes[0].key;
  }

  // ตัดสิน Mode ของเรือจากช่วงความเร็ว GPS
  private resolveModeFromGpsSpeed(speed: number | null): string | null {
    if (speed === null || !Number.isFinite(speed)) return null;
    if (speed <= 2) return 'Standby';
    if (speed <= 3.5) return 'Cargo Operation';
    if (speed <= 10) return 'Manoeuvring';
    if (speed <= 12) return 'Sea Passage Economics';
    return 'Passage';
  }

  // สร้างข้อความอธิบายเหตุผลของ Mode ปัจจุบัน
  private buildModeReason(speed: number | null, mode: string): string {
    if (speed === null) return 'SC GLORY 1 mode is unavailable because GPS speed is missing.';
    return `Derived from ${SC_GLORY_1_MODE_HISTORIAN_TAG}: ${speed.toFixed(2)} kn matches the SC GLORY 1 report rule for ${mode}.`;
  }

  // แปลงข้อมูลให้เป็น number ถ้าใช้ไม่ได้ให้คืน null
  private parseNumber(rawValue: unknown): number | null {
    return parseHistorianNumber(rawValue);
  }

  // ตรวจว่า Profile/Alias/Prefix เป็นของ SC GLORY 1 หรือไม่
  private isScGlory1Profile(id: unknown, aliases: unknown, prefixes: unknown): boolean {
    const candidates = [
      id,
      ...(Array.isArray(aliases) ? aliases : []),
      ...(Array.isArray(prefixes) ? prefixes : []),
    ];
    return candidates.some((value) => this.normalizeIdentity(value) === 'scglory1');
  }

  // ปรับชื่อให้เป็นรูปแบบมาตรฐานสำหรับเปรียบเทียบ
  private normalizeIdentity(value: unknown): string {
    return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  }

  // ปรับชื่อ Historian Tag ให้เป็น key มาตรฐาน
  private tagKey(value: string): string {
    return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');
  }

  // ตัดวินาทีและมิลลิวินาทีออก ให้เหลือระดับนาที
  private floorToMinute(value: Date): Date {
    const result = new Date(value);
    result.setSeconds(0, 0);
    return result;
  }

  // จัดรูป Date เป็นข้อความสำหรับส่ง Historian API
  private formatHistorianRequestTime(value: Date): string {
    const pad = (part: number): string => String(part).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
  }

  // หาค่าเฉลี่ยของข้อมูลที่ถูกต้อง
  private average(values: readonly number[]): number | null {
    const valid = values.filter((value) => Number.isFinite(value));
    // สูตร Average = ΣValue / จำนวน Value ที่ถูกต้อง
    return valid.length > 0 ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
  }

  // หาค่าสูงสุดของข้อมูลที่ถูกต้อง
  private maximum(values: readonly number[]): number | null {
    const valid = values.filter((value) => Number.isFinite(value));
    return valid.length > 0 ? Math.max(...valid) : null;
  }

  // รวมค่าบวกทั้งหมดภายใน Map
  private sumMap(values: Map<number, number>): number {
    let total = 0;
    values.forEach((value) => {
      if (Number.isFinite(value) && value > 0) total += value;
    });
    return total;
  }

  // คำนวณเปอร์เซ็นต์และจำกัดผลลัพธ์ไว้ 0-100%
  private percent(value: number, total: number): number {
    if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
    // สูตร Percent = (Value / Total) × 100 และจำกัดไว้ 0-100%
    return Math.max(0, Math.min(100, (value / total) * 100));
  }

  // คำนวณเปอร์เซ็นต์ของค่าหนึ่งเทียบกับอีกค่าหนึ่ง
  private ratioPercent(value: number, total: number): number {
    if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
    // สูตร Ratio % = (Value / Total) × 100
    return Math.max(0, (value / total) * 100);
  }
}
