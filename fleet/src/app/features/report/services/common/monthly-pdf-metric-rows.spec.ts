import { parseMonthlyMetricRows } from './monthly-pdf-metric-rows';

describe('Official Monthly PDF table extraction', () => {
  it('reads all four generator utilization cells even when split at page midpoint', () => {
    const metrics = parseMonthlyMetricRows([{
      left: 'DG/EG Engine Utilized (%) 28.9',
      right: '5.8 17.2 0.0',
      full: 'DG/EG Engine Utilized (%) 28.9 5.8 17.2 0.0',
    }]);
    expect(metrics['DG/EG Engine Utilized (%)']).toEqual([28.9, 5.8, 17.2, 0]);
  });

  it('reads full width utilization even if the first numeric value is on the right', () => {
    const metrics = parseMonthlyMetricRows([{
      left: 'DG/EG Engine Utilized (%)',
      right: '39.5 12.8 54.8 0.1',
      full: 'DG/EG Engine Utilized (%) 39.5 12.8 54.8 0.1',
    }]);
    expect(metrics['DG/EG Engine Utilized (%)']).toEqual([39.5, 12.8, 54.8, 0.1]);
  });

  it('does not combine the left and right fuel/load summary tables', () => {
    const metrics = parseMonthlyMetricRows([{
      left: 'DG2 Total Fuel Used (L) 9,175.80',
      right: 'DG2 Engine Load (kW) 628.43',
      full: 'DG2 Total Fuel Used (L) 9,175.80 DG2 Engine Load (kW) 628.43',
    }]);
    expect(metrics['DG2 Total Fuel Used (L)']).toEqual([9175.8]);
    expect(metrics['DG2 Engine Load (kW)']).toEqual([628.43]);
  });

  it('keeps a source NaN unavailable and never changes a measured zero', () => {
    const metrics = parseMonthlyMetricRows([{
      left: 'DG/EG Engine Utilized (%) 28.9',
      right: 'NaN 17.2 0.0',
      full: 'DG/EG Engine Utilized (%) 28.9 NaN 17.2 0.0',
    }]);
    expect(metrics['DG/EG Engine Utilized (%)']).toEqual([28.9, null, 17.2, 0]);
  });
});
