/**
 * FLEET VISUAL / REALTIME / ENGINE DISPLAY
 *
 * EDIT HERE: horizontal sections inside each engine card, by renderer.
 * These sections are NOT the Dashboard Row/Col slots in engine-layout.config.ts.
 * Parameter keys are validated against EngineTelemetryMapping.
 */
import type { EngineTelemetryMapping } from '../../../shared/models/settings.model';

/**
 * Realtime horizontal presentation — ONE place to maintain layouts by card type.
 * A section is a horizontal band inside one engine card, NOT a dashboard row.
 * UI remains the original Realtime UI. A setting changes visibility only.
 */
export type EngineSectionId =
  | 'fuelPerformance'
  | 'fuelSupply'
  | 'engineSpeed'
  | 'generatorDiagram'
  | 'fuelReturn'
  | 'enginePerformance'
  | 'generatorPerformance'
  | 'motorPerformance';

export type EngineParameterKey = keyof EngineTelemetryMapping;

export interface EngineHorizontalSection {
  readonly id: EngineSectionId;
  readonly label: string;
  readonly parameters: readonly EngineParameterKey[];
}

export interface EngineHorizontalTemplate {
  readonly id: string;
  readonly name: string;
  /** Must correspond to an existing Angular engine card renderer. */
  readonly renderer: string;
  /** Ordered top-to-bottom, exactly as the existing card is rendered. */
  readonly sections: readonly EngineHorizontalSection[];
}

/**
 * EDIT HERE when introducing a reusable equipment DISPLAY layout.
 * E.g. main-engine uses FOUR horizontal bands: Fuel, Supply, Speed, Return.
 * Generator no RPM uses Fuel, Supply, Diagram, Return, Generator performance.
 * The renderer's actual HTML supplies the visuals; these control visibility.
 */
