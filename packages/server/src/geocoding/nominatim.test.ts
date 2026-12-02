import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GeocodeError, clearGeocodeCacheForTests, geocodeLocation } from './nominatim.js';

function fakeFetch(results: Array<{ lat: string; lon: string }>, ok = true) {
  return vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 500,
    statusText: ok ? 'OK' : 'Internal Server Error',
    json: async () => results,
  });
}

describe('geocodeLocation', () => {
  beforeEach(() => {
    clearGeocodeCacheForTests();
  });

  it('parses the first result into Coordinates', async () => {
    const fetchImpl = fakeFetch([{ lat: '32.7157', lon: '-117.1611' }]);

    const coordinates = await geocodeLocation('San Diego, CA', fetchImpl);

    expect(coordinates).toEqual({ latitude: 32.7157, longitude: -117.1611 });
  });

  it('scopes the query to the US — a bare ZIP is otherwise globally ambiguous', async () => {
    // Confirmed in manual testing: "92121" (San Diego, CA) resolved to a
    // matching postal code in Klaipėda, Lithuania without this, silently
    // zeroing out every real result rather than erroring.
    const fetchImpl = fakeFetch([{ lat: '32.9028478', lon: '-117.1906637' }]);

    await geocodeLocation('92121', fetchImpl);

    const [url] = fetchImpl.mock.calls[0] as [string];
    expect(url).toContain('countrycodes=us');
  });

  it('sends a descriptive User-Agent header, per Nominatim usage policy', async () => {
    const fetchImpl = fakeFetch([{ lat: '1', lon: '2' }]);

    await geocodeLocation('Somewhere', fetchImpl);

    expect(fetchImpl).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: { 'User-Agent': expect.stringContaining('jobs-by-map') },
      }),
    );
  });

  it('caches by location string — a repeated query does not call fetch again', async () => {
    const fetchImpl = fakeFetch([{ lat: '32.7157', lon: '-117.1611' }]);

    await geocodeLocation('San Diego, CA', fetchImpl);
    await geocodeLocation('San Diego, CA', fetchImpl);
    await geocodeLocation('san diego, ca', fetchImpl); // case-insensitive cache key

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('throws GeocodeError when no results are returned (e.g. a nonsense location)', async () => {
    const fetchImpl = fakeFetch([]);

    await expect(geocodeLocation('asdkfjhaslkdjfh', fetchImpl)).rejects.toThrow(GeocodeError);
  });

  it('throws GeocodeError when the request itself fails', async () => {
    const fetchImpl = fakeFetch([], false);

    await expect(geocodeLocation('San Diego, CA', fetchImpl)).rejects.toThrow(GeocodeError);
  });

  it('never expires — coordinates for a location string don’t change (docs/SPEC.md §7)', async () => {
    const fetchImpl = fakeFetch([{ lat: '32.7157', lon: '-117.1611' }]);

    await geocodeLocation('San Diego, CA', fetchImpl);

    vi.useFakeTimers();
    try {
      // Comfortably longer than the provider-response cache's TTL, and than
      // any TTL this cache used to have — still should not re-fetch.
      vi.advanceTimersByTime(1000 * 60 * 60 * 24 * 365);
      await geocodeLocation('San Diego, CA', fetchImpl);
    } finally {
      vi.useRealTimers();
    }

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
