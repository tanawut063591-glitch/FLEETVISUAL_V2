/**
 * Pure, framework-independent chart mathematics shared by every vessel report.
 * Do not round raw measurements here: rounding belongs at the presentation edge.
 */
export interface ReportChartAxis {
  /** Minimum is zero for existing positive-only charts. Negative only when data requires it. */
  min?: number;
  max: number;
  ticks: number[];
}

export interface HourlyReferenceStats {
  max: number;
  avg: number;
  min: number;
}

export function buildReportChartAxis(maxValue: number, tickCount = 4): ReportChartAxis {
  const safeMax = Number.isFinite(maxValue) && maxValue > 0 ? maxValue : 1;
  const count = Number.isFinite(tickCount) ? Math.max(1, Math.floor(tickCount)) : 4;
  const rawStep = safeMax / count;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const fraction = rawStep / magnitude;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  const step = niceFraction * magnitude;
  const axisMax = Math.max(step * count, Math.ceil(safeMax / step) * step);
  return {
    max: axisMax,
    ticks: Array.from({ length: count + 1 }, (_, i) => Math.max(0, axisMax - i * (axisMax / count))),
  };
}

/**
 * Auto-expand the axis below zero ONLY if the readings actually contain a
 * negative number. Never modify the historical positive-only chart scale.
 * A fixed four-division axis keeps 0 on a readable tick in signed charts.
 */
export function buildSignedReportChartAxis(
  values: readonly (number | null | undefined)[],
  fallbackMaximum = 1,
): ReportChartAxis {
  const finite = values.filter((value): value is number =>
    value !== null && value !== undefined && Number.isFinite(value));
  const minimum = finite.length ? Math.min(...finite) : 0;
  const fallback = Number.isFinite(fallbackMaximum) ? fallbackMaximum : 1;
  const maximum = Math.max(0, fallback, ...finite);
  if (minimum >= 0) return buildReportChartAxis(maximum);
  const magnitude = Math.max(-minimum, maximum);
  const power = Math.pow(10, Math.floor(Math.log10(magnitude / 4)));
  const steps = [1, 2, 2.5, 5, 10].map((fraction) => fraction * power);
  let step = steps[0];
  let below = 1;
  let above = 1;
  for (let attempts = 0; attempts < 20; attempts++) {
    const candidate = attempts < steps.length ? steps[attempts] :
      10 * power * Math.pow(10, attempts - steps.length);
    const b = Math.ceil((-minimum - 1e-10) / candidate);
    const a = Math.ceil((maximum - 1e-10) / candidate);
    if (a + b <= 4) { step = candidate; below = b; above = a; break; }
  }
  // Allocate spare tick intervals in the direction with the larger range.
  while (above + below < 4) {
    if (maximum / above >= -minimum / below) above++;
    else below++;
  }
  const axisMin = -below * step;
  const axisMax = above * step;
  return {
    min: axisMin,
    max: axisMax,
    ticks: Array.from({length: 5}, (_, index) => {
      const tick = axisMax - index * step;
      return Math.abs(tick) < step * 1e-8 ? 0 : Number(tick.toPrecision(12));
    }),
  };
}

/** Position of zero above the plot bottom, expressed as a percentage. */
export function signedAxisZeroPercent(axis: ReportChartAxis): number {
  const minimum = axis.min ?? 0;
  const range = axis.max - minimum;
  return Number.isFinite(range) && range > 0 ? 100 * (-minimum / range) : 0;
}

/** Signed bar geometry: positive bars go upward, negative bars downward from 0. */
export function signedBarGeometry(
  value: number | null | undefined,
  axis: ReportChartAxis,
): { bottom: number; height: number } {
  const minimum = axis.min ?? 0;
  const range = axis.max - minimum;
  const zero = signedAxisZeroPercent(axis);
  if (value == null || !Number.isFinite(value) || !Number.isFinite(range) || range <= 0) {
    return { bottom: zero, height: 0 };
  }
  const percent = 100 * Math.abs(value) / range;
  return {
    bottom: value >= 0 ? zero : Math.max(0, zero - percent),
    height: Math.min(100, percent),
  };
}

