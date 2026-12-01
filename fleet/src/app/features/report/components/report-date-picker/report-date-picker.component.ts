/**
 * Report period picker. Month mode uses an app-owned English month grid instead
 * of <input type="month">: Chromium translates native month-picker popups to
 * the browser/OS language, regardless of document lang="en".
 * Values emitted to Report remain YYYY-MM; daily date input is unchanged.
 */
import {
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  ViewChild,
} from '@angular/core';

type ReportDateMode = 'date' | 'month';

@Component({
  selector: 'app-report-date-picker',
  standalone: false,
  templateUrl: './report-date-picker.component.html',
  styleUrls: ['./report-date-picker.component.css'],
})
export class ReportDatePickerComponent implements OnChanges {
  @Input() label = 'Date';
  @Input() hint = '';
  @Input() icon = 'fa fa-calendar-o';
  @Input() mode: ReportDateMode = 'date';
  @Input() value = '';
  @Input() disabled = false;
  @Input() min = '';
  @Input() max = '';
  @Input() compact = false;

  @Output() valueChange = new EventEmitter<string>();
  @ViewChild('monthTrigger') private monthTrigger?: ElementRef<HTMLButtonElement>;

  readonly englishMonths = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  monthPickerOpen = false;
  viewYear = new Date().getFullYear();

  constructor(private readonly host: ElementRef<HTMLElement>) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['value'] || changes['mode']) {
      const selectedYear = this.parseYear(this.value);
      if (selectedYear !== null) this.viewYear = selectedYear;
    }
    if (this.disabled || this.mode !== 'month') this.monthPickerOpen = false;
  }

  get monthDisplay(): string {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(this.value);
    return match
      ? `${this.englishMonths[Number(match[2]) - 1]} ${match[1]}`
      : 'Select month';
  }

  toggleMonthPicker(): void {
    if (this.disabled || this.mode !== 'month') return;
    if (!this.monthPickerOpen) {
      // Respect the actual selected year even when returning to this page.
      this.viewYear = this.parseYear(this.value) ?? this.parseYear(this.max) ?? new Date().getFullYear();
    }
    this.monthPickerOpen = !this.monthPickerOpen;
  }

  canDisplayYear(year: number): boolean {
    if (!Number.isInteger(year) || year < 1 || year > 9999) return false;
    return this.englishMonths.some((_, index) => this.isMonthAllowed(year, index));
  }

  changeYear(delta: number): void {
    const nextYear = this.viewYear + delta;
    if (this.canDisplayYear(nextYear)) this.viewYear = nextYear;
  }

  isMonthAllowed(year: number, zeroBasedMonth: number): boolean {
    const month = `${String(year).padStart(4, '0')}-${String(zeroBasedMonth + 1).padStart(2, '0')}`;
    return (!this.min || month >= this.min) && (!this.max || month <= this.max);
  }

  isMonthSelected(zeroBasedMonth: number): boolean {
    return this.value === `${String(this.viewYear).padStart(4, '0')}-${String(zeroBasedMonth + 1).padStart(2, '0')}`;
  }

  selectMonth(zeroBasedMonth: number): void {
    if (this.disabled || !this.isMonthAllowed(this.viewYear, zeroBasedMonth)) return;
    const nextValue = `${String(this.viewYear).padStart(4, '0')}-${String(zeroBasedMonth + 1).padStart(2, '0')}`;
    this.monthPickerOpen = false;
    if (nextValue !== this.value) this.onValueChange(nextValue);
    this.monthTrigger?.nativeElement.focus();
  }

  onValueChange(nextValue: string): void {
    this.value = nextValue;
    this.valueChange.emit(nextValue);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (this.monthPickerOpen && !this.host.nativeElement.contains(event.target as Node)) {
      this.monthPickerOpen = false;
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.monthPickerOpen) {
      this.monthPickerOpen = false;
      this.monthTrigger?.nativeElement.focus();
    }
  }

  private parseYear(dateValue: string): number | null {
    const match = /^(\d{4})-(?:0[1-9]|1[0-2])$/.exec(dateValue);
    return match ? Number(match[1]) : null;
  }
}
