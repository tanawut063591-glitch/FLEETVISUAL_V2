import { EngineSectionId, getHorizontalTemplate } from '../config/engine-display.config';
import { motorRpmValue } from '../config/engine-telemetry.config';
import { ChangeDetectionStrategy, Component, Input } from '@angular/core';

import { AlertRecord } from '../../../shared/models/alert.model';
import { TooltipFormatService } from '../../../shared/services/tooltip-format.service';
import { hasRealtimeTagAlarm } from '../realtime-alarm.util';

interface RealtimeValue {
  value?: string | number | null;
  timestamp?: string | Date | null;
  tagName?: string;
  name?: string;
  cal?: boolean;
}

type MotorInput = RealtimeValue | number | string | null | undefined;

@Component({
  selector: 'app-electric-motor',
  standalone: false,
  templateUrl: './electric-motor.component.html',
  styleUrls: ['./electric-motor.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ElectricMotorComponent {
  /** Null keeps all existing legacy engine-card sections visible. */
  @Input() enabledSections: readonly string[] | null = null;
  @Input() rendererType = 'MOTOR';
  @Input() hiddenParameters: readonly string[] | null = null;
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
  @Input() speed: MotorInput = null;
  @Input() maxRpm = 2000;

  constructor(public tooltipFormatService: TooltipFormatService) {}

  get numericSpeed(): number {
    return Math.abs(motorRpmValue(this.speed) ?? 0);
  }

  get isRunning(): boolean {
    return this.numericSpeed > 0.0001;
  }

  get speedPercent(): number {
    const max = Number(this.maxRpm);
    if (!Number.isFinite(max) || max <= 0) {
      return 0;
    }

    return Math.min(100, Math.max(0, (this.numericSpeed / max) * 100));
  }

  getValue(input: MotorInput): string {
    if (input === null || input === undefined) {
      return '';
    }

    if (typeof input === 'object') {
      const value = input.value;
      return value === null || value === undefined ? '' : String(value);
    }

    return String(input);
  }

  getTagName(input: MotorInput): string {
    if (!input || typeof input !== 'object') {
      return '';
    }

    return input.tagName || input.name || '';
  }

  getTimestamp(input: MotorInput): string {
    if (!input || typeof input !== 'object') {
      return '';
    }

    const timestamp = input.timestamp;

    if (!timestamp) {
      return '';
    }

    return timestamp instanceof Date ? timestamp.toISOString() : String(timestamp);
  }

  getTooltip(input: MotorInput): string {
    return this.tooltipFormatService.getTooltip(
      this.getTagName(input),
      this.getTimestamp(input)
    );
  }

  displayNumber(input: MotorInput, digits = 2): string {
    const value = motorRpmValue(input);
    return value === null ? '—' : value.toFixed(digits);
  }

  hasAlarm(input: MotorInput, ...fallbackTags: string[]): boolean {
    return hasRealtimeTagAlarm(this.activeAlerts, input, ...fallbackTags);
  }
}
