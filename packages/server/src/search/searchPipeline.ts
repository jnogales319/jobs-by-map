import type { SearchQuery, SearchResult } from '@jobs-by-map/shared';
import {
  type AdzunaCredentials,
  type NormalizedAdzunaSearch,
  searchAdzuna,
} from '../adapters/adzuna.js';
import { TtlCache } from '../cache/ttlCache.js';
import { geocodeLocation } from '../geocoding/nominatim.js';
import { groupIntoCompanies } from './officeGrouping.js';

/**
 * The real end-to-end search pipeline: geocode -> call Adzuna (cached,
 * ceiling-radius) -> group into companies / qualify offices / match titles.
 * Orchestration only — the actual logic worth unit-testing as pure functions
 * lives in titleMatcher/officeGrouping/the geocode cache; this module's own
 * caching behavior is unit-tested in searchPipeline.test.ts with a stubbed
 * fetch (no live network — docs/SPEC.md §8).
 */

/**
 * Provider-response cache TTL — docs/SPEC.md §7 recommends "~30-60 minute
 * TTL": long enough that back-to-back identical searches in one sitting
 * don't re-hit Adzuna (the actual reason this cache exists), short enough
 * that a user returning later the same day still sees newly posted roles.
 * 45 minutes is the midpoint of that range.
 */
const PROVIDER_CACHE_TTL_MS = 45 * 60 * 1000;

/**
 * Fetch ceiling, in miles — docs/SPEC.md §7: range enforcement happens in
 * our own distance math (officeGrouping.ts), not Adzuna's `distance` param,
 * so the radius we *request* and the radius we *enforce* are decoupled.
 * Rather than caching one Adzuna response per exact rangeMiles (a cache miss
 * on every radius tweak), we always fetch at this generous ceiling and
 * re-filter the same cached set locally for whatever range was actually
 * requested — one provider call covers a user trying 10mi, then 25mi, then
 * 40mi on the same search instead of three. 50mi is the spec's own example
 * value; kept as-is since it already comfortably covers typical US metro-
 * area query ranges without materially inflating per-call result size.
 */
const DEFAULT_CEILING_RADIUS_MILES = 50;

/**
 * Single-page result size. Adzuna paginates, and we deliberately fetch only
 * one page per cache miss rather than looping through pages — pagination
 * means more Adzuna calls, which is real call-budget cost (a free-tier key
 * has a hard cap on total calls), not just latency. 50 is chosen as a
 * generous single-page size; it hasn't been verified against a live call as
 * an actual Adzuna maximum (budget-constrained — see docs/SPEC.md §7), so
 * this is a deliberate, documented estimate, not a measured ceiling.
 *
 * Known, accepted limitation: a dense metro's relevant postings can exceed
 * one page, in which case this result set is a (recency-ordered, per
 * Adzuna's default sort) sample, not a guaranteed-complete one. Tracked in
 * docs/SPEC.md §9 as a cuttable-for-now feature (pagination), not silently
 * ignored.
 */
const RESULTS_PER_PAGE = 50;

interface CachedProviderResult {
  /** The radius this cache entry was actually fetched at. */
  ceilingRadiusMiles: number;
  result: NormalizedAdzunaSearch;
}

// Keyed on provider+location ONLY (docs/SPEC.md §7) — not radius, and not
// title either. Adzuna is no longer asked to pre-filter by title (see the
// `what` comment in adapters/adzuna.ts) — discipline matching happens
// entirely in titleMatcher.ts, applied fresh against the cached job set on
// every call. One cache entry per location now serves every title filter a
// user tries, on top of already serving every range up to its ceiling.
const providerCache = new TtlCache<CachedProviderResult>(PROVIDER_CACHE_TTL_MS);

function providerCacheKey(query: SearchQuery): string {
  return `adzuna:${query.location.trim().toLowerCase()}`;
}

/**
 * Returns a provider result whose ceilingRadiusMiles is at least
 * `query.rangeMiles`, fetching (or re-fetching, widening the ceiling) as
 * needed. A cache hit at a sufficient ceiling costs nothing; a miss, or a
 * requested range that exceeds the cached ceiling, calls Adzuna and
 * overwrites the cache entry with the new (possibly wider) ceiling.
 */
async function getProviderResult(
  query: SearchQuery,
  credentials: AdzunaCredentials,
): Promise<NormalizedAdzunaSearch> {
  const key = providerCacheKey(query);
  const cached = providerCache.get(key);

  if (cached && query.rangeMiles <= cached.ceilingRadiusMiles) {
    return cached.result;
  }

  const ceilingRadiusMiles = Math.max(
    DEFAULT_CEILING_RADIUS_MILES,
    query.rangeMiles,
    cached?.ceilingRadiusMiles ?? 0,
  );

  const result = await searchAdzuna(
    { where: query.location, distanceMiles: ceilingRadiusMiles, resultsPerPage: RESULTS_PER_PAGE },
    credentials,
  );

  providerCache.set(key, { ceilingRadiusMiles, result });
  return result;
}

export async function runSearch(
  query: SearchQuery,
  credentials: AdzunaCredentials,
): Promise<SearchResult> {
  const origin = await geocodeLocation(query.location);
  const providerResult = await getProviderResult(query, credentials);

  // Enforce the *requested* range ourselves — the provider result may have
  // been fetched at a wider ceiling (cached from an earlier, larger-range
  // search, or just the default ceiling itself).
  const companies = groupIntoCompanies(providerResult.jobs, {
    origin,
    rangeMiles: query.rangeMiles,
    titleFilter: query.titleFilter,
  });

  return { query, companies };
}

/** Exposed for tests only — resets the module-level provider-response cache between cases. */
export function clearAdzunaCacheForTests(): void {
  providerCache.clear();
}
