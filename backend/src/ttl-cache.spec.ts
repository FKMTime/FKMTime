import { TtlCache } from './ttl-cache';

describe('TtlCache', () => {
  it('keeps a loaded value until the TTL passes', async () => {
    const cache = new TtlCache<string, number>(1000);
    const load = jest.fn().mockResolvedValue(1);

    await cache.getOrLoad('a', load);
    await cache.getOrLoad('a', load);

    expect(load).toHaveBeenCalledTimes(1);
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
