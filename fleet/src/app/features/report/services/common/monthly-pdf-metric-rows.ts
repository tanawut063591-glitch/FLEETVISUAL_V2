/**
 * Numeric PDF-table extraction for Official Monthly reports.
 *
 * PDF.js returns text in positioned fragments. pageRows() splits the page at
 * its horizontal midpoint to keep the left and right summary tables apart.
 * That split must NOT be applied to a full-width four-generator utilization
 * table: DG1's label/value are left of the midpoint while DG2, DG3 and EG
 * values are on the right. Parsing only the left half loses three valid cells.
 */
export interface MonthlyPdfTextRow {
  left: string;
  right: string;
  full: string;
}

const numberPattern = String.raw`(?:NaN|[-+]?\d[\d,]*(?:\.\d+)?)`;
const rowPattern = new RegExp(String.raw`^(.*?\([^)]+\))\s+(${numberPattern}(?:\s+${numberPattern}){0,3})$`);
const numericOnly = new RegExp(String.raw`^${numberPattern}(?:\s+${numberPattern}){0,3}$`);

// Only these rows are allowed to consume values across the left/right
// division. Other rows may legitimately contain TWO different table labels.
const fullWidthUtilization = new Set([
  'DG/EG Engine Utilized (%)',
  'M/E Engine Utilized (%)',
  'Shaft Utilized (%)',
  'Shaft per M/E Engine Utilized (%)',
]);

function parseNumbers(text: string): Array<number | null> | null {
  const tokens = text.trim().split(/\s+/);
  const values = tokens.map((token) => token === 'NaN' ? null : Number(token.replace(/,/g, '')));
  return values.length > 0 && values.length <= 4 &&
    values.every((n) => n === null || Number.isFinite(n)) ? values : null;
}

export function parseMonthlyMetricRows(rows: readonly MonthlyPdfTextRow[]): Record<string, Array<number | null>> {
  const metrics: Record<string, Array<number | null>> = {};
  for (const row of rows) {
    const whole = row.full.match(rowPattern);
    if (whole && fullWidthUtilization.has(whole[1].trim())) {
      // A DG/EG Utilized row often straddles the PDF left/right split.
      // Read *all* four slots from the full physical row before attempting
      // side-column parsing. Preserve actual 0 and literal source NaN.
      const values = parseNumbers(whole[2]);
      if (values) {
        metrics[whole[1].trim()] = values;
        continue;
      }
    }
    // If the right-hand values were emitted as a separate text fragment,
    // use them only for a known full-width utilization row. Do not combine
    // unrelated Port and Stbd summary tables.
    const left = row.left.match(rowPattern);
    if (left && fullWidthUtilization.has(left[1].trim()) && numericOnly.test(row.right)) {
      const values = parseNumbers(`${left[2]} ${row.right}`);
      if (values) {
        metrics[left[1].trim()] = values;
        continue;
      }
    }
    const sides = [row.left, row.right].map((column) => column.match(rowPattern)).filter(Boolean);
    for (const match of (sides.length ? sides : [whole])) {
      if (!match) continue;
      const label = match[1].trim();
      const values = parseNumbers(match[2]);
      // The side-column matches take precedence over the merged row, since
      // a merged label can otherwise swallow a neighbouring summary column.
      if (label && values && !Object.prototype.hasOwnProperty.call(metrics, label)) {
        metrics[label] = values;
      }
    }
  }
  return metrics;
}
