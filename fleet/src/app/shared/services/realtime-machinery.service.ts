import { Injectable } from '@angular/core';

import { CardConfiguration } from '../../features/realtime/card-config';
import { physicalGeneratorNumber, normalizeLegacyEngineCards } from '../../features/realtime/config/engine-layout.config';
import { CardDetail, CardInfo } from '../../features/realtime/models/card-info.model';
import {
  EngineProfileCategory,
  VesselEngineAssignment,
  VesselSettingsRecord,
} from '../models/settings.model';

export interface RealtimeMachineryPosition {
  key: string;
  prefix: string;
  title: string;
  type: string;
  row: number;
  col: number;
  category: EngineProfileCategory;
  suggestedProfileId: string;
}

@Injectable({ providedIn: 'root' })
export class RealtimeMachineryService {
  private readonly configurations: CardInfo[] = new CardConfiguration().getConfig();

  getForPrefix(prefix: string): RealtimeMachineryPosition[] {
    const normalizedPrefix = this.normalizePrefix(prefix);
    if (!normalizedPrefix) return [];

    const config = this.configurations.find(
      (item) => this.normalizePrefix(item.prefix) === normalizedPrefix,
    );
    if (!config) return [];

    return normalizeLegacyEngineCards(config.details)
      .filter((detail) => this.isMachinery(detail))
      .map((detail) => this.toPosition(config.prefix, detail));
  }

  hydrateVessel(vessel: VesselSettingsRecord): VesselSettingsRecord {
    if (vessel.engineSyncMode === 'manual') return vessel;

    const positions = this.getForPrefix(vessel.prefix);
    if (!positions.length) return vessel;

    // Legacy records did not have engineSyncMode. Preserve their previous auto-hydration
    // behaviour, while new records can explicitly remain manual until the admin applies
    // the Realtime detection preview.
    const assignments = this.mergeAssignments(vessel.engineAssignments || [], positions);
    return {
      ...vessel,
      engineSyncMode: 'realtime',
      engineAssignments: assignments,
      engines: this.engineNames(assignments),
    };
  }

  mergeAssignments(
    existingAssignments: VesselEngineAssignment[],
    positions: RealtimeMachineryPosition[],
  ): VesselEngineAssignment[] {
    const existing = existingAssignments.map((assignment) => ({ ...assignment }));
    const usedIds = new Set<string>();

    const realtimeAssignments = positions.map((position) => {
      const match = existing.find((assignment) => {
        if (usedIds.has(assignment.id)) return false;
        // Physical equipment identity wins over a stale screen slot. In the
        // old 2x3 configuration DG4 occupied 2:1; after migrating to 2x2,
        // DG3 occupies 2:1. Matching by slot first would copy DG4 settings
        // into DG3 and could display data from the wrong physical engine.
        const physicalName = assignment.position || assignment.displayName;
        if (this.normalizeLabel(physicalName) === this.normalizeLabel(position.title)) return true;
        if (position.type.startsWith('DG_NO_RPM')) {
          const previousGenerator = physicalGeneratorNumber(physicalName);
          return previousGenerator !== null && previousGenerator === physicalGeneratorNumber(position.title);
        }
        return false;
      });

      if (match) usedIds.add(match.id);
      return this.createAssignment(position, match);
    });

    const manualAssignments = existing.filter(
      (assignment) => !usedIds.has(assignment.id) && assignment.source !== 'realtime',
    );

    return [...realtimeAssignments, ...manualAssignments];
  }

  createAssignment(
    position: RealtimeMachineryPosition,
    existing?: VesselEngineAssignment,
  ): VesselEngineAssignment {
    const profileId = existing?.profileId || position.suggestedProfileId;
    return {
      // Retain vessel-specific API mapping and visibility choices when updating
      // display positions. NEVER replace a saved physical tag mapping by slot.
      ...(existing || {}),
      id: existing?.id || `rt-${position.key}`,
      profileId,
      displayName: existing?.displayName || position.title,
      position: position.title,
      quantity: 1,
      realtimeKey: position.key,
      realtimeRow: position.row,
      realtimeCol: position.col,
      realtimeType: position.type,
      source: 'realtime',
    };
  }

  engineNames(assignments: VesselEngineAssignment[]): string[] {
    return Array.from(
      new Set(
        assignments
          .map((assignment) => assignment.position || assignment.displayName)
          .map((value) => String(value || '').trim())
          .filter(Boolean),
      ),
    );
  }

  categoryForAssignment(assignment: VesselEngineAssignment): EngineProfileCategory {
    return this.categoryFor(assignment.realtimeType || '', assignment.position || '');
  }

  normalizePrefix(prefix: string): string {
    return String(prefix || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  }

  private toPosition(prefix: string, detail: CardDetail): RealtimeMachineryPosition {
    const category = this.categoryFor(detail.type, detail.title);
    const normalizedPrefix = this.normalizePrefix(prefix).toLowerCase();
    return {
      key: `${normalizedPrefix}-${detail.row}-${detail.col}`,
      prefix,
      title: detail.title.trim(),
      type: detail.type.trim(),
      row: detail.row,
      col: detail.col,
      category,
      suggestedProfileId: this.suggestedProfileId(category, detail.type),
    };
  }

  private categoryFor(type: string, title: string): EngineProfileCategory {
    const normalizedType = String(type || '')
      .trim()
      .toUpperCase();
    const normalizedTitle = String(title || '')
      .trim()
      .toUpperCase();
    if (normalizedType === 'ME1' || normalizedTitle.includes('MAIN ENGINE')) return 'main';
    if (normalizedType === 'AE1' || normalizedTitle.includes('AUX. ENGINE')) return 'auxiliary';
    if (normalizedType.startsWith('DG') || normalizedTitle.includes('DIESEL GENERATOR'))
      return 'generator';
    return 'other';
  }

  private suggestedProfileId(category: EngineProfileCategory, type: string): string {
    if (category === 'main') return 'generic-main-diesel';
    if (category === 'auxiliary' || category === 'generator') return 'generic-generator-engine';
    if (
      String(type || '')
        .trim()
        .toUpperCase() === 'MOTOR'
    )
      return 'telemetry-only-engine';
    return 'telemetry-only-engine';
  }

  private isMachinery(detail: CardDetail): boolean {
    return Boolean(String(detail.title || '').trim() && String(detail.type || '').trim());
  }

  private normalizeLabel(value: string): string {
    return String(value || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  }
}
