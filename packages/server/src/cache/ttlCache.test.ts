import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TtlCache } from './ttlCache.js';

describe('TtlCache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns a stored value before it expires', () => {
    const cache = new TtlCache<string>(1000);
    cache.set('key', 'value');
    expect(cache.get('key')).toBe('value');
  });

  it('returns undefined for a key that was never set', () => {
    const cache = new TtlCache<string>(1000);
    expect(cache.get('missing')).toBeUndefined();
  });

  it('expires entries after the configured TTL', () => {
    const cache = new TtlCache<string>(1000);
    cache.set('key', 'value');

    vi.advanceTimersByTime(1001);

    expect(cache.get('key')).toBeUndefined();
  });

  it('clear() empties the cache', () => {
    const cache = new TtlCache<string>(1000);
    cache.set('key', 'value');
    cache.clear();
    expect(cache.get('key')).toBeUndefined();
  });
});
