import { completePdfGeneratorModeDetails } from './official-monthly-mode-map';

describe('Monthly generator mode reference (DG2/DG3/EG)', () => {
  it('keeps independently measured numbers and supports the DG4 name for EG', () => {
    const modes = completePdfGeneratorModeDetails([{
      label: 'Standby', page: 4,
      metrics: {
        'DG1 Total Fuel Used (L)': [10], 'DG1 Engine Load (kW)': [101],
        'DG2 Total Fuel Used (L)': [21.2], 'DG2 Engine Load (kW)': [222],
        'DG3 Total Fuel Used (L)': [31.3], 'DG3 Engine Load (kW)': [333],
        'DG4 Total Fuel Used (L)': [4.4], 'DG4 Engine Load (kW)': [444],
        'Total Fuel Used (L)': [66.9],
        'Average Speed (Knots)': [0], 'Travel Distance (NM)': [0],
        'DG/EG Engine Utilized (%)': [1, 2, 3, 4],
      },
    }], [{ key: 'standby', label: 'Standby' }]);
    const rows = modes[0].summary.auxFuel;
    expect(rows.map((row) => row.label)).toEqual(['DG1', 'DG2', 'DG3', 'EG']);
    expect(rows.map((row) => row.fuelUsed)).toEqual([10, 21.2, 31.3, 4.4]);
    expect(rows.map((row) => row.engineLoadKw)).toEqual([101, 222, 333, 444]);
    expect(rows.map((row) => row.utilizationPercent)).toEqual([1, 2, 3, 4]);
  });
  it('never copies total-month load into unavailable per-mode values', () => {
    const modes = completePdfGeneratorModeDetails([{
      label: 'Idle', page: 6, metrics: {
        'DG1 Total Fuel Used (L)': [0],
        'DG2 Total Fuel Used (L)': [0],
        'DG3 Total Fuel Used (L)': [0],
        'EG Total Fuel Used (L)': [0],
        'DG2 Engine Load (kW)': [null],
        'DG3 Engine Load (kW)': [null],
        'EG Engine Load (kW)': [null],
      },
    }], [{key:'idle', label:'Idle'}]);
    for (const engine of modes[0].summary.auxFuel.filter((row) => row.label !== 'DG1')) {
      expect(engine.fuelUsed).toBe(0);
      expect(Number.isNaN(engine.engineLoadKw)).toBeTrue();
    }
  });
});