export const ENGINE_HORIZONTAL_TEMPLATES: readonly EngineHorizontalTemplate[] = [
  {
    id: 'main-standard', name: 'Main engine · Fuel / Supply / RPM / Return', renderer: 'ME1',
    sections: [
      { id: 'fuelPerformance', label: 'Fuel rate & consumption', parameters: ['fuelRateLitresPerHourTag', 'dailyConsumptionLitresTag'] },
      { id: 'fuelSupply', label: 'Fuel supply', parameters: ['fuelSupplyFlowTag', 'fuelSupplyTemperatureTag', 'fuelSupplyDensityTag'] },
      { id: 'engineSpeed', label: 'Engine & shaft RPM', parameters: ['rpmTag', 'shaftRpmTag'] },
      { id: 'fuelReturn', label: 'Fuel return', parameters: ['fuelReturnFlowTag', 'fuelReturnTemperatureTag', 'fuelReturnDensityTag'] },
      { id: 'enginePerformance', label: 'Engine load (if supported)', parameters: ['engineLoadPercentTag'] },
    ],
  },
  {
    id: 'aux-standard', name: 'Auxiliary / DG with RPM', renderer: 'AE1',
    sections: [
      { id: 'fuelPerformance', label: 'Fuel rate & consumption', parameters: ['fuelRateLitresPerHourTag', 'dailyConsumptionLitresTag'] },
      { id: 'fuelSupply', label: 'Fuel supply', parameters: ['fuelSupplyFlowTag', 'fuelSupplyTemperatureTag', 'fuelSupplyDensityTag'] },
      { id: 'engineSpeed', label: 'Engine RPM', parameters: ['rpmTag'] },
      { id: 'fuelReturn', label: 'Fuel return', parameters: ['fuelReturnFlowTag', 'fuelReturnTemperatureTag', 'fuelReturnDensityTag'] },
    ],
  },
  {
    id: 'dg-rpm-standard', name: 'Diesel Generator with RPM', renderer: 'DG_RPM',
    sections: [
      { id: 'fuelPerformance', label: 'Fuel rate & consumption', parameters: ['fuelRateLitresPerHourTag', 'dailyConsumptionLitresTag'] },
      { id: 'fuelSupply', label: 'Fuel supply', parameters: ['fuelSupplyFlowTag', 'fuelSupplyTemperatureTag', 'fuelSupplyDensityTag'] },
      { id: 'engineSpeed', label: 'Generator engine RPM', parameters: ['rpmTag'] },
      { id: 'fuelReturn', label: 'Fuel return', parameters: ['fuelReturnFlowTag', 'fuelReturnTemperatureTag', 'fuelReturnDensityTag'] },
    ],
  },
  {
    id: 'dg-no-rpm-standard', name: 'Diesel Generator without RPM', renderer: 'DG_NO_RPM',
    sections: [
      { id: 'fuelPerformance', label: 'Fuel rate & consumption', parameters: ['fuelRateLitresPerHourTag', 'dailyConsumptionLitresTag'] },
      { id: 'fuelSupply', label: 'Fuel supply', parameters: ['fuelSupplyFlowTag', 'fuelSupplyTemperatureTag', 'fuelSupplyDensityTag'] },
      { id: 'generatorDiagram', label: 'Generator diagram', parameters: [] },
      { id: 'fuelReturn', label: 'Fuel return', parameters: ['fuelReturnFlowTag', 'fuelReturnTemperatureTag', 'fuelReturnDensityTag'] },
      { id: 'generatorPerformance', label: 'Generator load / power', parameters: ['generatorLoadTag', 'generatorLoadKwTag'] },
    ],
  },
  {
    id: 'dg-vtotal-standard', name: 'Diesel Generator VTotal', renderer: 'DG_NO_RPM_VTOTAL',
    sections: [
      { id: 'fuelPerformance', label: 'Fuel rate & consumption', parameters: ['fuelRateLitresPerHourTag', 'dailyConsumptionLitresTag'] },
      { id: 'fuelSupply', label: 'Fuel supply / load', parameters: ['fuelSupplyFlowTag', 'generatorLoadTag', 'generatorLoadKwTag'] },
      { id: 'generatorDiagram', label: 'Generator diagram', parameters: [] },
      { id: 'fuelReturn', label: 'Fuel return', parameters: ['fuelReturnFlowTag', 'fuelRateLitresPerHourTag'] },
      { id: 'generatorPerformance', label: 'Generator load / power', parameters: ['generatorLoadTag', 'generatorLoadKwTag'] },
    ],
  },
  {
    id: 'motor-standard', name: 'Electric motor / shaft', renderer: 'MOTOR',
    sections: [{ id: 'motorPerformance', label: 'Motor shaft speed', parameters: ['rpmTag'] }],
  },
];

export function getHorizontalTemplate(renderer: string): EngineHorizontalTemplate | undefined {
  return ENGINE_HORIZONTAL_TEMPLATES.find((item) => item.renderer === String(renderer || '').toUpperCase());
}

export function validVisibleSections(renderer: string, hidden: readonly string[] = []): EngineSectionId[] {
  const template = getHorizontalTemplate(renderer);
  const exclude = new Set(hidden);
  return (template?.sections || []).filter((section) => !exclude.has(section.id)).map((section) => section.id);
}

export function availableSectionIds(renderer: string): EngineSectionId[] {
  return (getHorizontalTemplate(renderer)?.sections || []).map((section) => section.id);
}

/** Shared template/section validation. No card may be left entirely empty. */
export function validateVisibleSections(renderer: string, hidden: readonly string[] = [], hiddenParameters: readonly string[] = []): string | null {
  const template = getHorizontalTemplate(renderer);
  if (!template) return `No horizontal template for renderer ${renderer}.`;
  const enabled = new Set(validVisibleSections(renderer, hidden));
  const visibleContent = template.sections.some((section) => enabled.has(section.id) &&
    section.parameters.some((parameter) => !hiddenParameters.includes(parameter)),
  );
  if (!visibleContent) return `At least one horizontal section with supported readings must remain visible for ${renderer}.`;
  return null;
}
