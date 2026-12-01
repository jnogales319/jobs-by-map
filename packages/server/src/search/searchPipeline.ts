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
 * The real end-to-end search pipeline: geocode -> call Adzuna (cached) ->
 * group into companies / qualify offices / match titles. Orchestration only
 * — the actual logic worth unit-testing lives in the pure functions this
 * calls (titleMatcher, officeGrouping, the geocode cache). This function
 * itself touches the network, so it's exercised manually, not in CI
 * (docs/SPEC.md §8).
 */

// Keyed on provider+location+radius+title, per docs/SPEC.md §7.
const ADZUNA_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const adzunaCache = new TtlCache<NormalizedAdzunaSearch>(ADZUNA_CACHE_TTL_MS);

function adzunaCacheKey(query: SearchQuery): string {
  return `adzuna:${query.location.trim().toLowerCase()}:${query.rangeMiles}:${query.titleFilter.trim().toLowerCase()}`;
}

export async function runSearch(
  query: SearchQuery,
  credentials: AdzunaCredentials,
): Promise<SearchResult> {
  const origin = await geocodeLocation(query.location);

  const cacheKey = adzunaCacheKey(query);
  let adzunaResult = adzunaCache.get(cacheKey);
  if (!adzunaResult) {
    adzunaResult = await searchAdzuna(
      { where: query.location, what: query.titleFilter, distanceMiles: query.rangeMiles },
      credentials,
    );
    adzunaCache.set(cacheKey, adzunaResult);
  }

  const companies = groupIntoCompanies(adzunaResult.jobs, {
    origin,
    rangeMiles: query.rangeMiles,
    titleFilter: query.titleFilter,
  });

  return { query, companies };
}

/** Exposed for tests only — resets the module-level Adzuna cache between cases. */
export function clearAdzunaCacheForTests(): void {
  adzunaCache.clear();
}
