import type { Coordinates } from '@jobs-by-map/shared';

/**
 * Adzuna adapter — see docs/SPEC.md §3.1a/§7 for what was empirically
 * confirmed against a live key before this was written:
 *  - the `distance` param (miles) is genuinely respected
 *  - `latitude`/`longitude` are area-centroid precision, NOT per-listing —
 *    treat distance as approximate, never implied-exact
 *  - no native remote filter exists; work arrangement must come from parsing
 *    title/description text (not done here — this adapter only normalizes
 *    what Adzuna actually returns)
 *  - `results_per_page` has a hard cap at 50 — requesting more returns 50
 *    anyway
 *  - `what_or` does genuine OR matching across its (space-separated) terms,
 *    distinct from `what`'s stricter phrase/AND match — confirmed by a
 *    two-term query (two unrelated disciplines) returning a mix of both,
 *    not an intersection
 *
 * Only the fields this app actually uses are typed below. Adzuna's responses
 * carry more (salary, category, etc.) that we deliberately ignore for now.
 */

const ADZUNA_SEARCH_BASE_URL = 'https://api.adzuna.com/v1/api/jobs/us/search';

export interface AdzunaCredentials {
  appId: string;
  appKey: string;
}

export interface AdzunaSearchParams {
  where: string;
  /**
   * Free-text search term, ANDed against title/description by Adzuna.
   * Optional and deliberately NOT set to the user's titleFilter by the
   * search pipeline (docs/SPEC.md §7) — Adzuna's own fuzzy text match would
   * pre-filter which jobs we ever see, before our own alias-cluster matcher
   * (titleMatcher.ts) gets a chance to. That both defeats the point of
   * having a curated matcher (a job titled only "SWE" might never come
   * back) and can silently drop a company's only locally-posted job that's
   * needed purely as office-evidence (§3.1) regardless of its title.
   */
  what?: string;
  /**
   * OR-matched keywords (space-separated) — empirically confirmed to do
   * genuine OR matching across terms (docs/SPEC.md §7), unlike `what`'s
   * stricter phrase/AND match. Used as a coarse, recall-preserving
   * pre-filter on the one page we can fetch (RESULTS_PER_PAGE), not a
   * precise discipline filter — that's still titleMatcher.ts's job, applied
   * to whatever comes back.
   */
  whatOr?: string;
  /** Miles. Confirmed working empirically (§3.1a) — omit to use Adzuna's implicit default. */
  distanceMiles?: number;
  resultsPerPage?: number;
  /**
   * Adzuna's own page number (1-based), part of the URL path rather than a
   * query param. Defaults to 1. Used by the "load more" flow
   * (search/searchPipeline.ts) to fetch specifically the next unfetched
   * page for an existing search rather than re-fetching page 1.
   */
  page?: number;
}

interface AdzunaRawJob {
  title: string;
  description?: string;
  created?: string;
  redirect_url: string;
  company?: { display_name?: string };
  location?: { display_name?: string; area?: string[] };
  latitude?: number;
  longitude?: number;
}

interface AdzunaRawResponse {
  count: number;
  results: AdzunaRawJob[];
}

/**
 * A job result normalized to just what this app needs. Deliberately does NOT
 * include a work-arrangement field — that's a separate, text-based parsing
 * step layered on top, not something Adzuna's schema provides (§3.1a).
 */
export interface NormalizedAdzunaJob {
  title: string;
  companyName: string;
  applyUrl: string;
  postedDate?: string;
  locationLabel?: string;
  coordinates?: Coordinates;
  /**
   * Kept (unlike most of Adzuna's payload) because it's the only signal
   * available for deriving work arrangement (remote/hybrid/onsite) — Adzuna
   * has no structured field for that (§3.1a), so title+description text is
   * all there is to parse.
   */
  description?: string;
}

export interface NormalizedAdzunaSearch {
  totalCount: number;
  jobs: NormalizedAdzunaJob[];
}

export function buildAdzunaSearchUrl(
  params: AdzunaSearchParams,
  credentials: AdzunaCredentials,
): string {
  const page = params.page ?? 1;
  const url = new URL(`${ADZUNA_SEARCH_BASE_URL}/${page}`);
  url.searchParams.set('app_id', credentials.appId);
  url.searchParams.set('app_key', credentials.appKey);
  url.searchParams.set('where', params.where);
  url.searchParams.set('content-type', 'application/json');

  if (params.what !== undefined) {
    url.searchParams.set('what', params.what);
  }
  if (params.whatOr !== undefined) {
    url.searchParams.set('what_or', params.whatOr);
  }
  if (params.distanceMiles !== undefined) {
    url.searchParams.set('distance', String(params.distanceMiles));
  }
  if (params.resultsPerPage !== undefined) {
    url.searchParams.set('results_per_page', String(params.resultsPerPage));
  }

  return url.toString();
}

/**
 * Pure normalization — no network I/O, so it's tested against a recorded
 * fixture (see __fixtures__/adzuna-search-response.json) rather than live
 * calls, per docs/SPEC.md §8.
 */
export function normalizeAdzunaResponse(raw: AdzunaRawResponse): NormalizedAdzunaSearch {
  return {
    totalCount: raw.count,
    jobs: raw.results.map((job) => {
      const hasCoordinates = job.latitude !== undefined && job.longitude !== undefined;

      // exactOptionalPropertyTypes forbids assigning `undefined` to an
      // optional key explicitly — the key must be omitted entirely instead.
      return {
        title: job.title,
        companyName: job.company?.display_name ?? 'Unknown',
        applyUrl: job.redirect_url,
        ...(job.created !== undefined && { postedDate: job.created }),
        ...(job.location?.display_name !== undefined && {
          locationLabel: job.location.display_name,
        }),
        ...(hasCoordinates && {
          coordinates: { latitude: job.latitude as number, longitude: job.longitude as number },
        }),
        ...(job.description !== undefined && { description: job.description }),
      };
    }),
  };
}

/**
 * Thrown on a non-OK Adzuna response. Carries the HTTP status so callers
 * (app.ts) can differentiate bad-credentials/rate-limit/outage server-side
 * (at least in logs) instead of collapsing every failure into one generic
 * message.
 */
export class AdzunaError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'AdzunaError';
  }
}

/**
 * The actual network call. Deliberately thin — all the logic worth testing
 * lives in normalizeAdzunaResponse above and in the error-status mapping
 * here (exercised with a stubbed fetch in adzuna.test.ts — no live network).
 */
export async function searchAdzuna(
  params: AdzunaSearchParams,
  credentials: AdzunaCredentials,
): Promise<NormalizedAdzunaSearch> {
  const response = await fetch(buildAdzunaSearchUrl(params, credentials));

  if (!response.ok) {
    throw new AdzunaError(
      `Adzuna search failed: ${response.status} ${response.statusText}`,
      response.status,
    );
  }

  const raw = (await response.json()) as AdzunaRawResponse;
  return normalizeAdzunaResponse(raw);
}
