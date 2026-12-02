import type { Company, SearchQuery } from '@jobs-by-map/shared';

/**
 * Versioned so a future shape change can be detected (and ignored, falling
 * back to "no cache") instead of crashing on an old stored payload.
 */
const STORAGE_KEY = 'jobs-by-map:last-search:v1';

export interface CachedSearch {
  query: SearchQuery;
  companies: Company[];
  page: number;
  hasMore: boolean;
  /** ISO timestamp — when this entry was written, for the "last pulled" display. */
  fetchedAt: string;
}

/**
 * A minimal structural check, not a full schema validator — just enough to
 * guarantee the shape `App.tsx` actually destructures (`companies` as an
 * array in particular) so a syntactically-valid but wrongly-shaped stored
 * value (e.g. a stray `42`, or an object missing `companies`) can't reach
 * `centerFromCompanies` and throw on `.flatMap` of `undefined` at mount.
 */
function isCachedSearch(value: unknown): value is CachedSearch {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<CachedSearch>;
  return (
    Array.isArray(candidate.companies) &&
    typeof candidate.page === 'number' &&
    typeof candidate.hasMore === 'boolean' &&
    typeof candidate.fetchedAt === 'string' &&
    typeof candidate.query === 'object' &&
    candidate.query !== null
  );
}

/**
 * This is a cache, not a source of truth: any read failure (storage
 * disabled/unavailable, corrupt JSON, a payload from a future/incompatible
 * version) just means "treat as if nothing were cached," never a thrown
 * error the caller has to handle.
 */
export function readCachedSearch(): CachedSearch | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return isCachedSearch(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Persistence here is a nice-to-have, never allowed to break an otherwise-
 * successful search — storage being full or disabled (e.g. private
 * browsing) is swallowed silently rather than surfaced to the caller.
 */
export function writeCachedSearch(entry: CachedSearch): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Ignored — see doc comment above.
  }
}
