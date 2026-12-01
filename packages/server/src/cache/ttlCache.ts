/**
 * Minimal in-process TTL cache — docs/SPEC.md §7: "in-process TTL cache
 * (keyed on provider+location+radius+title) plus a geocode cache. No
 * database." Deliberately simple: no eviction beyond lazy expiry-on-read, no
 * size cap — v1 is single-user/personal use.
 */
export class TtlCache<V> {
  private readonly store = new Map<string, { value: V; expiresAt: number }>();

  constructor(private readonly ttlMs: number) {}

  get(key: string): V | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;

    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }

    return entry.value;
  }

  set(key: string, value: V): void {
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }

  clear(): void {
    this.store.clear();
  }
}
