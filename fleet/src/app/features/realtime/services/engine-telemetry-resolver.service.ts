import { Injectable } from '@angular/core';
import { canonicalEnginePrefix, canonicalShaftPrefix, normalizeLegacyEngineAssignments } from '../config/engine-layout.config';
import { CardDetail } from '../models/card-info.model';
import { engineSlot, validateEngineAssignments } from '../config/engine-layout.config';
import { displayOverrideFor, getHiddenDisplayOptions } from '../config/engine-telemetry.config';
import { validVisibleSections, validateVisibleSections } from '../config/engine-display.config';
import { EngineProfileRecord, EngineTelemetryMapping, VesselEngineAssignment, VesselSettingsRecord } from '../../../shared/models/settings.model';

/** Resolved configuration changes only machinery cards; original Realtime HTML/CSS stay intact. */
export interface ResolvedRealtimeEngines {
  cards: CardDetail[];
  telemetry: Record<string, any>;
  warnings: string[];
}

interface TagBinding {
  key: keyof EngineTelemetryMapping;
  suffix: string;
  defaultSourceSuffix: string;
  shaft?: boolean;
  generator?: boolean;
}

const TAG_BINDINGS: readonly TagBinding[] = [
  { key: 'fuelRateLitresPerHourTag', suffix: 'CONS_RATE', defaultSourceSuffix: 'CONS_RATE' },
  { key: 'dailyConsumptionLitresTag', suffix: 'CONS_TODAY', defaultSourceSuffix: 'CONS_TODAY' },
  { key: 'fuelSupplyFlowTag', suffix: 'FIN_RATE', defaultSourceSuffix: 'FIN_RATE' },
  { key: 'fuelSupplyTemperatureTag', suffix: 'FIN_TEMP', defaultSourceSuffix: 'FIN_TEMP' },
  { key: 'fuelSupplyDensityTag', suffix: 'FIN_DENS', defaultSourceSuffix: 'FIN_DENS' },
  { key: 'fuelReturnFlowTag', suffix: 'FOUT_RATE', defaultSourceSuffix: 'FOUT_RATE' },
  { key: 'fuelReturnTemperatureTag', suffix: 'FOUT_TEMP', defaultSourceSuffix: 'FOUT_TEMP' },
  { key: 'fuelReturnDensityTag', suffix: 'FOUT_DENS', defaultSourceSuffix: 'FOUT_DENS' },
  { key: 'rpmTag', suffix: 'SPD', defaultSourceSuffix: 'SPD' },
  { key: 'shaftRpmTag', suffix: 'SPD', defaultSourceSuffix: 'SPD', shaft: true },
  { key: 'engineLoadPercentTag', suffix: 'ENGINE_LOAD', defaultSourceSuffix: 'ENGINE_LOAD' },
  { key: 'generatorLoadTag', suffix: 'GEN_LOAD', defaultSourceSuffix: 'GEN_LOAD', generator: true },
  { key: 'generatorLoadKwTag', suffix: 'GEN_LOAD_KW', defaultSourceSuffix: 'GEN_LOAD_KW', generator: true },
  { key: 'statusTag', suffix: 'GEN_STATUS', defaultSourceSuffix: 'GEN_STATUS', generator: true },
];

@Injectable({ providedIn: 'root' })
export class RealtimeEngineResolverService {
  /** Only explicitly enabled vessels use the new pipeline; legacy vessels remain untouched. */
  resolve(
    vessel: VesselSettingsRecord,
    profiles: readonly EngineProfileRecord[],
    realtime: Record<string, any>,
  ): ResolvedRealtimeEngines | null {
    if (vessel.engineSyncMode !== 'realtime') return null;
    const assignments = normalizeLegacyEngineAssignments((vessel.engineAssignments || []).filter(
      (assignment) => assignment.source === 'realtime' || !!assignment.realtimeKey,
    ));
    if (!assignments.length) return null;
    const invalid = validateEngineAssignments(assignments);
    if (invalid) return { cards: [], telemetry: realtime, warnings: [invalid] };

    const cards: CardDetail[] = [];
    const out: Record<string, any> = { ...realtime };
    const warnings: string[] = [];
    const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
    const usedGeneratorPrefixes = new Set<string>();

    for (const assignment of assignments) {
      const profile = profileById.get(assignment.profileId);
      if (!profile) {
        warnings.push(`Profile ${assignment.profileId} for ${assignment.position} not available.`);
        continue;
      }
      const slot = engineSlot(assignment.realtimeRow, assignment.realtimeCol);
      if (!slot) continue; // already validated
      const codeOverride = displayOverrideFor(vessel.prefix, slot.row, slot.col);
      // Merge nested Row/Col code exceptions with the Settings choices.
      const codeDisplay = getHiddenDisplayOptions(codeOverride);
      const hiddenSections = [...new Set([...codeDisplay.hiddenSections, ...(assignment.hiddenRealtimeSections || [])])];
      const hiddenParameters = [...new Set([...codeDisplay.hiddenParameters, ...(assignment.hiddenRealtimeParameters || [])])];
      const invalidDisplay = validateVisibleSections(String(assignment.realtimeType || ''), hiddenSections, hiddenParameters);
      if (invalidDisplay) {
        warnings.push(`${assignment.position}: ${invalidDisplay}`);
        continue;
      }
      const type = String(assignment.realtimeType || '').toUpperCase();
      const canonical = canonicalEnginePrefix(type, assignment.position || assignment.displayName);
      if (!canonical) {
        warnings.push(`${assignment.position}: physical engine cannot be resolved to a safe telemetry identity.`);
        continue;
      }
      const shaft = canonicalShaftPrefix(canonical);
      const isGenerator = type === 'DG_NO_RPM' || type === 'DG_NO_RPM_VTOTAL';
      if (isGenerator && usedGeneratorPrefixes.has(canonical)) {
        warnings.push(`${assignment.position}: physical ${canonical} is assigned more than once.`);
        continue;
      }
      if (isGenerator) usedGeneratorPrefixes.add(canonical);
      cards.push({
        row: slot.row, col: slot.col,
        telemetryKeyPrefix: canonical,
        ...(shaft ? { shaftTelemetryPrefix: shaft } : {}),
        visibleSections: validVisibleSections(String(assignment.realtimeType || ''), hiddenSections),
        hiddenParameters: [...hiddenParameters],
        type: String(assignment.realtimeType || '').toUpperCase(),
        title: assignment.position || assignment.displayName || profile.name,
      });
      this.addTelemetryAliases(out, realtime, assignment, profile, canonical, shaft, warnings);
    }
    return { cards, telemetry: out, warnings };
  }

