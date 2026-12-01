import { firstValueFrom, of, throwError } from 'rxjs';
import { MvGemiaReportService } from './mv-gemia-report.service';
import { NewHttpClientService } from '../../../../../shared/services/http-client1.service';

// The actual adapter/aggregation is exercised; only the network is replaced.
describe('MV GEMIA historical report recovery', () => {
  const start = new Date(2026, 10, 1);
  const end = new Date(2026, 10, 2, 23, 59);
  const adapter = () => new MvGemiaReportService(null as unknown as NewHttpClientService);
  const measured = (service: MvGemiaReportService, from: Date, to: Date) =>
    (service as any).buildDetailedDailyReport([{
      TagName: 'MV_GEMIA-VES-GPS-SPEED',
      Records: [{ TimeStamp: from.toISOString(), Value: 0 }],
    }], from, to);

  it('recognizes the wrapper identity when nested metadata has no vessel name', () => {
    const service = adapter();
    expect(service.supports({ name: 'MV GEMIA', fvInfo: { id: 100031 } })).toBeTrue();
    expect(service.supports({ fvInfo: { prefix: 'MV_GEMIA' } })).toBeTrue();
    expect(service.supports({ name: 'MV GEMIA', fvInfo: { name: 'SC WINTER' } })).toBeFalse();
  });

  it('keeps a measured day and reserves a blank slot for a failed day', async () => {
    const service = adapter();
    spyOn(service, 'loadDetailedDailyReport').and.callFake((from, to) =>
      from.getDate() === 1 ? of(measured(service, from, to)) : throwError(() => ({ status: 503 })));
    const report = await firstValueFrom(service.loadPeriodReport(start, end, 'month'));
    expect(report.historianFailedDays).toBe(1);
    expect(report.hasHistorianSamples).toBeTrue();
    expect(report.dayCount).toBe(2);
    expect(report.hourly.length).toBe(31);
    expect(report.hourly[1].active).toBeFalse();
    expect(report.hourly[1].totalFuel).toBeNull();
    expect(report.coveragePercent).toBeCloseTo(100 / 2880, 8);
  });

  it('propagates an authorization failure instead of turning it into missing data', async () => {
    const service = adapter();
    const denied = { status: 403 };
    spyOn(service, 'loadDetailedDailyReport').and.returnValue(throwError(() => denied));
    await expectAsync(firstValueFrom(service.loadPeriodReport(start, end, 'month'))).toBeRejectedWith(denied);
  });

  it('does not manufacture a report when all requests fail', async () => {
    const service = adapter();
    const error = { status: 503 };
    spyOn(service, 'loadDetailedDailyReport').and.returnValue(throwError(() => error));
    await expectAsync(firstValueFrom(service.loadPeriodReport(start, end, 'month'))).toBeRejectedWith(error);
  });
});
