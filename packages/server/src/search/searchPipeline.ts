import type { SearchQuery, SearchResult } from '@jobs-by-map/shared';
import {
  type AdzunaCredentials,
  type NormalizedAdzunaJob,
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
 * ceiling-radius, paginated) -> group into companies / qualify offices /
 * match titles. Orchestration only — the actual logic worth unit-testing as
 * pure functions lives in titleMatcher/officeGrouping/the geocode cache;
 * this module's own caching behavior is unit-tested in
 * searchPipeline.test.ts with a stubbed fetch (no live network —
 * docs/SPEC.md §8).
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
 * Per-page result size. Adzuna paginates, and v1 only ever fetched page 1 —
 * now extended with an explicit "load more" flow (docs/SPEC.md §7) that
 * fetches additional pages one at a time, on request, rather than looping
 * through all of them automatically — more pages means more Adzuna calls,
 * which is real call-budget cost (a free-tier key has a hard cap on total
 * calls), not just latency.
 *
 * 50 is Adzuna's actual hard cap, empirically confirmed against a live call
 * (not an estimate): requesting `results_per_page=100` against a real query
 * still returned exactly 50 results. Asking for more than this does nothing.
 *
 * Known, accepted limitation: "load more" extends how far a user can dig,
 * but each additional page still costs a real Adzuna call, and a very large
 * `totalCount` (8,094 was observed for an unfiltered local search) could
 * mean a user who keeps clicking "load more" burns through call budget
 * fast. That's an inherent tradeoff of a rate-limited free-tier key, not a
 * bug — documented in docs/SPEC.md §7, not hidden.
 */
const RESULTS_PER_PAGE = 50;

interface CachedProviderResult {
  /** The radius this cache entry was actually fetched at. */
  ceilingRadiusMiles: number;
  /**
   * The Adzuna `where` text that actually produced this entry — not
   * necessarily `query.location` (a fallback retry may have discovered a
   * different, working `where` for this generation). "Load more" reuses
   * this for its next-page fetch instead of re-deriving `query.location`,
   * so it doesn't silently re-hit the same broken raw text a fallback
   * retry already worked around.
   */
  where: string;
  /** Jobs accumulated across every Adzuna page fetched so far for this key. */
  jobs: NormalizedAdzunaJob[];
  /** How many Adzuna pages have actually been fetched for this key. */
  pagesFetched: number;
  /** Adzuna's own reported total match count, as of the most recent fetch. */
  totalCount: number;
  /**
   * True once a fallback `where` retry (see `refetchWithFallbackWhere`
   * below) has been attempted for this entry's generation — successfully or
   * not. Prevents re-retrying a genuine dead-end location on every repeated
   * identical search within the cache TTL, once the fallback has already
   * been tried once.
   */
  fallbackAttempted: boolean;
}