  private addTelemetryAliases(
    out: Record<string, any>, original: Record<string, any>,
    assignment: VesselEngineAssignment, profile: EngineProfileRecord,
    canonical: string, shaft: string, warnings: string[],
  ): void {
    // The physical dashboard row and column DO NOT select the sensor source.
    const renderer = String(assignment.realtimeType || '').toUpperCase();
    const noRpmGenerator = renderer === 'DG_NO_RPM' || renderer === 'DG_NO_RPM_VTOTAL';
    const sourcePrefix = String(assignment.telemetryPrefix || canonical).trim().toUpperCase();
    if (renderer === 'MOTOR') {
      const target = `${canonical}_SPD`;
      const expression = assignment.telemetryOverrides?.rpmTag || profile.telemetryMapping?.rpmTag || '{prefix}_SPD';
      const source = String(expression).replace(/\{prefix\}|\{engine\}/gi, sourcePrefix);
      const motorValue = this.findRawTag(original, source);
      if (motorValue !== undefined && motorValue !== null) {
        out[target] = motorValue;
        delete out[`${canonical}_SPD_CALC`];
      } else if (assignment.telemetryPrefix || assignment.telemetryOverrides?.rpmTag || profile.telemetryMapping?.rpmTag) {
        delete out[target];
        delete out[`${canonical}_SPD_CALC`];
        warnings.push(`${assignment.position}: motor API tag ${source} is missing.`);
      }
      return;
    }
    for (const binding of TAG_BINDINGS) {
      if (binding.shaft && !shaft) continue;
      if (binding.generator && !noRpmGenerator) continue;
      if (noRpmGenerator && binding.key === 'rpmTag') continue;
      const targetPrefix = binding.shaft ? shaft : canonical;
      const targetKey = `${targetPrefix}_${binding.suffix}`;
      const override = String(assignment.telemetryOverrides?.[binding.key] || '').trim();
      const sharedPattern = String(profile.telemetryMapping?.[binding.key] || '').trim();
      const defaultPrefix = binding.shaft ? (shaft || sourcePrefix) : sourcePrefix;
      const expression = override || sharedPattern || `${defaultPrefix}_${binding.defaultSourceSuffix}`;
      const sourceKey = expression.replace(/\{prefix\}|\{engine\}/gi, sourcePrefix)
        .replace(/\{shaft\}/gi, shaft || sourcePrefix);
      const strict = !!(override || sharedPattern || assignment.telemetryPrefix);
      const found = this.findRawTag(original, sourceKey);
      if (found !== undefined && found !== null) {
        out[targetKey] = found;
        if (binding.key === 'rpmTag' && strict) delete out[`${canonical}_SPD_CALC`];
      } else if (strict) {
        delete out[targetKey];
        if (binding.key === 'rpmTag') delete out[`${canonical}_SPD_CALC`];
        if (override || sharedPattern) warnings.push(`${assignment.position}: API tag ${sourceKey} missing for ${binding.key}.`);
      }
    }
  }

  /** Exact normalized suffix matching only; never invent telemetry values or convert kg/h to L/h. */
  private findRawTag(data: Record<string, any>, key: string): any | undefined {
    const normalize = (value: string) => String(value || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const target = normalize(key);
    if (!target) return undefined;
    if (Object.prototype.hasOwnProperty.call(data, key)) return data[key];
    if (Object.prototype.hasOwnProperty.call(data, target)) return data[target];
    for (const [rawKey, value] of Object.entries(data)) {
      const raw = normalize(rawKey);
      const name = normalize(value && typeof value === 'object'
        ? String(value.tagName || value.TagName || value.name || '') : '');
      if (raw === target || name === target || name.endsWith(`_${target}`) || raw.endsWith(`_${target}`)) {
        return value;
      }
    }
    return undefined;
  }
}
