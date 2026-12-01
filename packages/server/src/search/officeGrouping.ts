import type { Company, Coordinates, JobPosting, Office } from '@jobs-by-map/shared';
import { distanceInMiles } from '@jobs-by-map/shared';
import type { NormalizedAdzunaJob } from '../adapters/adzuna.js';
import { matchesTitleFilter } from '../matching/titleMatcher.js';
import { detectWorkArrangement } from './workArrangement.js';

export interface GroupIntoCompaniesOptions {
  /** The geocoded query location — what distances are measured from. */
  origin: Coordinates;
  rangeMiles: number;
  titleFilter: string;
}

interface OfficeCandidate extends Coordinates {
  locationLabel: string;
}

/**
 * Groups normalized Adzuna jobs into Company rows per docs/SPEC.md §3 /
 * §3.1 / §3.2. Pure function — no network I/O — so it's unit-testable without
 * live calls (docs/SPEC.md §8), unlike the adapter call and geocoding that
 * feed it.
 *
 * Office qualification (§3.1) is evaluated over *all* of a company's jobs in
 * this result set, not just the ones that pass the title matcher below —
 * office existence is a location fact about the company, independent of
 * which specific posting happens to carry it. `matchedJobs` is filtered
 * separately. A company is only included if it clears BOTH bars: at least
 * one real office within range, and at least one job that actually matches
 * the title filter (an office-qualifying company with zero matching jobs has
 * nothing to show for this query, per §1 — "the specific job postings that
 * matched the filter").
 */
export function groupIntoCompanies(
  jobs: readonly NormalizedAdzunaJob[],
  { origin, rangeMiles, titleFilter }: GroupIntoCompaniesOptions,
): Company[] {
  // Grouped by a normalized key (trim, collapse internal whitespace,
  // case-fold) rather than exact string equality — real Adzuna data varies
  // ("Leidos" / "Leidos " / "LEIDOS" have all been observed), and treating
  // those as different companies would both split one company's jobs
  // across multiple rows and dilute its office evidence. The *display*
  // name keeps the first-seen original casing/whitespace rather than the
  // normalized form.
  const byCompany = new Map<string, { displayName: string; jobs: NormalizedAdzunaJob[] }>();
  for (const job of jobs) {
    const key = normalizeCompanyKey(job.companyName);
    const existing = byCompany.get(key);
    if (existing) {
      existing.jobs.push(job);
    } else {
      byCompany.set(key, { displayName: job.companyName.trim(), jobs: [job] });
    }
  }

  const companies: Company[] = [];

  for (const { displayName: companyName, jobs: companyJobs } of byCompany.values()) {
    // Office evidence (§3.1): only jobs with coordinates count — a bare
    // "Remote" posting (no city) contributes none, which is how a
    // remote-only, no-city-anywhere company is correctly excluded.
    const officeCandidates: OfficeCandidate[] = companyJobs
      .filter(
        (job): job is NormalizedAdzunaJob & { coordinates: Coordinates } =>
          job.coordinates !== undefined,
      )
      .map((job) => ({
        latitude: job.coordinates.latitude,
        longitude: job.coordinates.longitude,
        locationLabel: job.locationLabel ?? 'Unknown location',
      }));

    // Enforce the range filter ourselves rather than trusting whatever
    // Adzuna's own `distance` param already filtered (docs/SPEC.md §7) — the
    // query's real geocoded origin is what these distances are measured
    // from.
    const withinRange = officeCandidates.filter(
      (candidate) => distanceInMiles(origin, candidate) <= rangeMiles,
    );

    if (withinRange.length === 0) {
      continue; // no qualifying office — company excluded (§3.1)
    }

    const dedupedOffices = dedupeByCoordinates(withinRange);

    const matchedJobs: JobPosting[] = companyJobs
      .filter((job) => matchesTitleFilter(job.title, titleFilter))
      .map((job) => ({
        title: job.title,
        workArrangement: detectWorkArrangement(`${job.title} ${job.description ?? ''}`),
        applyUrl: job.applyUrl,
        ...(job.postedDate !== undefined && { postedDate: job.postedDate }),
      }));

    if (matchedJobs.length === 0) {
      continue; // office exists, but nothing here matches this query's title filter
    }

    // Computed once per office and reused for both the office list and the
    // company's overall (nearest) distance — distanceInMiles was previously
    // called twice per office (once via nearest(), again here).
    const offices: Office[] = dedupedOffices.map((candidate) => ({
      locationLabel: candidate.locationLabel,
      coordinates: { latitude: candidate.latitude, longitude: candidate.longitude },
      distanceMiles: distanceInMiles(origin, candidate),
    }));

    const nearestDistanceMiles = Math.min(...offices.map((office) => office.distanceMiles));

    companies.push({
      name: companyName,
      // Adzuna doesn't expose a canonical careers-page URL for a company —
      // the first matched job's own apply link is used as a reasonable
      // stand-in for v1. A "real" careers-page lookup (e.g. deriving a
      // domain and guessing /careers) is out of scope here.
      // matchedJobs is non-empty here (guarded above), so the index access
      // is safe despite noUncheckedIndexedAccess.
      careersPageUrl: matchedJobs[0]!.applyUrl,
      offices,
      matchedJobs,
      distanceMiles: nearestDistanceMiles,
    });
  }

  // Default sort: distance (docs/SPEC.md §6).
  companies.sort((a, b) => a.distanceMiles - b.distanceMiles);

  return companies;
}

function normalizeCompanyKey(companyName: string): string {
  return companyName.trim().replace(/\s+/g, ' ').toLowerCase();
}

// Offices within this distance of an already-accepted one are treated as
// the same physical location. Adzuna has been empirically confirmed to
// return bit-identical area-centroid coordinates for same-area postings
// (§3.1a), so exact-equality dedup has worked in practice — this is
// hardening against near-but-not-exact duplicates (e.g. a slightly
// different centroid from a provider update) using the distance math we
// already have, rather than a separate ad hoc mechanism.
const OFFICE_DEDUPE_EPSILON_MILES = 0.1;

function dedupeByCoordinates<T extends Coordinates>(candidates: T[]): T[] {
  const result: T[] = [];

  for (const candidate of candidates) {
    const isDuplicate = result.some(
      (accepted) => distanceInMiles(accepted, candidate) <= OFFICE_DEDUPE_EPSILON_MILES,
    );
    if (!isDuplicate) {
      result.push(candidate);
    }
  }

  return result;
}
