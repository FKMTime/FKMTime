/**
 * How long live solving keeps a looked-up device, person or WCIF. Every write
 * to those clears its cache; the TTL is a backstop for a write path that
 * doesn't.
 */
export const LIVE_LOOKUP_TTL_MS = 5000;

/**
 * A map whose entries expire `ttlMs` after being stored. Expired entries are
 * replaced on the next read rather than swept, so the size is bounded by the
 * number of distinct keys, which for live solving is the devices and people
 * at one competition.
 */
export class TtlCache<K, V> {
  private readonly entries = new Map<K, { value: V; expiresAt: number }>();
  /**
   * Bumped by delete and clear: a load that started before is answered but
   * not stored, so a write that clears the cache mid-load isn't undone by
   * the stale value landing afterwards
   */
  private generation = 0;
  private readonly keyGenerations = new Map<K, number>();

  constructor(private readonly ttlMs: number) {}

  async getOrLoad(key: K, load: () => Promise<V>): Promise<V> {
    const entry = this.entries.get(key);
    if (entry && entry.expiresAt > Date.now()) {
      return entry.value;
    }
    const startedAt = this.generationOf(key);
    const value = await load();
    if (this.generationOf(key) === startedAt) {
      this.entries.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    }
    return value;
  }

  delete(key: K) {
    this.entries.delete(key);
    this.keyGenerations.set(key, (this.keyGenerations.get(key) ?? 0) + 1);
  }

  clear() {
    this.entries.clear();
    this.keyGenerations.clear();
    this.generation++;
  }

  private generationOf(key: K) {
    return `${this.generation}:${this.keyGenerations.get(key) ?? 0}`;
  }
}
