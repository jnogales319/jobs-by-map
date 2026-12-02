/**
 * Domain model — see docs/SPEC.md §3 for the rationale behind each shape.
 *
 * A search result is a Company, not a raw job posting (§3). A company may have
 * several qualifying offices, but renders as a single row with a flat job list,
 * because individual postings usually can't be reliably attributed to one
 * specific office (§3.2).
 */

export type WorkArrangement = 'remote' | 'hybrid' | 'onsite' | 'unknown';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/**
 * A physical office location that qualified for a search (i.e. fell within the
 * query's range). `distanceMiles` is approximate — see docs/SPEC.md §3.1a for why:
 * provider geocoding is city/area-centroid precision, not a per-listing geocode.
 */
export interface Office {
  locationLabel: string;
  coordinates: Coordinates;
  distanceMiles: number;
}

export interface JobPosting {
  title: string;
  workArrangement: WorkArrangement;
  applyUrl: string;
  /** Best-effort only — frequently absent outside dedicated job boards (§3.3). */
  postedDate?: string;
}

export interface Company {
  name: string;
  careersPageUrl: string;
  /** Only offices that qualified for this query (§3.1). */
  offices: Office[];
  /** Flat — not attributed to a specific office (§3.2). */
  matchedJobs: JobPosting[];
  /** Distance to the nearest qualifying office. */
  distanceMiles: number;
}

export interface SearchQuery {
  location: string;
  /** Miles. Defaults to 25 per docs/SPEC.md §4. */
  rangeMiles: number;
  titleFilter: string;
  /**
   * Optional, defaults to false/unset. Best-effort filter excluding
   * defense/DoD/military-related jobs — a company-name denylist plus a
   * text keyword heuristic (docs/SPEC.md §7), not a guarantee: the denylist
   * is inherently incomplete, and the keyword heuristic can have false
   * positives/negatives.
   */
  excludeDefense?: boolean;
}

export interface SearchResult {
  query: SearchQuery;
  companies: Company[];
  /**
   * True if Adzuna reports more matching jobs beyond what's been fetched so
   * far — the frontend should offer "load more" when this is true. Each
   * additional page costs a real Adzuna call (docs/SPEC.md §7), so this
   * isn't fetched speculatively.
   */
  hasMore: boolean;
}