function hasMorePages(entry: CachedProviderResult): boolean {
  return entry.pagesFetched * RESULTS_PER_PAGE < entry.totalCount;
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
// correct — the fetch itself differs, not just the filter text. Pagination
// state (jobs/pagesFetched/totalCount) lives *inside* the cached value, not
// the key — "load more" extends the same entry rather than creating a new one.
const providerCache = new TtlCache<CachedProviderResult>(PROVIDER_CACHE_TTL_MS);

// Dedupes concurrent identical-key requests (e.g. a double-click, or two
// browser tabs) to the same in-flight Adzuna call instead of two separate
// live calls racing to populate the cache.
const pendingRequests = new Map<string, Promise<CachedProviderResult>>();

function providerCacheKey(query: SearchQuery, whatOrTerms: readonly string[]): string {
  return `adzuna:${normalizeKey(query.location)}:${whatOrTerms.join(',')}`;
}

/**
 * Fetches exactly one Adzuna page (`page`) and merges it into whatever was
 * already accumulated for this key, overwriting the cache entry. Used for
 * the initial page-1 fetch (with `previousJobs: []`), for "load more" (with
 * `previousJobs` set to whatever's cached so far), and for the fallback-where
 * retry (`refetchWithFallbackWhere` below).
 */
async function fetchPage(
  key: string,
  page: number,
  ceilingRadiusMiles: number,
  previousJobs: readonly NormalizedAdzunaJob[],
  where: string,
  whatOrTerms: readonly string[],
  credentials: AdzunaCredentials,
  fallbackAttempted = false,
): Promise<CachedProviderResult> {
  const fetchPromise = searchAdzuna(
    {
      where,
      distanceMiles: ceilingRadiusMiles,
      resultsPerPage: RESULTS_PER_PAGE,
      page,
      ...(whatOrTerms.length > 0 && { whatOr: whatOrTerms.join(' ') }),
    },
    credentials,
  ).then((result) => {
    const entry: CachedProviderResult = {
      ceilingRadiusMiles,
      where,
      jobs: [...previousJobs, ...result.jobs],
      pagesFetched: page,
      totalCount: result.totalCount,
      fallbackAttempted,
    };
    // Don't let a slower/earlier fetch clobber an already-cached, further-
    // along entry (possible if two requests race): only overwrite if this
    // fetch is for a strictly wider ceiling (a new "generation" of results —
    // see fetchNext below), or is at least as far along page-wise for the
    // same ceiling.
    const existing = providerCache.get(key);
    const isNewerGeneration = !existing || ceilingRadiusMiles > existing.ceilingRadiusMiles;
    const isSameGenerationFurtherAlong =
      existing &&
      ceilingRadiusMiles === existing.ceilingRadiusMiles &&
      page >= existing.pagesFetched;
    if (isNewerGeneration || isSameGenerationFurtherAlong) {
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

/** Shared by getProviderResult and refetchWithFallbackWhere — both key/size the same cache entry. */
function cacheParamsFor(query: SearchQuery): {
  whatOrTerms: string[];
  key: string;
  ceilingRadiusMiles: number;
} {
  const whatOrTerms = buildAdzunaWhatOrTerms(query.titleFilter);
  return {
    whatOrTerms,
    key: providerCacheKey(query, whatOrTerms),
    ceilingRadiusMiles: Math.max(DEFAULT_CEILING_RADIUS_MILES, query.rangeMiles),
  };
}

/**
 * Ensures the cache entry for this query's key covers at least
 * `pagesRequested` Adzuna pages at a sufficient ceiling radius, fetching
 * only what's actually missing:
 *  - If the cached ceiling is too narrow for `query.rangeMiles`, that's a
 *    genuinely different Adzuna result set (a wider search radius) — fetch
 *    fresh at page 1, discarding any previously accumulated pages rather
 *    than trying to append to them.
 *  - Otherwise, if fewer pages are cached than requested *and* Adzuna
 *    reports more are actually available, fetch exactly one more page than
 *    already cached (never more than one Adzuna call per call to this
 *    function — "load more" always asks for exactly one page past what it
 *    already has).
 *  - Otherwise (enough pages already, or no more exist per totalCount),
 *    return the cached entry as-is — no new Adzuna call.
 * An in-flight fetch for the same key is awaited and reused when it already
 * satisfies what's needed, rather than starting a duplicate.
 */
async function getProviderResult(
  query: SearchQuery,
  credentials: AdzunaCredentials,
  pagesRequested: number,
): Promise<CachedProviderResult> {
  const { whatOrTerms, key, ceilingRadiusMiles } = cacheParamsFor(query);
  const cached = providerCache.get(key);

  const satisfies = (entry: CachedProviderResult): boolean =>
    ceilingRadiusMiles <= entry.ceilingRadiusMiles &&
    (entry.pagesFetched >= pagesRequested || !hasMorePages(entry));

  if (cached && satisfies(cached)) {
    return cached;
  }

  const pending = pendingRequests.get(key);
  if (pending) {
    const entry = await pending;
    if (satisfies(entry)) {
      return entry;
    }
    // The in-flight fetch that just resolved isn't enough on its own (e.g. a
    // wider ceiling is needed, or one more page than it fetched) — fall
    // through and fetch what's still missing.
  }

  if (!cached || ceilingRadiusMiles > cached.ceilingRadiusMiles) {
    // Ceiling needs (re)establishing — a wider search radius is a genuinely
    // different Adzuna result set; old accumulated pages can't just be
    // appended to, so start fresh at page 1.
    return await fetchPage(
      key,
      1,
      ceilingRadiusMiles,
      [],
      query.location,
      whatOrTerms,
      credentials,
    );
  }

  // Ceiling is already sufficient; fetch exactly one page past what's cached.
  // Reuses cached.where (not query.location) — if a fallback retry is what
  // actually produced this generation, "load more" must keep using that
  // same working where, not silently revert to the raw text that failed.
  const nextPage = cached.pagesFetched + 1;
  return await fetchPage(
    key,
    nextPage,
    ceilingRadiusMiles,
    cached.jobs,
    cached.where,
    whatOrTerms,
    credentials,
    cached.fallbackAttempted,
  );
}

/**
 * Adzuna's own `where` resolver is coarser than Nominatim's (confirmed
 * empirically — see nominatim.ts's `GeocodeResult` doc comment): a real
 * neighborhood/submarket Nominatim geocodes correctly can still come back
 * from Adzuna as `count: 0`. Called from runSearch only when the primary
 * attempt (at the raw query text) reports zero total results — re-fetches
 * page 1 using the broader Nominatim-derived fallback instead, overwriting
 * the zero-result cache entry so a repeated identical search (or "load
 * more") doesn't pay this twice.
 */
async function refetchWithFallbackWhere(
  query: SearchQuery,
  credentials: AdzunaCredentials,
  fallbackWhere: string,
): Promise<CachedProviderResult> {
  const { whatOrTerms, key, ceilingRadiusMiles } = cacheParamsFor(query);

  // A concurrent sibling call (a double-click, or two tabs hitting the same
  // zero-result location at once) may already be retrying this exact key —
  // share its in-flight fetch rather than firing a second live Adzuna call,
  // same invariant getProviderResult already upholds for the primary fetch.
  const pending = pendingRequests.get(key);
  if (pending) {
    const entry = await pending;
    if (entry.where === fallbackWhere && entry.ceilingRadiusMiles === ceilingRadiusMiles) {
      return entry;
    }
    // Not what this call needed (e.g. an unrelated concurrent fetch for a
    // different ceiling/where happened to share the key) — fetch it ourselves.
  }

  return await fetchPage(
    key,
    1,
    ceilingRadiusMiles,
    [],
    fallbackWhere,
    whatOrTerms,
    credentials,
    true,
  );
}

export async function runSearch(
  query: SearchQuery,
  credentials: AdzunaCredentials,
  page = 1,
): Promise<SearchResult> {
  // Geocoding and the provider fetch are independent of each other — run
  // them concurrently so the pipeline pays the max of the two round-trips,
  // not their sum.
  const [origin, providerEntry] = await Promise.all([
    geocodeLocation(query.location),
    getProviderResult(query, credentials, page),
  ]);

  // Adzuna's own `where` resolution can fail on a location Nominatim
  // geocoded just fine (see refetchWithFallbackWhere above) — retried
  // exactly once, only on the initial (page 1) search, and only when
  // Nominatim actually offers a fallback distinct from what was just tried.
  // "load more" never hits this: reaching it already implies page 1
  // succeeded with real jobs, so providerEntry.totalCount is never 0 there.
  const finalEntry =
    page === 1 &&
    !providerEntry.fallbackAttempted &&
    providerEntry.totalCount === 0 &&
    origin.adzunaFallbackWhere &&
    normalizeKey(origin.adzunaFallbackWhere) !== normalizeKey(query.location)
      ? await refetchWithFallbackWhere(query, credentials, origin.adzunaFallbackWhere)
      : providerEntry;

  // Optional, best-effort defense/DoD/military exclusion (docs/SPEC.md §7)
  // — applied to the candidate job list itself, before office-grouping, so
  // a defense-only job never counts as office-evidence either, and a
  // company with both defense and non-defense local postings still
  // qualifies on its non-defense one(s).
  const jobs = query.excludeDefense
    ? finalEntry.jobs.filter((job) => !isDefenseRelated(job))
    : finalEntry.jobs;

  // Enforce the *requested* range ourselves — the provider result may have
  // been fetched at a wider ceiling (cached from an earlier, larger-range
  // search, or just the default ceiling itself).
  const companies = groupIntoCompanies(jobs, {
    origin: origin.coordinates,
    rangeMiles: query.rangeMiles,
    titleFilter: query.titleFilter,
  });

  return { query, companies, hasMore: hasMorePages(finalEntry) };
}

/** Exposed for tests only — resets the module-level provider-response cache between cases. */
export function clearAdzunaCacheForTests(): void {
  providerCache.clear();
}
