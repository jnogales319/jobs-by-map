import type { SearchQuery, SearchResult } from '@jobs-by-map/shared';
import {
  type AdzunaCredentials,
  type NormalizedAdzunaSearch,
  searchAdzuna,
} from '../adapters/adzuna.js';
import { TtlCache } from '../cache/ttlCache.js';
import { geocodeLocation } from '../geocoding/nominatim.js';
import { buildAdzunaWhatOrTerms } from '../matching/titleMatcher.js';
import { normalizeKey } from '../util/normalizeKey.js';
import { isDefenseRelated } from './defenseFilter.js';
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
 * has a hard cap on total calls), not just latency.
 *
 * 50 is Adzuna's actual hard cap, empirically confirmed against a live call
 * (not an estimate): requesting `results_per_page=100` against a real query
 * still returned exactly 50 results. Asking for more than this does nothing.
 *
 * Known, accepted limitation: a dense metro's relevant postings can exceed
 * one page, in which case this result set is a (recency-ordered, per
 * Adzuna's default sort) sample, not a guaranteed-complete one. Tracked in
 * docs/SPEC.md §9 as a cuttable-for-now feature (pagination), not silently
 * ignored. The `what_or` pre-filter below (docs/SPEC.md §7) narrows what
 * lands in that one page toward relevance, but doesn't remove this ceiling.
 */
const RESULTS_PER_PAGE = 50;

interface CachedProviderResult {
  /** The radius this cache entry was actually fetched at. */
  ceilingRadiusMiles: number;
  result: NormalizedAdzunaSearch;
}

// Keyed on provider+location+the what_or keyword set (docs/SPEC.md §7) —
// not radius, and not the raw titleFilter text either. Adzuna is no longer
// asked to precisely pre-filter by title (see the `what` comment in
// adapters/adzuna.ts) — discipline matching happens entirely in
// titleMatcher.ts, applied fresh against the cached job set on every call.
// The keyword set IS part of the key (unlike the original location-only
// design) because it genuinely changes what gets fetched: two titleFilters
// that map to the same curated cluster (e.g. "Software Developer" and
// "Software Engineer") share one cache entry, same as before; a titleFilter
// outside any cluster gets its own entry keyed by its own words, which is
// correct — the fetch itself differs, not just the filter text.
const providerCache = new TtlCache<CachedProviderResult>(PROVIDER_CACHE_TTL_MS);

// Dedupes concurrent identical-key requests (e.g. a double-click, or two
// browser tabs) to the same in-flight Adzuna call instead of two separate
// live calls racing to populate the cache.
const pendingRequests = new Map<string, Promise<CachedProviderResult>>();

function providerCacheKey(query: SearchQuery, whatOrTerms: readonly string[]): string {
  return `adzuna:${normalizeKey(query.location)}:${whatOrTerms.join(',')}`;
}

async function fetchAndCache(
  key: string,
  ceilingRadiusMiles: number,
  query: SearchQuery,
  whatOrTerms: readonly string[],
  credentials: AdzunaCredentials,
): Promise<CachedProviderResult> {
  const fetchPromise = searchAdzuna(
    {
      where: query.location,
      distanceMiles: ceilingRadiusMiles,
      resultsPerPage: RESULTS_PER_PAGE,
      ...(whatOrTerms.length > 0 && { whatOr: whatOrTerms.join(' ') }),
    },
    credentials,
  ).then((result) => {
    const entry: CachedProviderResult = { ceilingRadiusMiles, result };
    // Don't let a slower, narrower-ceiling fetch clobber an already-cached
    // wider one (possible if two requests with different rangeMiles race).
    const existing = providerCache.get(key);
    if (!existing || ceilingRadiusMiles >= existing.ceilingRadiusMiles) {
      providerCache.set(key, entry);
    }
    return entry;
  });

  pendingRequests.set(key, fetchPromise);
  try {
    return await fetchPromise;
  } finally {
    if (pendingRequests.get(key) === fetchPromise) {
      pendingRequests.delete(key);
    }
  }
}

/**
 * Returns a provider result whose ceilingRadiusMiles is at least
 * `query.rangeMiles`, fetching (or re-fetching, widening the ceiling) as
 * needed. A cache hit at a sufficient ceiling costs nothing; a miss, or a
 * requested range that exceeds the cached ceiling, calls Adzuna and
 * overwrites the cache entry with the new (possibly wider) ceiling. An
 * in-flight fetch for the same key is reused rather than duplicated.
 */
async function getProviderResult(
  query: SearchQuery,
  credentials: AdzunaCredentials,
): Promise<NormalizedAdzunaSearch> {
  const whatOrTerms = buildAdzunaWhatOrTerms(query.titleFilter);
  const key = providerCacheKey(query, whatOrTerms);
  const cached = providerCache.get(key);

  if (cached && query.rangeMiles <= cached.ceilingRadiusMiles) {
    return cached.result;
  }

  const pending = pendingRequests.get(key);
  if (pending) {
    const entry = await pending;
    if (query.rangeMiles <= entry.ceilingRadiusMiles) {
      return entry.result;
    }
    // The in-flight fetch's ceiling won't cover this request — fall through
    // and fetch fresh at a wider one.
  }

  const ceilingRadiusMiles = Math.max(
    DEFAULT_CEILING_RADIUS_MILES,
    query.rangeMiles,
    cached?.ceilingRadiusMiles ?? 0,
  );

  const entry = await fetchAndCache(key, ceilingRadiusMiles, query, whatOrTerms, credentials);
  return entry.result;
}

export async function runSearch(
  query: SearchQuery,
  credentials: AdzunaCredentials,
): Promise<SearchResult> {
  // Geocoding and the provider fetch are independent of each other — run
  // them concurrently so the pipeline pays the max of the two round-trips,
  // not their sum.
  const [origin, providerResult] = await Promise.all([
    geocodeLocation(query.location),
    getProviderResult(query, credentials),
  ]);

  // Optional, best-effort defense/DoD/military exclusion (docs/SPEC.md §7)
  // — applied to the candidate job list itself, before office-grouping, so
  // a defense-only job never counts as office-evidence either, and a
  // company with both defense and non-defense local postings still
  // qualifies on its non-defense one(s).
  const jobs = query.excludeDefense
    ? providerResult.jobs.filter((job) => !isDefenseRelated(job))
    : providerResult.jobs;

  // Enforce the *requested* range ourselves — the provider result may have
  // been fetched at a wider ceiling (cached from an earlier, larger-range
  // search, or just the default ceiling itself).
  const companies = groupIntoCompanies(jobs, {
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
