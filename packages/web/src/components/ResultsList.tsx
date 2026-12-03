import type { ReactNode } from 'react';
import type { Company } from '@jobs-by-map/shared';

/**
 * Every link into a job posting or company page navigates away from the
 * live search results — kept in sync in one place rather than duplicated
 * per link (both the company and the per-job links use this).
 */
function NewTabLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="visually-hidden"> (opens in a new tab)</span>
    </a>
  );
}

interface ResultsListProps {
  companies: Company[];
  highlightedCompany: string | null;
  onHighlight: (companyName: string | null) => void;
  /**
   * Whether Adzuna reports more matching jobs beyond what's been fetched so
   * far (docs/SPEC.md §7) — controls whether the "Load more" control
   * renders at all. Each additional page is a real Adzuna call, so this is
   * never fetched speculatively.
   */
  hasMore?: boolean;
  /** True while a "load more" request is in flight — disables the control and relabels it. */
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
}

/**
 * The accessible source of truth for results (docs/SPEC.md §8) — the map is a
 * visual enhancement layered on top of this list, not the other way around.
 * Hover AND focus both trigger the highlight, so the map-sync interaction
 * works for keyboard users, not just mouse users.
 */
export function ResultsList({
  companies,
  highlightedCompany,
  onHighlight,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
}: ResultsListProps) {
  if (companies.length === 0) {
    return <p>No companies found. Try widening the range or adjusting the title filter.</p>;
  }

  return (
    <>
      <ul aria-label="Matching companies">
        {companies.map((company) => {
          const isHighlighted = company.name === highlightedCompany;

          return (
            <li key={company.name}>
              <article
                aria-current={isHighlighted ? 'true' : undefined}
                onMouseEnter={() => onHighlight(company.name)}
                onMouseLeave={() => onHighlight(null)}
                onFocus={() => onHighlight(company.name)}
                onBlur={() => onHighlight(null)}
              >
                {/* h2, not h3 — nothing sits between this and the page's h1
                    (caught by the e2e a11y scan's heading-order check). */}
                <h2>
                  {/* This is actually the first matched job's own apply URL,
                      not a real careers page (Adzuna has no such field). */}
                  <NewTabLink href={company.careersPageUrl}>{company.name}</NewTabLink>
                </h2>
                {/* Distance is approximate — provider geocoding is area-centroid
                    precision, not per-listing (docs/SPEC.md §3.1a). */}
                <p>~{company.distanceMiles.toFixed(1)} mi away</p>

                <ul aria-label={`Matching jobs at ${company.name}`}>
                  {company.matchedJobs.map((job) => (
                    <li key={job.title}>
                      <NewTabLink href={job.applyUrl}>{job.title}</NewTabLink>{' '}
                      <span>({job.workArrangement})</span>
                    </li>
                  ))}
                </ul>
              </article>
            </li>
          );
        })}
      </ul>
      {hasMore && onLoadMore && (
        <button type="button" onClick={onLoadMore} disabled={isLoadingMore}>
          {isLoadingMore ? 'Loading more…' : 'Load more'}
        </button>
      )}
    </>
  );
}