/**
 * A stacked column must have a single physical width, even when some engines
 * report a negative delta. Prior values of the SAME sign accumulate away from
 * zero; positive and negative engines never overlap or cancel in the picture.
 * This only calculates CSS geometry; source fuel values are not modified.
 */
export function signedStackBarBottom(
  value: number | null | undefined,
  axis: ReportChartAxis,
  previous1?: number | null,
  previous2?: number | null,
  previous3?: number | null,
): number {
  const minimum = axis.min ?? 0;
  const range = axis.max - minimum;
  const zero = signedAxisZeroPercent(axis);
  if (value == null || !Number.isFinite(value) || !Number.isFinite(range) || range <= 0) return zero;
  const sameSignContribution = (previous: number | null | undefined): number => {
    if (previous == null || !Number.isFinite(previous)) return 0;
    return value < 0 ? Math.min(0, previous) : Math.max(0, previous);
  };
  const cumulativeBefore = sameSignContribution(previous1)
    + sameSignContribution(previous2) + sameSignContribution(previous3);
  const bottom = value < 0
    ? zero + 100 * (cumulativeBefore + value) / range
    : zero + 100 * cumulativeBefore / range;
  return Math.min(100, Math.max(0, bottom));
}

/** Values determining the full height of a signed column, not its net total. */
export function signedStackExtents(
  values: readonly (number | null | undefined)[],
): { positive: number; negative: number } {
  let positive = 0;
  let negative = 0;
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) continue;
    if (value > 0) positive += value;
    else negative += value;
  }
  return { positive, negative };
}

/** Align horizontal SVG reference guides with the signed zero baseline. */
export function signedChartY(value: number | null | undefined, axis: ReportChartAxis): number {
  const minimum = axis.min ?? 0;
  const range = axis.max - minimum;
  if (!Number.isFinite(range) || range <= 0) return 100;
  const safe = value == null || !Number.isFinite(value) ? 0 : value;
  return Math.max(0, Math.min(100, 100 * (axis.max - safe) / range));
}

export function chartBarPercent(value: number | null | undefined, maxValue: number): number {
  if (value == null || !Number.isFinite(value) || !Number.isFinite(maxValue) || maxValue <= 0) return 0;
  return Math.max(0, Math.min(100, (value / maxValue) * 100));
}

/** SVG overlay points use the *same* hourly cell centers as the HTML bars/table. */
export function hourlyPolyline<T>(
  rows: readonly T[],
  selector: (row: T) => number | null | undefined,
  maxValue: number,
): string {
  return rows.map((row, index) => {
    const x = index * 100 + 50;
    const y = 100 - chartBarPercent(selector(row), maxValue);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
}

/** Null/missing measurements are not zeros in the averages or reference lines. */
export function summarizeHourlyValues<T>(
  rows: readonly T[],
  selector: (row: T) => number | null | undefined,
): HourlyReferenceStats {
  let max = Number.NEGATIVE_INFINITY;
  let min = Number.POSITIVE_INFINITY;
  let sum = 0;
  let count = 0;
  for (const row of rows) {
    const value = selector(row);
    if (value == null || !Number.isFinite(value)) continue;
    sum += value;
    count++;
    max = Math.max(max, value);
    min = Math.min(min, value);
  }
  return count ? { max, avg: sum / count, min } : { max: 0, avg: 0, min: 0 };
}

/** Highest measured value, including zero or negative readings. Missing is not zero. */
export function peakMeasuredRow<T>(
  rows: readonly T[], selector: (row: T) => number | null | undefined,
): T | null {
  let peak: T | null = null;
  let maximum = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    const value = selector(row);
    if (value == null || !Number.isFinite(value)) continue;
    if (peak === null || value > maximum) { peak = row; maximum = value; }
  }
  return peak;
}

export function maxActiveValue<T>(
  rows: readonly T[],
  selector: (row: T) => number | null | undefined,
): number {
  let max = 1;
  for (const row of rows) {
    const value = selector(row);
    if (value != null && Number.isFinite(value)) max = Math.max(max, value);
  }
  return max;
}
