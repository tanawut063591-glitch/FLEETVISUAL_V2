import { historianMinuteCoverage, parseHistorianNumber, hasHistorianPeriodSamples, observedMonthlyReports } from '../../common/historian-coverage';
import { buildMonthlyDailySlots } from '../../common/monthly-day-slots';
import { Injectable } from '@angular/core';
import { Observable, from, of, throwError } from 'rxjs';
import { catchError, finalize, map, mergeMap, shareReplay, tap, toArray } from 'rxjs/operators';

import { NewHttpClientService } from '../../../../../shared/services/http-client1.service';
import { resetReportCacheForAuthChange, setBoundedReportCache } from '../../common/report-cache.util';
import { reportDayConcurrency, reportPeriodCacheTtlMs } from '../../common/report-load-policy';
import {
  LiveReportProfileDocument,
  LiveReportSnapshot,
} from '../../../models/live-report.model';
import {
  VesselModeHistoryConfig,
  VesselReportAdapter,
} from '../../common/vessel-report-adapter';
import { exactMinutePoints } from '../../common/legacy-daily-fuel';
import {
  buildGpsPdfParityModeSummary,
  isCompletedDailyWindow,
} from '../../common/pdf-mode-parity';
import {
  SC_PAILIN_MODE_HISTORIAN_TAG,
  SC_PAILIN_REPORT_PROFILE,
} from './sc-pailin-report.profile';

export interface ScPailinEngineSummaryRow {
  key: 'port' | 'center' | 'starboard';
  label: string;
  averageRpm: number | null;
  maximumRpm: number | null;
  runningHours: number;
  fuelUsed: number;
}

export interface ScPailinShaftSummaryRow {
  key: 'port' | 'center' | 'starboard';
  label: string;
  averageRpm: number | null;
  maximumRpm: number | null;
  runningHours: number;
}

export interface ScPailinAuxSummaryRow {
  key: 'port' | 'center' | 'starboard';
  label: string;
  runningHours: number;
  fuelUsed: number;
}

export interface ScPailinUtilizationRow {
  label: string;
  port: number;
  center: number;
  starboard: number;
}

export interface ScPailinModeSummaryRow {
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

export interface ScPailinPassageSummary {
  mainEngines: ScPailinEngineSummaryRow[];
  shafts: ScPailinShaftSummaryRow[];
  auxFuel: ScPailinAuxSummaryRow[];
  mainEngineFuelTotal: number;
  auxiliaryFuelTotal: number;
  averageSpeed: number | null;
  distanceNm: number;
}

export interface ScPailinTrackingPoint {
  timestamp: Date;
  latitude: number;
  longitude: number;
  speed: number | null;
  heading: number | null;
}

export interface ScPailinTrackingSummary {
  begin: ScPailinTrackingPoint | null;
  end: ScPailinTrackingPoint | null;
  distanceNm: number;
  route: ScPailinTrackingPoint[];
}

export interface ScPailinHourlyRow {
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
  centerAuxFuel: number | null;
  starboardAuxFuel: number | null;
  portMainRunningHours: number | null;
  centerMainRunningHours: number | null;
  starboardMainRunningHours: number | null;
  portAuxRunningHours: number | null;
  centerAuxRunningHours: number | null;
  starboardAuxRunningHours: number | null;
  portShaftRunningHours: number | null;
  centerShaftRunningHours: number | null;
  starboardShaftRunningHours: number | null;
  portShaftRpm: number | null;
  centerShaftRpm: number | null;
  starboardShaftRpm: number | null;
  totalFuel: number | null;
}

export interface ScPailinSpeedPoint {
  timestamp: Date;
  speed: number;
}

export interface ScPailinDailyUiReport {
  hasHistorianSamples?: boolean;
  periodStart: Date;
  periodEnd: Date;
  loadedAt: Date;
  coveragePercent: number;
  averageSpeed: number | null;
  maximumSpeed: number | null;
  engineSummary: ScPailinEngineSummaryRow[];
  shaftSummary: ScPailinShaftSummaryRow[];
  auxSummary: ScPailinAuxSummaryRow[];
  utilization: ScPailinUtilizationRow[];
  mainEngineFuelTotal: number;
  auxiliaryFuelTotal: number;
  totalFuelUsed: number;
  modeSummary: ScPailinModeSummaryRow[];
  passageSummary: ScPailinPassageSummary;
  tracking: ScPailinTrackingSummary;
  hourly: ScPailinHourlyRow[];
  speedSeries: ScPailinSpeedPoint[];
}

export type ScPailinUiPeriodKind = 'day' | 'range' | 'month';

export interface ScPailinDailyTrendRow {
  date: Date;
  totalFuelUsed: number;
  mainEngineFuelTotal: number;
  auxiliaryFuelTotal: number;
  distanceNm: number;
  coveragePercent: number;
  modeRunningHours: number;
}

export interface ScPailinPeriodUiReport extends ScPailinDailyUiReport {
  periodKind: ScPailinUiPeriodKind;
  dayCount: number;
  dailyTrend: ScPailinDailyTrendRow[];
}

interface NumericPoint {
  timestamp: Date;
  value: number;
}

interface ReportCacheEntry {
  value: ScPailinDailyUiReport;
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
  centerAuxFuel: number;
  starboardAuxFuel: number;
  portMainRunMinutes: number;
  centerMainRunMinutes: number;
  starboardMainRunMinutes: number;
  portAuxRunMinutes: number;
  centerAuxRunMinutes: number;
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

const MINUTE_MS = 60_000;
const COMPLETED_REPORT_CACHE_TTL_MS = 6 * 60 * 60_000;
const LIVE_REPORT_CACHE_TTL_MS = 30_000;
const MAX_INTERPOLATION_GAP_MINUTES = 5;
const MAX_PERIOD_DAYS = 31;

const TAGS = {
  gpsSpeed: 'A07-VES-GPS-SPEED',
  gpsLat: 'A07-VES-GPS-LAT',
  gpsLong: 'A07-VES-GPS-LONG',
  gpsHead: 'A07-VES-GPS-HEAD',
  pmeSpeed: 'A07-PME-SPD',
  smeSpeed: 'A07-SME-SPD',
  ppsSpeed: 'A07-PPS-SPD',
  spsSpeed: 'A07-SPS-SPD',
  paeSpeed: 'A07-PAE-SPD',
  caeSpeed: 'A07-CAE-SPD',
  saeSpeed: 'A07-SAE-SPD',
  pmeFuelIn: 'A07-PME-FIN-VTOTAL',
  pmeFuelOut: 'A07-PME-FOUT-VTOTAL',
  smeFuelIn: 'A07-SME-FIN-VTOTAL',
  smeFuelOut: 'A07-SME-FOUT-VTOTAL',
  paeFuelIn: 'A07-PAE-FIN-VTOTAL',
  paeFuelOut: 'A07-PAE-FOUT-VTOTAL',
  caeFuelIn: 'A07-CAE-FIN-VTOTAL',
  caeFuelOut: 'A07-CAE-FOUT-VTOTAL',
  saeFuelIn: 'A07-SAE-FIN-VTOTAL',
  saeFuelOut: 'A07-SAE-FOUT-VTOTAL',
} as const;

const ALL_TAGS = Object.values(TAGS);


// SC PAILIN uses the same four-band GPS minute model family as SC WINTER / SC CHOLUEDEE.
// Keep SC PAILIN's verified Passage boundary at 7 kn: the original PDF can report Passage
// average speed below 8 kn (for example 7.50 kn on 02-Oct-2026), so copying CHOLUEDEE's
// final 8-kn boundary would move valid Passage minutes into Manoeuvring.
const SC_PAILIN_MODE_SPEED = {
  standbyUpperExclusive: 1,
  cargoUpperExclusive: 3,
  passageLowerInclusive: 7,
} as const;

@Injectable({ providedIn: 'root' })
export class ScPailinReportService implements VesselReportAdapter {
  readonly id = 'sc-pailin';
  readonly serviceLabel = 'SC PAILIN Report Service';
  readonly profileLabel = SC_PAILIN_REPORT_PROFILE.label;

