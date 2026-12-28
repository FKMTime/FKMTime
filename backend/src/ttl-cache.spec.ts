import { TtlCache } from './ttl-cache';

describe('TtlCache', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps a loaded value until the TTL passes', async () => {
    const cache = new TtlCache<string, number>(1000);
    const load = jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    jest.useFakeTimers();

    expect(await cache.getOrLoad('a', load)).toBe(1);
    jest.advanceTimersByTime(999);
    expect(await cache.getOrLoad('a', load)).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1);
    expect(await cache.getOrLoad('a', load)).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("doesn't store a load that started before the key was deleted", async () => {
    const cache = new TtlCache<string, number[]>(1000);
    let finishStaleLoad: (value: number[]) => void = () => undefined;
    const staleLoad = cache.getOrLoad(
      'person:round',
      () => new Promise((resolve) => (finishStaleLoad = resolve)),
    );

    // An attempt is entered while a packet was still reading the old ones
    cache.delete('person:round');
    finishStaleLoad([]);
    await staleLoad;

    expect(await cache.getOrLoad('person:round', async () => [1900])).toEqual([
      1900,
    ]);
  });

  it("doesn't store a load that started before the cache was cleared", async () => {
    const cache = new TtlCache<string, string>(1000);
    let finish: (value: string) => void = () => undefined;
    const stale = cache.getOrLoad(
      'wcif',
      () => new Promise((r) => (finish = r)),
    );

    cache.clear();
    finish('old');
    await stale;

    expect(await cache.getOrLoad('wcif', async () => 'new')).toBe('new');
  });
});
