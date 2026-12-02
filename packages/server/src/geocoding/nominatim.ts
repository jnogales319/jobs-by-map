import type { Coordinates } from '@jobs-by-map/shared';
import { normalizeKey } from '../util/normalizeKey.js';

/**
 * Geocodes the *query* location (not job postings — the Adzuna adapter
 * already carries its own, area-centroid-precision coordinates for those,
 * §3.1a). We need our own coordinate for the query location so we can
 * compute real distances against results and enforce our own range filter
 * (docs/SPEC.md §7) rather than trusting Adzuna's `distance` param alone.
 *
 * Uses Nominatim (OpenStreetMap's free geocoder) — no API key, consistent
 * with already choosing Leaflet/OSM for the map rather than a paid-key
 * provider. Per Nominatim's usage policy: a descriptive User-Agent, and an
 * in-process cache (keyed by the location string) so repeated searches for
 * the same place don't re-hit it. No retries/backoff for v1 — a failed or
 * empty lookup just throws GeocodeError, which the route turns into a clear
 * 400.
 */

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'jobs-by-map (personal project)';

// Deliberately a plain Map, not a TtlCache: a location string's coordinates
// don't change, so per docs/SPEC.md §7 this cache has no expiry at all — it
// just lives for the process's lifetime. This is intentional, not an
// oversight (an earlier version of this cache had a 24h TTL; that was wrong
// per the spec and has been removed).
const geocodeCache = new Map<string, Coordinates>();

interface NominatimResult {
  lat: string;
  lon: string;
}

export class GeocodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeocodeError';
  }
}

/**
 * Geocodes a free-text location string to coordinates. `fetchImpl` is
 * injectable so the caching behavior is unit-testable with a fake fetch
 * without hitting the network (docs/SPEC.md §8 — no live network in tests).
 */
export async function geocodeLocation(
  location: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Coordinates> {
  const key = normalizeKey(location);
  const cached = geocodeCache.get(key);
  if (cached) {
    return cached;
  }

  const url = new URL(NOMINATIM_URL);
  url.searchParams.set('q', location);
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '1');
  // US-only scope (docs/SPEC.md §2) — without this, a bare numeric string
  // like a ZIP code is ambiguous globally. Confirmed in manual testing:
  // "92121" (San Diego, CA) resolved to a matching postal code in Klaipėda,
  // Lithuania instead, ~6,000 miles off, which silently zeroed out every
  // real result rather than erroring (every company failed the distance
  // check against the wrong origin).
  url.searchParams.set('countrycodes', 'us');

  const response = await fetchImpl(url.toString(), {
    headers: { 'User-Agent': USER_AGENT },
  });

  if (!response.ok) {
    throw new GeocodeError(`Geocoding request failed: ${response.status} ${response.statusText}`);
  }

  const results = (await response.json()) as NominatimResult[];
  const first = results[0];

  if (!first) {
    throw new GeocodeError(`Could not find a location matching "${location}"`);
  }

  const coordinates: Coordinates = { latitude: Number(first.lat), longitude: Number(first.lon) };
  geocodeCache.set(key, coordinates);
  return coordinates;
}

/** Exposed for tests only — resets the module-level cache between cases. */
export function clearGeocodeCacheForTests(): void {
  geocodeCache.clear();
}