  private readonly detailedReportCache = new Map<string, ReportCacheEntry>();
  private readonly detailedReportInFlight = new Map<string, Observable<ScPailinDailyUiReport>>();
  private readonly periodReportCache = new Map<string, { value: ScPailinPeriodUiReport; expiresAt: number }>();
  private readonly periodReportInFlight = new Map<string, Observable<ScPailinPeriodUiReport>>();
  private readonly reportCacheSession = { token: null as string | null };

  constructor(private newHttp: NewHttpClientService) {}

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

    return candidates.some((value) => {
      const normalized = this.normalizeIdentity(value);
      return normalized === 'scpailin' || normalized === 'a07';
    });
  }

  prepareProfileDocument(baseDocument: LiveReportProfileDocument): LiveReportProfileDocument {
    const profiles = (baseDocument?.profiles || []).filter(
      (profile) => !this.isScPailinProfile(profile?.id, profile?.aliases, profile?.prefixes),
    );

    return {
      ...baseDocument,
      profiles: [...profiles, SC_PAILIN_REPORT_PROFILE],
    };
  }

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
        sourceReport: SC_PAILIN_REPORT_PROFILE.sourceReport || snapshot.sourceReport,
        currentMode: null,
        currentModeRawValue: speed === null ? null : String(speed),
        modeSourceTag: SC_PAILIN_MODE_HISTORIAN_TAG,
        modeSource: 'unavailable',
        modeConfidence: null,
        modeReason: 'SC PAILIN operating mode requires a valid GPS speed value.',
        modes: SC_PAILIN_REPORT_PROFILE.modes.map((mode) => ({
          key: mode.key,
          label: mode.label,
          isCurrent: false,
        })),
      };
    }

    return {
      ...snapshot,
      profileLabel: this.profileLabel,
      sourceReport: SC_PAILIN_REPORT_PROFILE.sourceReport || snapshot.sourceReport,
      currentMode: modeLabel,
      currentModeRawValue: speed === null ? null : String(speed),
      modeSourceTag: SC_PAILIN_MODE_HISTORIAN_TAG,
      modeSource: 'estimated-telemetry',
      modeConfidence: 'high',
      modeReason: this.buildModeReason(speed, modeLabel),
      modes: SC_PAILIN_REPORT_PROFILE.modes.map((mode) => ({
        key: mode.key,
        label: mode.label,
        isCurrent: this.normalizeIdentity(mode.label) === this.normalizeIdentity(modeLabel),
      })),
    };
  }

  getModeHistoryConfig(snapshot: LiveReportSnapshot): VesselModeHistoryConfig {
    const enabled = snapshot.tracking.currentSpeed !== null;
    return {
      enabled,
      kind: enabled ? 'derived' : 'none',
      sourceTag: enabled ? SC_PAILIN_MODE_HISTORIAN_TAG : null,
      eyebrow: 'SC PAILIN DAILY REPORT',
      title: 'Mode Summary',
      description: 'Operating mode is derived from the SC PAILIN GPS-speed bands used by the legacy daily report.',
      qualityLabel: 'Derived · SC PAILIN report rule',
    };
  }

  resolveHistorianModeLabel(rawValue: unknown): string | null {
    return this.resolveModeFromGpsSpeed(this.parseNumber(rawValue));
  }

  loadDetailedDailyReport(
    periodStart: Date,
    periodEnd: Date,
    force = false,
  ): Observable<ScPailinDailyUiReport> {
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

    // Completed Daily UI must read the historian exactly like SCReportingService/PDF:
    // one tag per loggergethistorianvalues request, including next-day 00:00.
    const historianRequest$: Observable<any> = completedDaily
      ? this.newHttp.getConsistentPdfParityHistorianValues(
          requestStartText,
          requestEndText,
          requestTags,
          force,
        )
      : this.newHttp.getHistorianValues(requestStartText, requestEndText, requestTags);

    const request$ = historianRequest$.pipe(
        map((response) => this.buildDetailedDailyReport(response, start, end)),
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

  loadPeriodReport(
    periodStart: Date,
    periodEnd: Date,
    periodKind: ScPailinUiPeriodKind = 'range',
    force = false,
  ): Observable<ScPailinPeriodUiReport> {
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

  clearDetailedDailyReportCache(): void {
    this.detailedReportCache.clear();
    this.periodReportCache.clear();
  }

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

  private aggregatePeriodReports(
    reports: readonly ScPailinDailyUiReport[],
    periodStart: Date,
    periodEnd: Date,
    periodKind: ScPailinUiPeriodKind,
  ): ScPailinPeriodUiReport {
    if (reports.length === 0) {
      throw new Error('EMPTY_REPORT_PERIOD');
    }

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

    const engineSummary = (['port', 'starboard'] as const).map((key) => {
      const rows = reports
        .map((report) => report.engineSummary.find((row) => row.key === key))
        .filter((row): row is ScPailinEngineSummaryRow => !!row);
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
      } satisfies ScPailinEngineSummaryRow;
    });

    const shaftSummary = (['port', 'starboard'] as const).map((key) => {
      const rows = reports
        .map((report) => report.shaftSummary.find((row) => row.key === key))
        .filter((row): row is ScPailinShaftSummaryRow => !!row);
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
      } satisfies ScPailinShaftSummaryRow;
    });

    const auxSummary = (['port', 'center', 'starboard'] as const).map((key) => {
      const rows = reports
        .map((report) => report.auxSummary.find((row) => row.key === key))
        .filter((row): row is ScPailinAuxSummaryRow => !!row);
      return {
        key,
        label: rows[0]?.label || `${key} A/E`,
        runningHours: rows.reduce((sum, row) => sum + row.runningHours, 0),
        fuelUsed: rows.reduce((sum, row) => sum + row.fuelUsed, 0),
      } satisfies ScPailinAuxSummaryRow;
    });

    const mainEngineFuelTotal = engineSummary.reduce((sum, row) => sum + row.fuelUsed, 0);
    const auxiliaryFuelTotal = auxSummary.reduce((sum, row) => sum + row.fuelUsed, 0);
    const totalFuelUsed = mainEngineFuelTotal + auxiliaryFuelTotal;

    const portEngine = engineSummary.find((row) => row.key === 'port');
    const starboardEngine = engineSummary.find((row) => row.key === 'starboard');
    const portShaft = shaftSummary.find((row) => row.key === 'port');
    const starboardShaft = shaftSummary.find((row) => row.key === 'starboard');
    const utilization: ScPailinUtilizationRow[] = [
      {
        label: 'M/E Engine Utilized (%)',
        port: this.percent(portEngine?.runningHours || 0, totalElapsedHours),
        center: Number.NaN,
        starboard: this.percent(starboardEngine?.runningHours || 0, totalElapsedHours),
      },
      {
        label: 'Shaft Utilized (%)',
        port: this.percent(portShaft?.runningHours || 0, totalElapsedHours),
        center: Number.NaN,
        starboard: this.percent(starboardShaft?.runningHours || 0, totalElapsedHours),
      },
      {
        label: 'Shaft per M/E Engine Utilized (%)',
        port: this.ratioPercent(portShaft?.runningHours || 0, portEngine?.runningHours || 0),
        center: Number.NaN,
        starboard: this.ratioPercent(starboardShaft?.runningHours || 0, starboardEngine?.runningHours || 0),
      },
    ];

    const totalObservedModeHours = reports.reduce(
      (sum, report) =>
        sum + report.modeSummary.reduce((modeSum, row) => modeSum + Math.max(0, row.runningHours), 0),
      0,
    );
    const totalObservedModeFuel = reports.reduce(
      (sum, report) =>
        sum + report.modeSummary.reduce((modeSum, row) => modeSum + Math.max(0, row.fuelUsed), 0),
      0,
    );
    const modeSummary = SC_PAILIN_REPORT_PROFILE.modes.map((profileMode) => {
      const rows = reports
        .map((report) => report.modeSummary.find((row) => row.key === profileMode.key))
        .filter((row): row is ScPailinModeSummaryRow => !!row);
      const fuelUsed = rows.reduce((sum, row) => sum + row.fuelUsed, 0);
      const runningHours = rows.reduce((sum, row) => sum + row.runningHours, 0);
      const distanceNm = rows.reduce((sum, row) => sum + row.distanceNm, 0);
      return {
        key: profileMode.key,
        label: profileMode.label,
        fuelUsed,
        fuelPercent: totalObservedModeFuel > 0 ? (fuelUsed / totalObservedModeFuel) * 100 : 0,
        runningHours,
        runningPercent:
          totalObservedModeHours > 0 ? (runningHours / totalObservedModeHours) * 100 : 0,
        distanceNm,
        litresPerNm: distanceNm > 0 ? fuelUsed / distanceNm : null,
        litresPerHour: runningHours > 0 ? fuelUsed / runningHours : null,
      } satisfies ScPailinModeSummaryRow;
    });
    // A one-day UI report must preserve the already verified daily values exactly.
    // Re-aggregating the same row can introduce small percentage/LPH rounding drift.
    const pdfParityModeSummary =
      calendarReports.length === 1
        ? reports[0].modeSummary.map((row) => ({ ...row }))
        : modeSummary;


    const passageReports = reports.map((report) => report.passageSummary);
    const passageMainEngines = (['port', 'starboard'] as const).map((key) => {
      const rows = passageReports
        .map((report) => report.mainEngines.find((row) => row.key === key))
        .filter((row): row is ScPailinEngineSummaryRow => !!row);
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
      } satisfies ScPailinEngineSummaryRow;
    });
    const passageShafts = (['port', 'starboard'] as const).map((key) => {
      const rows = passageReports
        .map((report) => report.shafts.find((row) => row.key === key))
        .filter((row): row is ScPailinShaftSummaryRow => !!row);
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
      } satisfies ScPailinShaftSummaryRow;
    });
    const passageAuxFuel = (['port', 'center', 'starboard'] as const).map((key) => {
      const rows = passageReports
        .map((report) => report.auxFuel.find((row) => row.key === key))
        .filter((row): row is ScPailinAuxSummaryRow => !!row);
      return {
        key,
        label: rows[0]?.label || `${key} A/E`,
        runningHours: rows.reduce((sum, row) => sum + row.runningHours, 0),
        fuelUsed: rows.reduce((sum, row) => sum + row.fuelUsed, 0),
      } satisfies ScPailinAuxSummaryRow;
    });
    const passageDistanceNm = passageReports.reduce((sum, report) => sum + report.distanceNm, 0);
    const passageAverageSpeedWeight = passageReports.reduce(
      (sum, report) => sum + (report.averageSpeed !== null ? Math.max(report.distanceNm, 0.01) : 0),
      0,
    );
    const passageSummary: ScPailinPassageSummary = {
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
    const tracking: ScPailinTrackingSummary = {
      begin: reports.find((report) => !!report.tracking.begin)?.tracking.begin || null,
      end: [...reports].reverse().find((report) => !!report.tracking.end)?.tracking.end || null,
      distanceNm: reports.reduce((sum, report) => sum + report.tracking.distanceNm, 0),
      route,
    };

    const hourly = Array.from({ length: 24 }, (_, hour): ScPailinHourlyRow => {
      const rows = reports
        .map((report) => report.hourly.find((row) => row.hour === hour))
        .filter((row): row is ScPailinHourlyRow => !!row && row.active);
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
          centerAuxFuel: null,
          starboardAuxFuel: null,
          portMainRunningHours: null,
          centerMainRunningHours: null,
          starboardMainRunningHours: null,
          portAuxRunningHours: null,
          centerAuxRunningHours: null,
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

      const sumNullable = (selector: (row: ScPailinHourlyRow) => number | null): number =>
        rows.reduce((sum, row) => sum + (selector(row) || 0), 0);
      const averageNullable = (selector: (row: ScPailinHourlyRow) => number | null): number | null => {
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
        centerAuxFuel: sumNullable((row) => row.centerAuxFuel),
        starboardAuxFuel: sumNullable((row) => row.starboardAuxFuel),
        portMainRunningHours: sumNullable((row) => row.portMainRunningHours),
        centerMainRunningHours: sumNullable((row) => row.centerMainRunningHours),
        starboardMainRunningHours: sumNullable((row) => row.starboardMainRunningHours),
        portAuxRunningHours: sumNullable((row) => row.portAuxRunningHours),
        centerAuxRunningHours: sumNullable((row) => row.centerAuxRunningHours),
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
    const dailyTrend: ScPailinDailyTrendRow[] = calendarReports.map((report) => ({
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

  private buildDetailedDailyReport(
    response: any,
    periodStart: Date,
    periodEnd: Date,
  ): ScPailinDailyUiReport {
    const series = this.extractHistorianSeries(response, ALL_TAGS);
    const minuteStart = this.floorToMinute(periodStart).getTime();
    const minuteEnd = Math.max(minuteStart + MINUTE_MS, this.floorToMinute(periodEnd).getTime());
    const completedDaily = isCompletedDailyWindow(
      this.floorToMinute(periodStart),
      this.floorToMinute(periodEnd),
      MINUTE_MS,
    );
    const pdfModeDataEnd = completedDaily
      ? minuteStart + 24 * 60 * MINUTE_MS
      : minuteEnd;
    const minuteCount = Math.max(1, Math.floor((minuteEnd - minuteStart) / MINUTE_MS) + 1);

    const gpsSpeedPoints = series.get(this.tagKey(TAGS.gpsSpeed)) || [];
    const gpsSpeed = this.buildInstantMap(gpsSpeedPoints);
    // The PDF's dtRawData uses exact minute equality; do not floor a 10:15:23
    // historian row into 10:15:00 for mode allocation.
    const pdfModeGpsSpeed = this.buildExactMinuteInstantMap(gpsSpeedPoints);
    const gpsLat = this.buildInstantMap(series.get(this.tagKey(TAGS.gpsLat)) || []);
    const gpsLong = this.buildInstantMap(series.get(this.tagKey(TAGS.gpsLong)) || []);
    const gpsHead = this.buildInstantMap(series.get(this.tagKey(TAGS.gpsHead)) || []);
    // SC PAILIN legacy counter configuration: M/E = 30 pulses, shaft = 10, A/E = 2.
    const pmeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.pmeSpeed)) || [], 30, 1600);
    const smeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.smeSpeed)) || [], 30, 1600);
    const ppsRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.ppsSpeed)) || [], 10, 800);
    const spsRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.spsSpeed)) || [], 10, 800);
    const paeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.paeSpeed)) || [], 2, 1600);
    const caeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.caeSpeed)) || [], 2, 1600);
    const saeRpm = this.buildCounterRateMap(series.get(this.tagKey(TAGS.saeSpeed)) || [], 2, 1600);

    // SC PAILIN fuel totalizers use the legacy 300-unit normal-increment guard.
    const pmeFuel = this.buildFuelMap(
      series.get(this.tagKey(TAGS.pmeFuelIn)) || [],
      series.get(this.tagKey(TAGS.pmeFuelOut)) || [],
      300,
    );
    const smeFuel = this.buildFuelMap(
      series.get(this.tagKey(TAGS.smeFuelIn)) || [],
      series.get(this.tagKey(TAGS.smeFuelOut)) || [],
      300,
    );
    const paeFuel = this.buildFuelMap(
      series.get(this.tagKey(TAGS.paeFuelIn)) || [],
      series.get(this.tagKey(TAGS.paeFuelOut)) || [],
      300,
    );
    const caeFuel = this.buildFuelMap(
      series.get(this.tagKey(TAGS.caeFuelIn)) || [],
      series.get(this.tagKey(TAGS.caeFuelOut)) || [],
      300,
    );
    const saeFuel = this.buildFuelMap(
      series.get(this.tagKey(TAGS.saeFuelIn)) || [],
      series.get(this.tagKey(TAGS.saeFuelOut)) || [],
      300,
    );

    const elapsedHours = Math.max(
      MINUTE_MS / 3_600_000,
      (minuteEnd - minuteStart + MINUTE_MS) / 3_600_000,
    );
    const engineSummary: ScPailinEngineSummaryRow[] = [
      this.buildEngineSummary('port', 'Port M/E', pmeRpm, pmeFuel, elapsedHours),
      this.buildEngineSummary('starboard', 'Stb. M/E', smeRpm, smeFuel, elapsedHours),
    ];

    const portMainSummary = engineSummary.find((row) => row.key === 'port');
    if (portMainSummary) {
      portMainSummary.averageRpm = 0;
      portMainSummary.maximumRpm = 0;
    }

    const shaftSummary: ScPailinShaftSummaryRow[] = [
      this.buildShaftSummary('port', 'Port Shaft', ppsRpm, pmeRpm),
      this.buildShaftSummary('starboard', 'Stb. Shaft', spsRpm, smeRpm),
    ];

    const auxSummary: ScPailinAuxSummaryRow[] = [
      this.buildAuxSummary('port', 'Port A/E', paeRpm, paeFuel),
      this.buildAuxSummary('center', 'Ctr. A/E', caeRpm, caeFuel),
      this.buildAuxSummary('starboard', 'Stb. A/E', saeRpm, saeFuel),
    ];

    // Engine Summary in the legacy PDF does NOT sum interpolated minute deltas.
    // SCPailin.CalFLowTotalSME uses first/last accepted totalizer values from the
    // exact-minute dtRawData grid. Reproduce that rule and use those official
    // totals everywhere downstream (including mode scaling).
    const legacyFuelTotals = {
      pme: this.calculateLegacyFlowTotal(
        series.get(this.tagKey(TAGS.pmeFuelIn)) || [],
        series.get(this.tagKey(TAGS.pmeFuelOut)) || [],
      ),
      sme: this.calculateLegacyFlowTotal(
        series.get(this.tagKey(TAGS.smeFuelIn)) || [],
        series.get(this.tagKey(TAGS.smeFuelOut)) || [],
      ),
      pae: this.calculateLegacyFlowTotal(
        series.get(this.tagKey(TAGS.paeFuelIn)) || [],
        series.get(this.tagKey(TAGS.paeFuelOut)) || [],
      ),
      cae: this.calculateLegacyFlowTotal(
        series.get(this.tagKey(TAGS.caeFuelIn)) || [],
        series.get(this.tagKey(TAGS.caeFuelOut)) || [],
      ),
      sae: this.calculateLegacyFlowTotal(
        series.get(this.tagKey(TAGS.saeFuelIn)) || [],
        series.get(this.tagKey(TAGS.saeFuelOut)) || [],
      ),
    };
    const portMain = engineSummary.find((row) => row.key === 'port');
    const starboardMain = engineSummary.find((row) => row.key === 'starboard');
    const portAux = auxSummary.find((row) => row.key === 'port');
    const centerAux = auxSummary.find((row) => row.key === 'center');
    const starboardAux = auxSummary.find((row) => row.key === 'starboard');
    if (portMain) portMain.fuelUsed = legacyFuelTotals.pme;
    if (starboardMain) starboardMain.fuelUsed = legacyFuelTotals.sme;
    if (portAux) portAux.fuelUsed = legacyFuelTotals.pae;
    if (centerAux) centerAux.fuelUsed = legacyFuelTotals.cae;
    if (starboardAux) starboardAux.fuelUsed = legacyFuelTotals.sae;

    const mainEngineFuelTotal = engineSummary.reduce((sum, row) => sum + row.fuelUsed, 0);
    const auxiliaryFuelTotal = auxSummary.reduce((sum, row) => sum + row.fuelUsed, 0);
    const totalFuelUsed = mainEngineFuelTotal + auxiliaryFuelTotal;

    const portEngine = engineSummary.find((row) => row.key === 'port')!;
    const starboardEngine = engineSummary.find((row) => row.key === 'starboard')!;
    const portShaft = shaftSummary.find((row) => row.key === 'port')!;
    const starboardShaft = shaftSummary.find((row) => row.key === 'starboard')!;
    const utilization: ScPailinUtilizationRow[] = [
      {
        label: 'M/E Engine Utilized (%)',
        port: this.percent(portEngine.runningHours, elapsedHours),
        center: Number.NaN,
        starboard: this.percent(starboardEngine.runningHours, elapsedHours),
      },
      {
        label: 'Shaft Utilized (%)',
        port: this.percent(portShaft.runningHours, elapsedHours),
        center: Number.NaN,
        starboard: this.percent(starboardShaft.runningHours, elapsedHours),
      },
      {
        label: 'Shaft per M/E Engine Utilized (%)',
        port: this.ratioPercent(portShaft.runningHours, portEngine.runningHours),
        center: Number.NaN,
        starboard: this.ratioPercent(starboardShaft.runningHours, starboardEngine.runningHours),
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
      centerAuxFuel: 0,
      starboardAuxFuel: 0,
      portMainRunMinutes: 0,
      centerMainRunMinutes: 0,
      starboardMainRunMinutes: 0,
      portAuxRunMinutes: 0,
      centerAuxRunMinutes: 0,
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

    const modeMap = new Map<string, ScPailinModeSummaryRow>();
    for (const mode of SC_PAILIN_REPORT_PROFILE.modes) {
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

    // Passage summary uses the legacy SC PAILIN speed band: GPS speed >= 7 kn.
    const passageMinuteKeys: number[] = [];
    let modeAvailableMinutes = 0;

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
      const distance = speed !== null ? speed / 60 : 0;
      hourData.distanceNm += distance;

      const pmeMinuteFuel = pmeFuel.get(bucket) || 0;
      const smeMinuteFuel = smeFuel.get(bucket) || 0;
      const paeMinuteFuel = paeFuel.get(bucket) || 0;
      const caeMinuteFuel = caeFuel.get(bucket) || 0;
      const saeMinuteFuel = saeFuel.get(bucket) || 0;
      const mainFuel = pmeMinuteFuel + smeMinuteFuel;
      const auxFuel = paeMinuteFuel + caeMinuteFuel + saeMinuteFuel;
      const minuteFuel = mainFuel + auxFuel;

      hourData.portMainFuel += pmeMinuteFuel;
      hourData.starboardMainFuel += smeMinuteFuel;
      hourData.portAuxFuel += paeMinuteFuel;
      hourData.centerAuxFuel += caeMinuteFuel;
      hourData.starboardAuxFuel += saeMinuteFuel;
      hourData.mainFuel += mainFuel;
      hourData.auxFuel += auxFuel;

      const pme = pmeRpm.get(bucket) || 0;
      const sme = smeRpm.get(bucket) || 0;
      const pae = paeRpm.get(bucket) || 0;
      const cae = caeRpm.get(bucket) || 0;
      const sae = saeRpm.get(bucket) || 0;
      const pps = ppsRpm.get(bucket) || 0;
      const sps = spsRpm.get(bucket) || 0;
      const hasMinuteTelemetry =
        speed !== null ||
        pmeFuel.has(bucket) ||
        smeFuel.has(bucket) ||
        paeFuel.has(bucket) ||
        caeFuel.has(bucket) ||
        saeFuel.has(bucket) ||
        pmeRpm.has(bucket) ||
        smeRpm.has(bucket) ||
        paeRpm.has(bucket) ||
        caeRpm.has(bucket) ||
        saeRpm.has(bucket) ||
        ppsRpm.has(bucket) ||
        spsRpm.has(bucket);
      if (hasMinuteTelemetry) {
        hourData.active = true;
      }

      // Legacy SC PAILIN M/E running hours use >=50 RPM; A/E counts any positive counter movement.
      if (pme >= 50) hourData.portMainRunMinutes += 1;
      if (sme >= 50) hourData.starboardMainRunMinutes += 1;
      if (pae > 0) hourData.portAuxRunMinutes += 1;
      if (cae > 0) hourData.centerAuxRunMinutes += 1;
      if (sae > 0) hourData.starboardAuxRunMinutes += 1;
      if (pps > 0 && pme > 0) hourData.portShaftRunMinutes += 1;
      if (sps > 0 && sme > 0) hourData.starboardShaftRunMinutes += 1;

      if (pps > 0) {
        hourData.portShaftRpmSum += pps;
        hourData.portShaftRpmCount += 1;
      }
      if (sps > 0) {
        hourData.starboardShaftRpmSum += sps;
        hourData.starboardShaftRpmCount += 1;
      }

      const modeLabel = this.resolveModeFromGpsSpeed(speed);
      if (modeLabel) {
        modeAvailableMinutes += 1;
        const modeKey = this.resolveModeProfileKey(modeLabel);
        const mode = modeMap.get(modeKey);
        if (mode) {
          mode.fuelUsed += minuteFuel;
          mode.runningHours += 1 / 60;
          mode.distanceNm += distance;
        }
        // Passage ownership is rebuilt below from the exact-minute PDF mode engine.
        // Do not mix this generic/floored UI loop with the legacy minute grid.
      }
    }

    // Shared with the verified 4-mode family: Page-2 Mode allocation must use the
    // exact-minute legacy grid. The fuel state machine below, however, is SC PAILIN-
    // specific and follows SCPailin.cs rather than copying WINTER/CHOLUEDEE blindly.
    const pdfFuelPoints = (tag: string) =>
      exactMinutePoints(
        series.get(this.tagKey(tag)) || [],
        minuteStart,
        pdfModeDataEnd,
      );

    // SC PAILIN is NOT identical to the generic SC WINTER / SC CHOLUEDEE
    // fuel-by-mode state machine. Reproduce SCPailin.cs GetDataFuelConsumption()
    // literally here so Page 2 follows the original PDF source instead of a
    // family-level approximation.
    //
    // Exact C# rules for every FIN/FOUT totalizer:
    //   - ignore value == 0 (negative/bad values still advance the C# sample index)
    //   - first non-zero sample becomes the baseline
    //   - accepted increasing step: <= 300
    //   - rejected jump recovery uses prevDataAfterLost exactly like C#
    //   - reset baseline is accepted only in the 500..20,000 range
    //   - importantly, there is NO generic "second sample becomes baseline" rule
    //     in SCPailin.cs.
    const buildScPailinTotalizerDelta = (
      points: readonly { timestamp: Date; value: number }[],
    ): Map<number, number> => {
      const result = new Map<number, number>();
      let sampleIndex = 0;
      let previous = 0;
      let previousAfterLost = 0;

      for (const point of points) {
        const value = Number(point.value);
        if (!Number.isFinite(value) || value === 0) continue;

        if (sampleIndex === 0) {
          previous = value;
        } else if (value > previous) {
          const delta = value - previous;
          if (delta <= 300) {
            result.set(point.timestamp.getTime(), delta);
            previous = value;
            previousAfterLost = 0;
          } else {
            if (previousAfterLost !== 0 && previousAfterLost < value) {
              result.set(point.timestamp.getTime(), value - previousAfterLost);
              previous = value;
              previousAfterLost = 0;
            }
            // The original C# assigns this even after a successful recovery.
            previousAfterLost = value;
          }
        } else if (value >= 0 && value <= 20_000 && value >= 500) {
          previous = value;
        }

        sampleIndex += 1;
      }

      return result;
    };

    const buildScPailinNetFuel = (
      supplyTag: string,
      returnTag: string,
    ): Map<number, number> => {
      const supply = buildScPailinTotalizerDelta(pdfFuelPoints(supplyTag));
      const returned = buildScPailinTotalizerDelta(pdfFuelPoints(returnTag));
      const minutes = new Set<number>([...supply.keys(), ...returned.keys()]);
      const result = new Map<number, number>();
      for (const minute of minutes) {
        result.set(minute, (supply.get(minute) || 0) - (returned.get(minute) || 0));
      }
      return result;
    };

    const pdfModePMEFuel = buildScPailinNetFuel(TAGS.pmeFuelIn, TAGS.pmeFuelOut);
    const pdfModeSMEFuel = buildScPailinNetFuel(TAGS.smeFuelIn, TAGS.smeFuelOut);
    const pdfModePAEFuel = buildScPailinNetFuel(TAGS.paeFuelIn, TAGS.paeFuelOut);
    const pdfModeSAEFuel = buildScPailinNetFuel(TAGS.saeFuelIn, TAGS.saeFuelOut);

    // Exact SCPailin.cs minute fuel (dr2[9]):
    //   SME: only positive FIN-FOUT
    //   PME: only positive FIN-FOUT
    //   CAE: deliberately 0 (the subtraction is commented out in legacy C#)
    //   SAE: signed FIN-FOUT
    //   PAE: signed FIN-FOUT
    // Page-1 Total Fuel still includes CAE. The legacy report then scales the raw
    // four-source Mode fuel by sumConsumption / sumCon, which proportionally
    // redistributes the Page-1 total (including CAE) across the four modes.
    const scPailinLegacyMinuteFuel = (minute: number): number => {
      const pmeNet = pdfModePMEFuel.get(minute) || 0;
      const smeNet = pdfModeSMEFuel.get(minute) || 0;
      const paeNet = pdfModePAEFuel.get(minute) || 0;
      const saeNet = pdfModeSAEFuel.get(minute) || 0;

      return Math.max(0, pmeNet) + Math.max(0, smeNet) + saeNet + paeNet;
    };

    const pdfParityMode = buildGpsPdfParityModeSummary({
      modes: SC_PAILIN_REPORT_PROFILE.modes,
      minuteStart,
      dataEnd: pdfModeDataEnd,
      completedDaily,
      minuteMs: MINUTE_MS,
      officialTotalFuel: totalFuelUsed,
      gpsSpeed: pdfModeGpsSpeed,
      minuteFuelAt: scPailinLegacyMinuteFuel,
      resolveModeLabel: (speed) => this.resolveModeFromGpsSpeed(speed),
      resolveModeKey: (label) => this.resolveModeProfileKey(label),
      standbyLabel: 'Standby',
      // Match the legacy System.Single accumulation/rounding used by this report family.
      legacySinglePrecision: true,
      // Unlike SC WINTER, SC PAILIN normalizes Mode fuel back to Page-1 official Total Fuel.
      scaleFuelToOfficialTotal: true,
    });
    const modeSummary = pdfParityMode.modeSummary as ScPailinModeSummaryRow[];

    // Page 3 must use exactly the same Passage minutes as Page 2. Reusing the generic
    // minute loop can disagree on off-second / missing historian rows even when the
    // displayed four Mode thresholds are identical.
    const passageModeKey = this.resolveModeProfileKey('Passage');
    passageMinuteKeys.push(
      ...(pdfParityMode.minuteKeysByMode.get(passageModeKey) || []).filter(
        (minute) => minute <= minuteEnd,
      ),
    );

    const passageSummary = this.buildPassageSummary(
      passageMinuteKeys,
      pmeRpm,
      smeRpm,
      ppsRpm,
      spsRpm,
      paeRpm,
      caeRpm,
      saeRpm,
      pmeFuel,
      smeFuel,
      paeFuel,
      caeFuel,
      saeFuel,
      gpsSpeed,
    );

    const tracking = this.buildTrackingSummary(
      minuteStart,
      minuteEnd,
      gpsLat,
      gpsLong,
      gpsSpeed,
      gpsHead,
    );

    const hourly = hourlyAccumulators.map((item, hour): ScPailinHourlyRow => {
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
          centerAuxFuel: null,
          starboardAuxFuel: null,
          portMainRunningHours: null,
          centerMainRunningHours: null,
          starboardMainRunningHours: null,
          portAuxRunningHours: null,
          centerAuxRunningHours: null,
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
        centerMainFuel: 0,
        starboardMainFuel: item.starboardMainFuel,
        portAuxFuel: item.portAuxFuel,
        centerAuxFuel: item.centerAuxFuel,
        starboardAuxFuel: item.starboardAuxFuel,
        portMainRunningHours: item.portMainRunMinutes / 60,
        centerMainRunningHours: 0,
        starboardMainRunningHours: item.starboardMainRunMinutes / 60,
        portAuxRunningHours: item.portAuxRunMinutes / 60,
        centerAuxRunningHours: item.centerAuxRunMinutes / 60,
        starboardAuxRunningHours: item.starboardAuxRunMinutes / 60,
        portShaftRunningHours: item.portShaftRunMinutes / 60,
        centerShaftRunningHours: 0,
        starboardShaftRunningHours: item.starboardShaftRunMinutes / 60,
        portShaftRpm:
          item.portShaftRpmCount > 0 ? item.portShaftRpmSum / item.portShaftRpmCount : 0,
        centerShaftRpm: 0,
        starboardShaftRpm:
          item.starboardShaftRpmCount > 0
            ? item.starboardShaftRpmSum / item.starboardShaftRpmCount
            : 0,
        totalFuel: item.mainFuel + item.auxFuel,
      };
    });

    const speedSeries = this.downsampleSpeedSeries(gpsSpeed, minuteStart, minuteEnd, 1600);
    const validSpeedValues = Array.from(gpsSpeed.entries())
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

  private buildEngineSummary(
    key: ScPailinEngineSummaryRow['key'],
    label: string,
    rpmMap: Map<number, number>,
    fuelMap: Map<number, number>,
    _elapsedHours: number,
  ): ScPailinEngineSummaryRow {
    const rpmValues = Array.from(rpmMap.values()).filter((value) => value >= 0 && value <= 1600);
    const runningMinutes = rpmValues.filter((value) => value >= 50).length;
    return {
      key,
      label,
      averageRpm: this.average(rpmValues.filter((value) => value > 0)),
      maximumRpm: this.maximum(rpmValues),
      runningHours: runningMinutes / 60,
      fuelUsed: this.sumMap(fuelMap),
    };
  }

  private buildShaftSummary(
    key: ScPailinShaftSummaryRow['key'],
    label: string,
    rpmMap: Map<number, number>,
    mainEngineRpm: Map<number, number>,
  ): ScPailinShaftSummaryRow {
    const rpmValues = Array.from(rpmMap.values()).filter((value) => value >= 0 && value <= 800);
    let runningMinutes = 0;
    rpmMap.forEach((value, bucket) => {
      if (value > 0 && (mainEngineRpm.get(bucket) || 0) > 0) {
        runningMinutes += 1;
      }
    });
    return {
      key,
      label,
      averageRpm: this.average(rpmValues.filter((value) => value > 0)),
      maximumRpm: this.maximum(rpmValues),
      runningHours: runningMinutes / 60,
    };
  }

  private buildAuxSummary(
    key: ScPailinAuxSummaryRow['key'],
    label: string,
    rpmMap: Map<number, number>,
    fuelMap: Map<number, number>,
  ): ScPailinAuxSummaryRow {
    // SC PAILIN CalSpeedAESummary counts any positive counter movement as running.
    const runningMinutes = Array.from(rpmMap.values()).filter((value) => value > 0).length;
    return {
      key,
      label,
      runningHours: runningMinutes / 60,
      fuelUsed: this.sumMap(fuelMap),
    };
  }

  private buildPassageSummary(
    minuteKeys: readonly number[],
    pmeRpm: Map<number, number>,
    smeRpm: Map<number, number>,
    ppsRpm: Map<number, number>,
    spsRpm: Map<number, number>,
    paeRpm: Map<number, number>,
    caeRpm: Map<number, number>,
    saeRpm: Map<number, number>,
    pmeFuel: Map<number, number>,
    smeFuel: Map<number, number>,
    paeFuel: Map<number, number>,
    caeFuel: Map<number, number>,
    saeFuel: Map<number, number>,
    gpsSpeed: Map<number, number>,
  ): ScPailinPassageSummary {
    const selectValues = (map: Map<number, number>, minExclusive = 0) =>
      minuteKeys
        .map((bucket) => map.get(bucket))
        .filter(
          (value): value is number =>
            value !== undefined && Number.isFinite(value) && value > minExclusive,
        );
    const selectCoupledShaftValues = (
      shaftMap: Map<number, number>,
      engineMap: Map<number, number>,
    ) =>
      minuteKeys
        .filter((bucket) => (shaftMap.get(bucket) || 0) > 0 && (engineMap.get(bucket) || 0) > 0)
        .map((bucket) => shaftMap.get(bucket)!)
        .filter((value) => Number.isFinite(value));
    const fuelFor = (map: Map<number, number>) =>
      minuteKeys.reduce((sum, bucket) => sum + (map.get(bucket) || 0), 0);
    const runningHoursForAux = (map: Map<number, number>) =>
      minuteKeys.reduce((sum, bucket) => sum + ((map.get(bucket) || 0) > 0 ? 1 / 60 : 0), 0);

    const pmeFuelValue = fuelFor(pmeFuel);
    const smeFuelValue = fuelFor(smeFuel);
    const paeFuelValue = fuelFor(paeFuel);
    const caeFuelValue = fuelFor(caeFuel);
    const saeFuelValue = fuelFor(saeFuel);
    const speedValues = selectValues(gpsSpeed, 0);

    return {
      mainEngines: [
        this.buildFilteredEngineSummary(
          'port',
          'Port M/E',
          selectValues(pmeRpm, 0),
          pmeFuelValue,
          50,
        ),
        { key: 'center', label: 'Ctr. M/E', averageRpm: 0, maximumRpm: 0, runningHours: 0, fuelUsed: 0 },
        this.buildFilteredEngineSummary(
          'starboard',
          'Stb. M/E',
          selectValues(smeRpm, 0),
          smeFuelValue,
          50,
        ),
      ],
      shafts: [
        this.buildFilteredShaftSummary(
          'port',
          'Port Shaft',
          selectCoupledShaftValues(ppsRpm, pmeRpm),
        ),
        { key: 'center', label: 'Ctr. Shaft', averageRpm: 0, maximumRpm: 0, runningHours: 0 },
        this.buildFilteredShaftSummary(
          'starboard',
          'Stb. Shaft',
          selectCoupledShaftValues(spsRpm, smeRpm),
        ),
      ],
      auxFuel: [
        {
          key: 'port',
          label: 'Port A/E',
          runningHours: runningHoursForAux(paeRpm),
          fuelUsed: paeFuelValue,
        },
        {
          key: 'center',
          label: 'Ctr. A/E',
          runningHours: runningHoursForAux(caeRpm),
          fuelUsed: caeFuelValue,
        },
        {
          key: 'starboard',
          label: 'Stb. A/E',
          runningHours: runningHoursForAux(saeRpm),
          fuelUsed: saeFuelValue,
        },
      ],
      mainEngineFuelTotal: pmeFuelValue + smeFuelValue,
      auxiliaryFuelTotal: paeFuelValue + caeFuelValue + saeFuelValue,
      averageSpeed: this.average(speedValues),
      distanceNm: speedValues.reduce((sum, speed) => sum + speed / 60, 0),
    };
  }

  private buildFilteredEngineSummary(
    key: ScPailinEngineSummaryRow['key'],
    label: string,
    rpmValues: number[],
    fuelUsed: number,
    runningThreshold = 50,
  ): ScPailinEngineSummaryRow {
    return {
      key,
      label,
      averageRpm: this.average(rpmValues),
      maximumRpm: this.maximum(rpmValues),
      runningHours: rpmValues.filter((value) => value >= runningThreshold).length / 60,
      fuelUsed,
    };
  }

  private buildFilteredShaftSummary(
    key: ScPailinShaftSummaryRow['key'],
    label: string,
    rpmValues: number[],
  ): ScPailinShaftSummaryRow {
    return {
      key,
      label,
      averageRpm: this.average(rpmValues),
      maximumRpm: this.maximum(rpmValues),
      runningHours: rpmValues.length / 60,
    };
  }

  private buildTrackingSummary(
    minuteStart: number,
    minuteEnd: number,
    latitude: Map<number, number>,
    longitude: Map<number, number>,
    speed: Map<number, number>,
    heading: Map<number, number>,
  ): ScPailinTrackingSummary {
    const route: ScPailinTrackingPoint[] = [];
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
      .reduce((sum, [, value]) => sum + value / 60, 0);

    return {
      begin: route[0] || null,
      end: route[route.length - 1] || null,
      distanceNm,
      route: compactRoute,
    };
  }

  private buildExactMinuteInstantMap(points: readonly NumericPoint[]): Map<number, number> {
    const result = new Map<number, number>();
    for (const point of points) {
      const timestamp = point?.timestamp;
      if (!(timestamp instanceof Date)) continue;
      const time = timestamp.getTime();
      if (!Number.isFinite(time) || !Number.isFinite(point.value)) continue;
      if (timestamp.getSeconds() !== 0) continue;
      const normalized = new Date(time);
      normalized.setMilliseconds(0);
      result.set(normalized.getTime(), point.value);
    }
    return result;
  }

  /**
   * Exact TypeScript port of SCPailin.CalFLowTotalSME used by the legacy
   * Engine Summary PDF. Only exact-minute logger rows can exist in dtRawData.
   * The accepted max advances only when the totalizer is increasing and the
   * step from the previous accepted max is < 300, while the overall increase
   * from the first accepted value must remain < 20000.
   */
  private calculateLegacyFlowTotal(
    supplyPoints: readonly NumericPoint[],
    returnPoints: readonly NumericPoint[],
  ): number {
    const scan = (points: readonly NumericPoint[], inclusiveStep: boolean): [number, number] => {
      const exact = [...points]
        .filter((point) => {
          const time = point.timestamp.getTime();
          return Number.isFinite(time) && time % MINUTE_MS === 0 && Number.isFinite(point.value) && point.value > 0;
        })
        .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

      let minVal = 0;
      let maxVal = 0;
      for (const point of exact) {
        const value = point.value;
        if (minVal === 0) {
          if (value < 100_000_000) minVal = value;
          continue;
        }
        if (value - minVal >= 20_000) continue;
        if (maxVal > 0) {
          if (value > maxVal) {
            const step = value - maxVal;
            if (inclusiveStep ? step <= 300 : step < 300) maxVal = value;
          }
        } else {
          const step = value - minVal;
          if (inclusiveStep ? step <= 300 : step < 300) maxVal = value;
        }
      }
      return [minVal, maxVal];
    };

    const [minIn, maxIn] = scan(supplyPoints, false);
    const [minOut, maxOut] = scan(returnPoints, true);
    const total = (maxIn - minIn) - (maxOut - minOut);
    return Number.isFinite(total) ? total : 0;
  }

  private buildInstantMap(points: readonly NumericPoint[]): Map<number, number> {
    const result = new Map<number, number>();
    for (const point of points) {
      const bucket = this.floorToMinute(point.timestamp).getTime();
      result.set(bucket, point.value);
    }
    return result;
  }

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

  private buildFuelMap(
    supplyPoints: readonly NumericPoint[],
    returnPoints: readonly NumericPoint[],
    maxDeltaPerMinute = 300,
  ): Map<number, number> {
    const supply = this.buildTotalizerDeltaMap(supplyPoints, maxDeltaPerMinute);
    const returned = this.buildTotalizerDeltaMap(returnPoints, maxDeltaPerMinute);
    const buckets = new Set<number>([...supply.keys(), ...returned.keys()]);
    const result = new Map<number, number>();
    buckets.forEach((bucket) => {
      const value = (supply.get(bucket) || 0) - (returned.get(bucket) || 0);
      result.set(bucket, Math.max(0, Number.isFinite(value) ? value : 0));
    });
    return result;
  }

  private buildTotalizerDeltaMap(
    points: readonly NumericPoint[],
    maxDeltaPerMinute = 300,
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
      if (!Number.isFinite(delta) || delta < 0) {
        continue;
      }
      const perMinute = delta / gapMinutes;
      if (!Number.isFinite(perMinute) || perMinute > maxDeltaPerMinute) {
        continue;
      }
      for (let minute = 1; minute <= gapMinutes; minute += 1) {
        const bucket = previousBucket + minute * MINUTE_MS;
        result.set(bucket, (result.get(bucket) || 0) + perMinute);
      }
    }
    return result;
  }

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

  private looksLikeFlatRecord(item: any): boolean {
    return !!item && typeof item === 'object' && this.getRecordTimestamp(item) !== null && this.getRecordValue(item) !== null;
  }

  private looksLikeMultiValueRecord(item: any): boolean {
    return (
      !!item &&
      typeof item === 'object' &&
      this.getRecordTimestamp(item) !== null &&
      Array.isArray(item?.Values || item?.values) &&
      !this.getTagName(item)
    );
  }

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

  private downsampleSpeedSeries(
    speed: Map<number, number>,
    start: number,
    end: number,
    maxPoints: number,
  ): ScPailinSpeedPoint[] {
    const points = Array.from(speed.entries())
      .filter(([bucket, value]) => bucket >= start && bucket <= end && value >= 0 && Number.isFinite(value))
      .sort((a, b) => a[0] - b[0]);
    if (points.length <= maxPoints) {
      return points.map(([bucket, value]) => ({ timestamp: new Date(bucket), speed: value }));
    }
    const step = Math.max(1, Math.ceil(points.length / maxPoints));
    return points.filter((_, index) => index % step === 0).map(([bucket, value]) => ({ timestamp: new Date(bucket), speed: value }));
  }

  private downsampleSpeedPoints(
    source: readonly ScPailinSpeedPoint[],
    maxPoints: number,
  ): ScPailinSpeedPoint[] {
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

  private downsampleRoute(route: readonly ScPailinTrackingPoint[], maxPoints: number): ScPailinTrackingPoint[] {
    if (route.length <= maxPoints) return [...route];
    const step = Math.max(1, Math.ceil(route.length / maxPoints));
    const result = route.filter((_, index) => index % step === 0);
    const last = route[route.length - 1];
    if (result[result.length - 1] !== last) result.push(last);
    return result;
  }

  private resolveModeProfileKey(label: string): string {
    const normalized = this.normalizeIdentity(label);
    const mode = SC_PAILIN_REPORT_PROFILE.modes.find(
      (item) => this.normalizeIdentity(item.label) === normalized,
    );
    return mode?.key || SC_PAILIN_REPORT_PROFILE.modes[0].key;
  }

  private resolveModeFromGpsSpeed(speed: number | null): string | null {
    if (speed === null || !Number.isFinite(speed)) return null;

    // SCPailin.cs stores GPSSpd in a System.Single DataColumn before applying the
    // <1 / <3 / <7 comparisons. Keep the same 32-bit precision at the boundaries.
    const legacySpeed = Math.fround(speed);
    if (legacySpeed < SC_PAILIN_MODE_SPEED.standbyUpperExclusive) return 'Standby';
    if (legacySpeed < SC_PAILIN_MODE_SPEED.cargoUpperExclusive) return 'Cargo Operation';
    if (legacySpeed < SC_PAILIN_MODE_SPEED.passageLowerInclusive) return 'Manoeuvring';
    return 'Passage';
  }

  private buildModeReason(speed: number | null, modeLabel: string): string {
    if (speed === null || !Number.isFinite(speed)) return `Derived SC PAILIN mode: ${modeLabel}.`;
    const legacySpeed = Math.fround(speed);
    const band =
      legacySpeed < SC_PAILIN_MODE_SPEED.standbyUpperExclusive
        ? `< ${SC_PAILIN_MODE_SPEED.standbyUpperExclusive} kn`
        : legacySpeed < SC_PAILIN_MODE_SPEED.cargoUpperExclusive
          ? `${SC_PAILIN_MODE_SPEED.standbyUpperExclusive}-<${SC_PAILIN_MODE_SPEED.cargoUpperExclusive} kn`
          : legacySpeed < SC_PAILIN_MODE_SPEED.passageLowerInclusive
            ? `${SC_PAILIN_MODE_SPEED.cargoUpperExclusive}-<${SC_PAILIN_MODE_SPEED.passageLowerInclusive} kn`
            : `>= ${SC_PAILIN_MODE_SPEED.passageLowerInclusive} kn`;
    return `Derived from A07-VES-GPS-SPEED ${legacySpeed.toFixed(2)} kn (${band}) = ${modeLabel}.`;
  }

  private parseNumber(rawValue: unknown): number | null {
    return parseHistorianNumber(rawValue);
  }

  private isScPailinProfile(id: unknown, aliases: unknown, prefixes: unknown): boolean {
    const candidates = [
      id,
      ...(Array.isArray(aliases) ? aliases : []),
      ...(Array.isArray(prefixes) ? prefixes : []),
    ];
    return candidates.some((value) => {
      const normalized = this.normalizeIdentity(value);
      return normalized === 'scpailin' || normalized === 'a07';
    });
  }

  private normalizeIdentity(value: unknown): string {
    return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  }

  private tagKey(value: string): string {
    return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');
  }

  private floorToMinute(value: Date): Date {
    const result = new Date(value);
    result.setSeconds(0, 0);
    return result;
  }

  private formatHistorianRequestTime(value: Date): string {
    const pad = (part: number): string => String(part).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
  }

  private average(values: readonly number[]): number | null {
    const valid = values.filter((value) => Number.isFinite(value));
    return valid.length > 0 ? valid.reduce((sum, value) => sum + value, 0) / valid.length : null;
  }

  private maximum(values: readonly number[]): number | null {
    const valid = values.filter((value) => Number.isFinite(value));
    return valid.length > 0 ? Math.max(...valid) : null;
  }

  private sumMap(values: Map<number, number>): number {
    let total = 0;
    values.forEach((value) => {
      if (Number.isFinite(value) && value > 0) total += value;
    });
    return total;
  }

  private percent(value: number, total: number): number {
    if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
    return Math.max(0, Math.min(100, (value / total) * 100));
  }

  private ratioPercent(value: number, total: number): number {
    if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
    return Math.max(0, (value / total) * 100);
  }
}
