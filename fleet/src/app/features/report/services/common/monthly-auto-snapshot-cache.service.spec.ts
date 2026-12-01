import { defer, of, Subject, throwError } from 'rxjs';
import { MonthlyAutoSnapshotCacheService } from './monthly-auto-snapshot-cache.service';

// Integration-level RxJS tests for the cache, without any HTTP or Angular TestBed.
describe('Monthly auto snapshot cache service', () => {
  let cache: MonthlyAutoSnapshotCacheService;
  let token: string;
  let now: number;
  const start = new Date(2026, 10, 1);
  const end = new Date(2026, 10, 30, 23, 59);
  const ttl = () => 5 * 60_000;

  beforeEach(() => {
    cache = new MonthlyAutoSnapshotCacheService();
    token = 'operator-a';
    now = new Date(2026, 11, 1).getTime();
    spyOn(Storage.prototype, 'getItem').and.callFake(() => token);
    spyOn(Date, 'now').and.callFake(() => now);
  });

  it('does not start work until subscribed; reuses a result and expires it', () => {
    let calls = 0;
    const source = defer(() => of(++calls));
    const result = cache.getOrLoad('vessel-a', start, end, source, false, ttl);
    expect(calls).toBe(0);
    result.subscribe();
    result.subscribe(value => expect(value).toBe(1));
    expect(calls).toBe(1);
    now += ttl();
    result.subscribe(value => expect(value).toBe(2));
    expect(calls).toBe(2);
  });

  it('shares concurrent loads and releases a cancelled load', () => {
    const source = new Subject<number>();
    let calls = 0;
    const request = defer(() => { calls++; return source; });
    const one = cache.getOrLoad('vessel-a', start, end, request, false, ttl).subscribe();
    const two = cache.getOrLoad('vessel-a', start, end, request, false, ttl).subscribe();
    expect(calls).toBe(1);
    one.unsubscribe(); two.unsubscribe();
    expect(source.observed).toBeFalse();
    const three = cache.getOrLoad('vessel-a', start, end, request, false, ttl).subscribe();
    expect(calls).toBe(2);
    three.unsubscribe();
  });

  it('refresh replaces an older in-flight result even if it finishes later', () => {
    const old = new Subject<number>();
    cache.getOrLoad('vessel-a', start, end, old, false, ttl).subscribe();
    cache.getOrLoad('vessel-a', start, end, of(2), true, ttl).subscribe();
    old.next(1); old.complete();
    cache.getOrLoad('vessel-a', start, end, of(3), false, ttl)
      .subscribe(value => expect(value).toBe(2));
  });

  it('isolates users and vessels and does not store an old-session result', () => {
    const old = new Subject<number>();
    cache.getOrLoad('vessel-a', start, end, old, false, ttl).subscribe();
    token = 'operator-b';
    cache.getOrLoad('vessel-a', start, end, of(2), false, ttl).subscribe();
    old.next(1); old.complete();
    cache.getOrLoad('vessel-a', start, end, of(3), false, ttl)
      .subscribe(value => expect(value).toBe(2));
    cache.getOrLoad('vessel-b', start, end, of(4), false, ttl)
      .subscribe(value => expect(value).toBe(4));
    token = '';
    cache.getOrLoad('vessel-a', start, end, of(5), false, ttl).subscribe();
    cache.getOrLoad('vessel-a', start, end, of(6), false, ttl)
      .subscribe(value => expect(value).toBe(6));
  });

  it('does not cache no-data or failed loads', () => {
    cache.getOrLoad('vessel-a', start, end, of(0), false, () => 0).subscribe();
    cache.getOrLoad('vessel-a', start, end, throwError(() => new Error('failed')), false, ttl)
      .subscribe({ error: error => expect(error.message).toBe('failed') });
    cache.getOrLoad('vessel-a', start, end, of(2), false, ttl)
      .subscribe(value => expect(value).toBe(2));
  });
});
