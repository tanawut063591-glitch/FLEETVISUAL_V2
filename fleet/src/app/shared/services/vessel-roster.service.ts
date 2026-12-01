import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Subject, firstValueFrom, take, timeout } from 'rxjs';
import { SKIP_AUTH_REDIRECT } from '../../core/interceptors/http-context.tokens';
import { AuthService } from './auth.service';
import { DatabaseApiConfigService } from './database-api-config.service';
import { SecurityService } from './security.service';
import { UserAccessControlService } from './user-access-control.service';
import { mergeVesselRoster, normalizeRosterMetadata, VESSEL_SETTINGS_STORAGE_KEY, VesselRosterMetadata } from '../utils/vessel-roster.util';

@Injectable({ providedIn: 'root' })
export class VesselRosterService {
  private readonly changes = new Subject<void>();
  readonly changes$ = this.changes.asObservable();
  revision = 0;
  private cached?: { token: string; until: number; rows: VesselRosterMetadata[] };
  private pending?: { token: string; revision: number; request: Promise<VesselRosterMetadata[]> };

  constructor(private http: HttpClient, private auth: AuthService,
    private database: DatabaseApiConfigService, private access: UserAccessControlService,
    private security: SecurityService) {}

  invalidate(): void {
    this.revision++;
    this.cached = undefined;
    this.pending = undefined;
    this.changes.next();
  }

  async merge(live: any[]): Promise<any[]> {
    const token = this.auth.getToken();
    if (!token) return [];
    const access = this.access.getCurrentAccess();
    if (access && access.status !== 'active') return [];
    // A registered administrator may see newly registered vessels even if their
    // legacy hard-coded list predates the new vessel. Restricted accounts retain
    // both the existing legacy allow-list and the configured vessel scope.
    const administrator = access?.status === 'active' && access.role === 'administrator';
    const legacy = this.security.getAccessibleVessels();
    const canAdd = (row: VesselRosterMetadata) =>
      ![row.id, row.prefix, row.name].some(value => this.security.isExcludedVessel(value)) &&
      (administrator || !legacy.length || this.security.hasAccess(row.name)) &&
      this.access.filterVessels([row]).length === 1;
    let remote: VesselRosterMetadata[] = [];
    try { remote = await this.loadRemote(token); } catch (error) {
      console.warn('[VesselRosterService] metadata unavailable:', error);
    }
    if (token !== this.auth.getToken()) return [];
    let rows = mergeVesselRoster(live, remote, canAdd);
    // Browser-only records are not a grant of vessel access. Apply them only to
    // authorized Settings managers; never treat an old edited live record as a
    // newly registered vessel when the telemetry API is unavailable.
    if (access?.status === 'active' && this.access.canManageModule('settings')) {
      const local = this.readLocal();
      rows = mergeVesselRoster(rows, local, row => row.source === 'local' && canAdd(row));
    }
    return this.access.filterVessels(rows);
  }

  private readLocal(): VesselRosterMetadata[] {
    try {
      const store = JSON.parse(localStorage.getItem(VESSEL_SETTINGS_STORAGE_KEY) || '{}');
      const deleted = new Set<string>(Array.isArray(store?.deletedIds) ? store.deletedIds : []);
      return this.normalizeRows(store?.records).filter(row => !deleted.has(row.id));
    } catch { return []; }
  }

  private loadRemote(token: string): Promise<VesselRosterMetadata[]> {
    if (this.cached?.token === token && this.cached.until > Date.now()) return Promise.resolve(this.cached.rows);
    if (this.pending?.token === token && this.pending.revision === this.revision) return this.pending.request;
    const revision = this.revision;
    const request = this.fetchRemote(token, revision);
    this.pending = { token, revision, request };
    void request.then(() => this.clearPending(request), () => this.clearPending(request));
    return request;
  }

  private clearPending(request: Promise<VesselRosterMetadata[]>): void {
    if (this.pending?.request === request) this.pending = undefined;
  }

  private async fetchRemote(token: string, revision: number): Promise<VesselRosterMetadata[]> {
    const config = await firstValueFrom(this.database.config$.pipe(take(1)));
    const endpoint = config.vessels;
    if (!endpoint.enabled || token !== this.auth.getToken()) return [];
    const options = { context: new HttpContext().set(SKIP_AUTH_REDIRECT, true), headers: this.auth.getAuthHeaders() };
    const source = endpoint.method === 'GET' ? this.http.get<any>(endpoint.url, options)
      : this.http.post<any>(endpoint.url, { page: 1, pageSize: 5000 }, options);
    const response = await firstValueFrom(source.pipe(timeout(endpoint.timeoutMs)));
    const payload = response?.data ?? response?.Data ?? response;
    const raw = Array.isArray(payload) ? payload : [payload?.rows, payload?.Rows, payload?.items,
      payload?.Items, payload?.vessels, payload?.Vessels, payload?.result, payload?.Result].find(Array.isArray);
    const rows = this.normalizeRows(raw);
    if (token === this.auth.getToken() && revision === this.revision) {
      this.cached = { token, until: Date.now() + Math.max(30, endpoint.cacheSeconds) * 1000, rows };
    }
    return rows;
  }

  private normalizeRows(raw: unknown): VesselRosterMetadata[] {
    return Array.isArray(raw) ? raw.map(normalizeRosterMetadata)
      .filter((row): row is VesselRosterMetadata => row !== null) : [];
  }
}
