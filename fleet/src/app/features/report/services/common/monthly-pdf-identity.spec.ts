import { monthlyPdfHeadingMatches, monthlyPdfIdentity, parseMonthlyPdfTracking } from './monthly-pdf-identity';
import { parseMonthlyChartPage } from './monthly-pdf-chart-reader';

describe('Monthly PDF source identity and tracking', () => {
  const header = (name: string, end = '30-Nov-26 23:59') =>
    `MONTHLY REPORT ${name} REPORT PERIOD: 01-Nov-26 00:00 to ${end}`;
  it('accepts all three legacy names in the printed heading', () => {
    expect(monthlyPdfHeadingMatches(header('SC CHOLRUEDEE'), 'SC CHOLUEDEE', '2026-11')).toBeTrue();
    expect(monthlyPdfHeadingMatches(header('SCENA RAJA'), 'SC RAJA', '2026-11')).toBeTrue();
    expect(monthlyPdfHeadingMatches(header('SCENA SULTAN'), 'SC SULTAN', '2026-11')).toBeTrue();
  });
  it('accepts the canonical name without a legacy alias', () => {
    expect(monthlyPdfHeadingMatches(header('SC GLORY 2'), 'SC GLORY 2', '2026-11')).toBeTrue();
  });
  it('rejects another vessel, even a similarly numbered one', () => {
    expect(monthlyPdfHeadingMatches(header('SCENA RAJA'), 'SC SULTAN', '2026-11')).toBeFalse();
    expect(monthlyPdfHeadingMatches(header('SC GLORY 11'), 'SC GLORY 1', '2026-11')).toBeFalse();
  });
  it('rejects incomplete months, the wrong month, and daily reports', () => {
    expect(monthlyPdfHeadingMatches(header('SCENA SULTAN', '29-Nov-26 23:59'), 'SC SULTAN', '2026-11')).toBeFalse();
    expect(monthlyPdfHeadingMatches(header('SCENA SULTAN'), 'SC SULTAN', '2026-10')).toBeFalse();
    expect(monthlyPdfHeadingMatches(header('SCENA SULTAN').replace('MONTHLY', 'DAILY'), 'SC SULTAN', '2026-11')).toBeFalse();
  });
  it('retains the existing Bourbon identity mapping', () => {
    expect(monthlyPdfIdentity('BOURBON LIBERTY 233')).toBe('bb-liberty-233');
  });
  it('extracts the printed tracking distance, without changing the printed end date', () => {
    const result = parseMonthlyPdfTracking([
      {full: 'Vessel Tracking'},
      {full: "Begin Position [01-Oct-26 00:00] 10° 19' 45.3828'' N, 101° 13' 13.3446'' E 0.165 0.00"},
      {full: "End Position [30-Oct-26 23:59] 13° 3' 22.2636'' N, 100° 54' 17.2590'' E 0.014 0.00"},
      {full: 'Total Distance (NM) 672.39'},
    ], 13);
    expect(result?.distanceNm).toBe(672.39);
    expect(result?.end?.timestamp).toBe('30-Oct-26 23:59');
    expect(result?.page).toBe(13);
  });
  it('does not treat arbitrary distance rows as a vessel tracking summary', () => {
    expect(parseMonthlyPdfTracking([{full: 'Total Distance (NM) 672.39'}], 3)).toBeNull();
  });
  it('keeps a wrapped negative chart number negative', () => {
    const items = [{str:'Day', x:10, y:100, width:10}, {str:'AE..F.', x:10, y:85, width:15}];
    for (let day=1; day<=31; day++) {
      const x = 80 + day * 24;
      items.push({str:String(day), x, y:100, width:8});
      if (day===7) {items.push({str:'-',x,y:86,width:8},{str:'855.5',x,y:80,width:8});}
      else items.push({str:'0.0',x,y:85,width:8});
    }
    expect(parseMonthlyChartPage(items)['AE..F.'][6]).toBe(-855.5);
  });
});
