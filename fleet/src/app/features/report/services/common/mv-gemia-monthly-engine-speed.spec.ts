import { MonthlyPdfReference, MonthlyPdfReferenceService } from './monthly-pdf-reference.service';

describe('MV GEMIA monthly PDF M/E-speed parity', () => {
  it('keeps PDF PM..ES and SM..ES RPM separate from the shaft metrics', () => {
    // Small representative official-PDF values (October 2026, pages 21/22).
    // A complete 31-day series is required by the parser / presentation layer.
    const days = Array.from({ length: 31 }, (_, index) => index + 1);
    const portSpeed = days.map((day) => day === 1 ? 698.3 : day === 13 ? 752.0 : day === 16 ? 0 : 0);
    const starboardSpeed = days.map((day) => day === 1 ? 678.4 : day === 13 ? 745.2 : day === 16 ? 3.8 : 0);
    const reference: MonthlyPdfReference = {
      sourceFile: 'MV-GEMIA-Monthly-Report-2026-10.pdf',
      period: '2026-10',
      metrics: { 'Total Fuel Used (L)': [196470.2] },
      modeRows: [],
      pages: 27,
      chartAxis: days,
      chartPeriodDays: 31,
      chartSeries: {
        'PM..F.': days.map((day) => day === 1 ? 2389.0 : 0),
        'SM..F.': days.map((day) => day === 1 ? 2793.8 : 0),
        'PM..ES': portSpeed,
        'SM..ES': starboardSpeed,
        'PM..RH': days.map((day) => day === 1 ? 12.5 : 0),
        'SM..RH': days.map((day) => day === 1 ? 14.8 : 0),
      },
    };
    // Overlay is a pure in-memory projection; no HTTP request or hardcoded
    // runtime archive is needed to confirm the field mapping.
    const service = new MonthlyPdfReferenceService(null as any, null as any, null as any);
    const original = {
      engineSummary: [], shaftSummary: [], auxSummary: [],
      mainEngineFuelTotal: 0, auxiliaryFuelTotal: 0, totalFuelUsed: 0,
      modeSummary: [], utilization: [], dailyTrend: [],
      hourly: [{ hour: 1, portShaftRpm: 0, starboardShaftRpm: 0 }],
    };
    const result = (service as any).overlay(original, reference);
    expect(result.verified).toBeTrue();
    expect(result.report.hourly.length).toBe(31);
    expect(result.report.hourly[0].portMainEngineRpm).toBe(698.3);
    expect(result.report.hourly[0].starboardMainEngineRpm).toBe(678.4);
    expect(result.report.hourly[12].portMainEngineRpm).toBe(752.0);
    expect(result.report.hourly[12].starboardMainEngineRpm).toBe(745.2);
    expect(result.report.hourly[15].portMainEngineRpm).toBe(0);
    expect(result.report.hourly[15].starboardMainEngineRpm).toBe(3.8);
    expect(result.report.hourly[0].portMainFuel).toBe(2389);
    expect(result.report.hourly[0].starboardMainFuel).toBe(2793.8);
    // The official machinery chart does not provide shaft-speed tags on
    // pages 21/22. They must stay missing, not be overwritten with M/E RPM.
    expect(result.report.hourly[0].portShaftRpm).toBeNull();
    expect(result.report.hourly[0].starboardShaftRpm).toBeNull();
  });
});
