import { EngineSectionId, getHorizontalTemplate } from '../config/engine-display.config';
import {
  ChangeDetectionStrategy,
  Component,
  Input,
} from '@angular/core';

import { TooltipFormatService } from '../../../shared/services/tooltip-format.service';
import { AlertRecord } from '../../../shared/models/alert.model';
import { hasRealtimeTagAlarm } from '../realtime-alarm.util';

interface RealtimeValue {
  value?: string | number | null;
  timestamp?: string | Date | null;
  tagName?: string;
  name?: string;
  cal?: boolean;
}

type GeneratorInput = RealtimeValue | number | string | null | undefined;

@Component({
  selector: 'app-diesel-generator-no-rpm',
  standalone: false,
  templateUrl: './diesel-generator-no-rpm.component.html',
  styleUrls: ['./diesel-generator-no-rpm.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DieselGeneratorNoRpmComponent {
  /** Null keeps all existing legacy engine-card sections visible. */
  @Input() enabledSections: readonly string[] | null = null;
  @Input() rendererType = 'DG_NO_RPM';
  @Input() hiddenParameters: readonly string[] | null = null;
  /** Activated only for profile-managed cards; legacy numeric rendering remains unchanged. */
  @Input() showMissingAsDash = false;

  showSection(id: EngineSectionId): boolean {
    if (this.enabledSections && !this.enabledSections.includes(id)) return false;
    const section = getHorizontalTemplate(this.rendererType)?.sections.find((item) => item.id === id);
    if (!section || section.parameters.length === 0) return true;
    return section.parameters.some((parameter) => this.showParameter(parameter));
  }

  showParameter(key: string): boolean {
    return !this.hiddenParameters || !this.hiddenParameters.includes(key);
  }

  @Input() activeAlerts: readonly AlertRecord[] = [];

  @Input() flow_supply: GeneratorInput = null;
  @Input() temp_supply: GeneratorInput = null;
  @Input() dens_supply: GeneratorInput = null;

  @Input() flow_return: GeneratorInput = null;
  @Input() temp_return: GeneratorInput = null;
  @Input() dens_return: GeneratorInput = null;

  @Input() cons: GeneratorInput = null;
  @Input() consL: GeneratorInput = null;

  @Input() load: GeneratorInput = null;
  @Input() load_kw: GeneratorInput = null;

  @Input() ecm_status: GeneratorInput = null;
  @Input() gen_status: GeneratorInput = null;
  @Input() supply_status: GeneratorInput = null;
  @Input() return_status: GeneratorInput = null;

  constructor(public tooltipFormatService: TooltipFormatService) {}

  getValue(input: GeneratorInput): string {
    if (input === null || input === undefined) {
      return '';
    }

    if (typeof input === 'object') {
      const value = input.value;
      return value === null || value === undefined ? '' : String(value);
    }

    return String(input);
  }

  getTagName(input: GeneratorInput): string {
    if (!input || typeof input !== 'object') {
      return '';
    }

    return input.tagName || input.name || '';
  }

  getTimestamp(input: GeneratorInput): string {
    if (!input || typeof input !== 'object' || !input.timestamp) {
      return '';
    }

    return input.timestamp instanceof Date
      ? input.timestamp.toISOString()
      : String(input.timestamp);
  }

  getTooltip(input: GeneratorInput): string {
    return this.tooltipFormatService.getTooltip(
      this.getTagName(input),
      this.getTimestamp(input)
    );
  }

  displayNumber(
    input: GeneratorInput,
    digits = 2,
    fallback = '0.00'
  ): string {
    if (this.showMissingAsDash && this.getValue(input).trim() === '') return '—';

    const value = this.toFiniteNumber(input);
    return value === null ? fallback : value.toFixed(digits);
  }

  displayAbsNumber(
    input: GeneratorInput,
    digits = 2,
    fallback = '0.00'
  ): string {
    if (this.showMissingAsDash && this.getValue(input).trim() === '') return '—';

    const value = this.toFiniteNumber(input);
    return value === null ? fallback : Math.abs(value).toFixed(digits);
  }

  get hasLoad(): boolean {
    return this.toFiniteNumber(this.load) !== null;
  }

  get hasLoadKw(): boolean {
    return this.toFiniteNumber(this.load_kw) !== null;
  }

  get loadPercent(): number {
    const value = this.toFiniteNumber(this.load);
    return value === null ? 0 : Math.min(100, Math.max(0, value));
  }

  get loadStateClass(): string {
    if (this.loadPercent >= 90) {
      return 'load-critical';
    }

    if (this.loadPercent >= 75) {
      return 'load-warning';
    }

    return 'load-normal';
  }

  get isRunning(): boolean {
    const genValue = this.toFiniteNumber(this.gen_status);
    const ecmValue = this.toFiniteNumber(this.ecm_status);

    if (genValue !== null) {
      return genValue === 1;
    }

    if (ecmValue !== null) {
      return ecmValue === 1;
    }

    return true;
  }

  get statusText(): string {
    return this.isRunning ? 'Running' : 'Stopped';
  }

  private toFiniteNumber(input: GeneratorInput): number | null {
    const raw = this.getValue(input).trim();

    if (!raw) {
      return null;
    }

    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }


  hasAlarm(input: GeneratorInput, ...fallbackTags: string[]): boolean {
    return hasRealtimeTagAlarm(this.activeAlerts, input, ...fallbackTags);
  }

  hasAnyAlarm(): boolean {
    return [
      this.flow_supply,
      this.temp_supply,
      this.dens_supply,
      this.flow_return,
      this.temp_return,
      this.dens_return,
      this.cons,
      this.consL,
      this.load,
      this.load_kw,
      this.ecm_status,
      this.gen_status,
      this.supply_status,
      this.return_status,
    ].some((input) => hasRealtimeTagAlarm(this.activeAlerts, input));
  }
}
