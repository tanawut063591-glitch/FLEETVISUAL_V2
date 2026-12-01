import { Subject, of, throwError } from 'rxjs';
import { MonthlyPdfReference, MonthlyPdfReferenceService } from './monthly-pdf-reference.service';

describe('monthly Historian and PDF loading', () => {
  const original = { totalFuelUsed: 100, hourly: [{ hour: 1 }] };
  const ref: MonthlyPdfReference = {
    sourceFile: 'Verified PDF', period: '2026-11', metrics: { 'Total Fuel Used (L)': [120] },
    modeRows: [], pages: 2,
  };
  const create = () => new MonthlyPdfReferenceService(null as any, null as any, null as any);

  it('starts reference and historian together and emits only after both finish', () => {
    const service = create();
    const historian = new Subject<typeof original>();
    const pdf = new Subject<MonthlyPdfReference>();
    const read = spyOn<any>(service, 'getReference').and.returnValue(pdf);
    const overlay = spyOn<any>(service, 'overlay').and.returnValue({
      report: { ...original, totalFuelUsed: 120 }, verified: true, sourceFile: ref.sourceFile, alignedFields: 1,
    });
    const result = jasmine.createSpy('result');
    const pending = service.applyWhileLoading('SC WINTER', '2026-11', historian, 45000, true);
    expect(read).not.toHaveBeenCalled();
    const sub = pending.subscribe(result);
    expect(read).toHaveBeenCalledWith('SC WINTER', '2026-11', true);
    expect(historian.observed).toBeTrue();
    expect(pdf.observed).toBeTrue();
    pdf.next(ref); pdf.complete();
    expect(result).not.toHaveBeenCalled();
    historian.next(original); historian.complete();
    expect(overlay).toHaveBeenCalledOnceWith(original, ref);
    expect(result.calls.mostRecent().args[0].report.totalFuelUsed).toBe(120);
    sub.unsubscribe();
  });

  it('retains exact Historian values if the reference fails', () => {
    const service = create();
    spyOn<any>(service, 'getReference').and.returnValue(throwError(() => new Error('PDF unavailable')));
    const result = jasmine.createSpy('result');
    service.applyWhileLoading('SC WINTER', '2026-11', of(original), 45000).subscribe(result);
    expect(result).toHaveBeenCalledOnceWith({ report: original, verified: false, sourceFile: null, alignedFields: 0 });
  });

  it('propagates Historian failures instead of publishing PDF-only data', () => {
    const service = create();
    spyOn<any>(service, 'getReference').and.returnValue(of(ref));
    const failure = new Error('Historian failed');
    const next = jasmine.createSpy('next');
    const error = jasmine.createSpy('error');
    service.applyWhileLoading<typeof original>('SC WINTER', '2026-11', throwError(() => failure), 45000)
      .subscribe({ next, error });
    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledOnceWith(failure);
  });

  it('unsubscribes both reads when vessel or period changes', () => {
    const service = create();
    const historian = new Subject<typeof original>();
    const pdf = new Subject<MonthlyPdfReference>();
    spyOn<any>(service, 'getReference').and.returnValue(pdf);
    const sub = service.applyWhileLoading('SC WINTER', '2026-11', historian, 45000).subscribe();
    sub.unsubscribe();
    expect(historian.observed).toBeFalse();
    expect(pdf.observed).toBeFalse();
  });
});
