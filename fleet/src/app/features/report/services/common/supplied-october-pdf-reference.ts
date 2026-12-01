/**
 * Audited PDF benchmarks for the THREE October 2026 vessel reports supplied by
 * the customer.  These are source-document readings, NOT a replacement for the
 * Historian.  The normal Report flow first fetches Historian and then overlays
 * the official PDF values for that specific historic month, as it does for the
 * other vessels.  All other periods/vessels continue through the live backend.
 *
 * JSON files under public/official-reports/references/ were extracted from the
 * original PDF printed tables (all engine/mode/chart pages, including NaN and
 * negative deltas).  Validation rejects a partial or unexpected reference.
 */
import type { MonthlyPdfReference } from './monthly-pdf-reference.service';

interface SuppliedPdfSource {
  slug: string;
  file: string;
  sha256: string;
  totalFuel: number;
  mainFuel: number;
  auxiliaryFuel: number;
  pages: number;
  modes: number;
  detailPages: number;
  series: number;
}

const OCTOBER_2026: Readonly<Record<string, SuppliedPdfSource>> = {
  'sc-choluedee': {
    slug: 'sc-choluedee', file: 'SC-CHOLUEDEE-Monthly-Report-2026-10(5).pdf',
    sha256: '2673872cd90b7047d85d26190ebbaf36e102940e1fa5cb7d9e364b874ed729d5',
    totalFuel: 194390.44, mainFuel: 140435.80, auxiliaryFuel: 53954.64,
    pages: 12, modes: 4, detailPages: 1, series: 18,
  },
  'sc-raja': {
    slug: 'sc-raja', file: 'SC-RAJA-Monthly-Report-2026-10(4).pdf',
    sha256: 'ecc0ff50e8b8a9d46c2c054875ba78e83e23c93c0a6585f52e9711b27e405377',
    totalFuel: 176321.40, mainFuel: 156233.80, auxiliaryFuel: 20087.60,
    pages: 21, modes: 10, detailPages: 10, series: 19,
  },
  'sc-sultan': {
    slug: 'sc-sultan', file: 'SC-SULTAN-Monthly-Report-2026-10(4).pdf',
    sha256: '6cc6d4fa9ccde64e36eb19cd90336d104ab91f2624ee9f31c7ada351b26f6a23',
    totalFuel: 289785.04, mainFuel: 270310.20, auxiliaryFuel: 19474.84,
    pages: 22, modes: 10, detailPages: 10, series: 21,
  },
};

export function suppliedOctoberPdfReferenceUrl(slug: string, period: string): string | null {
  return period === '2026-10' && Object.prototype.hasOwnProperty.call(OCTOBER_2026, slug)
    ? `official-reports/references/${slug}-2026-10.json` : null;
}

export function suppliedOctoberPdfSha256(slug: string, period: string): string | null {
  return period === '2026-10' ? OCTOBER_2026[slug]?.sha256 ?? null : null;
}

/** Fail closed: never label a partial/mismatched historic PDF as verified. */
export function isValidSuppliedOctoberPdfReference(
  source: MonthlyPdfReference | null | undefined, slug: string, period: string,
): source is MonthlyPdfReference {
  const expected = period === '2026-10' ? OCTOBER_2026[slug] : undefined;
  if (!expected || !source || source.period !== period || source.sourceFile !== expected.file ||
      (source as any).vessel !== expected.slug || (source as any).pdfSha256 !== expected.sha256 ||
      source.pages !== expected.pages || !Array.isArray(source.modeRows) ||
      source.modeRows.length !== expected.modes ||
      source.modeDetails?.length !== expected.detailPages ||
      !Array.isArray(source.chartAxis) || source.chartAxis.length !== 31 ||
      source.chartAxis.some((day, index) => day !== index + 1) ||
      source.chartPeriodDays !== 31 ||
      Object.keys(source.chartSeries || {}).length !== expected.series ||
      !source.trackingReference?.begin || !source.trackingReference?.end ||
      !Number.isFinite(source.trackingReference.distanceNm)) return false;

  const value = (name: string): number | null => source.metrics?.[name]?.[0] ?? null;
  const centsEqual = (one: number | null, two: number): boolean =>
    typeof one === 'number' && Number.isFinite(one) && Math.round(one * 100) === Math.round(two * 100);
  if (!centsEqual(value('Total Fuel Used (L)'), expected.totalFuel) ||
      !centsEqual(value('M/E Total Fuel Used (L)'), expected.mainFuel) ||
      !centsEqual(value('A/E Total Fuel Used (L)'), expected.auxiliaryFuel) ||
      !centsEqual(expected.mainFuel + expected.auxiliaryFuel, expected.totalFuel)) return false;

  const series = source.chartSeries || {};
  if (!['V.D.', 'V.S.', 'ME..F.', 'AE..F.', 'T.F.U.'].every((code) => code in series)) return false;
  if (Object.values(series).some((daily) => !Array.isArray(daily) || daily.length !== 31 ||
      daily.some((sample) => sample !== null && (typeof sample !== 'number' || !Number.isFinite(sample))))) return false;
  if (source.modeRows.some((mode) => !mode.label ||
      ['fuelUsed', 'fuelPercent', 'runningHours', 'runningPercent', 'distanceNm', 'litresPerNm', 'litresPerHour']
        .some((key) => { const n = (mode as any)[key]; return n !== null && (typeof n !== 'number' || !Number.isFinite(n)); }))) return false;
  if (source.modeDetails?.some((page) => !page.label || page.page < 3 || page.page > source.pages ||
      !Object.keys(page.metrics || {}).length)) return false;
  // Preserve the official negative fuel delta, never turn it into zero.
  if (slug === 'sc-choluedee' &&
      (series['AE..F.']?.[6] !== -855.5 || series['T.F.U.']?.[6] !== -142)) return false;
  // October RAJA's official MODE fuel cells literally print NaN. Do not infer
  // fuel shares from the correct page-1 monthly engine totals.
  if (slug === 'sc-raja' && source.modeRows.some((mode) => mode.fuelUsed !== null)) return false;
  return true;
}
