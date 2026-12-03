import { useId, useRef, useState } from 'react';
import type { Company, Coordinates, SearchQuery } from '@jobs-by-map/shared';
import { SearchForm } from './components/SearchForm.tsx';
import { ResultsList } from './components/ResultsList.tsx';
import { ResultsMap } from './components/ResultsMap.tsx';
import { fetchSearchResults } from './api/searchClient.ts';
import { readCachedSearch, writeCachedSearch } from './storage/resultsCache.ts';

type SearchStatus = 'idle' | 'loading' | 'error';
type LoadMoreStatus = 'idle' | 'loading' | 'error';

// San Diego, CA — a reasonable default map center before any search has run
// (docs/SPEC.md §2: initial usage is centered on San Diego).
const DEFAULT_CENTER: Coordinates = { latitude: 32.7157, longitude: -117.1611 };

/**
 * The server's SearchResult doesn't carry the geocoded query origin back
 * (only `query` + `companies`), so the map is recentered on the average of
 * the returned offices instead — good enough to frame the results without
 * widening the API contract just for this.
 */
function centerFromCompanies(companies: Company[], fallback: Coordinates): Coordinates {
  const offices = companies.flatMap((company) => company.offices);
  if (offices.length === 0) {
    return fallback;
  }

  const sum = offices.reduce(
    (acc, office) => ({
      latitude: acc.latitude + office.coordinates.latitude,
      longitude: acc.longitude + office.coordinates.longitude,
    }),
    { latitude: 0, longitude: 0 },
  );

  return { latitude: sum.latitude / offices.length, longitude: sum.longitude / offices.length };
}

function App() {
  const formPanelId = useId();
  // Collapsing the form frees up page-level vertical space so the (already
  // fixed-height, independently-scrolling) results list below needs less
  // outer-page scrolling to come fully into view — raised in manual
  // testing as the form+list together often exceeding one screen. Toggled
  // via the `hidden` attribute, not conditional rendering, so SearchForm
  // stays mounted and never loses whatever the user has typed but not yet
  // submitted while the form is hidden.
  const [isFormCollapsed, setIsFormCollapsed] = useState(false);
  // Read once, synchronously, at mount — so a returning visit shows its
  // last results immediately rather than flashing empty before an effect
  // would run. A cache miss (nothing stored, or a read failure) yields
  // `null`, and every piece of state below falls back to today's defaults.
  const [cachedAtMount] = useState(() => readCachedSearch());

  const [highlightedCompany, setHighlightedCompany] = useState<string | null>(null);
  const [companies, setCompanies] = useState<Company[]>(cachedAtMount?.companies ?? []);
  const [center, setCenter] = useState<Coordinates>(
    cachedAtMount ? centerFromCompanies(cachedAtMount.companies, DEFAULT_CENTER) : DEFAULT_CENTER,
  );
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(cachedAtMount !== null);
  // When the currently-shown results were fetched — restored from the
  // cache at mount, or set fresh after every successful search/load-more.
  // Never touched on a failed fetch (docs/SPEC.md: client-side cache) so a
  // transient error doesn't cost the user their last known-good timestamp.
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(
    cachedAtMount?.fetchedAt ?? null,
  );
  // "Load more" (docs/SPEC.md §7) state, deliberately separate from the
  // main search's status/errorMessage above — a load-more request is
  // additive, not a replacement search, so it must never wipe the
  // currently-shown results the way a fresh search's error path does.
  const [page, setPage] = useState(cachedAtMount?.page ?? 1);
  const [hasMore, setHasMore] = useState(cachedAtMount?.hasMore ?? false);
  const [loadMoreStatus, setLoadMoreStatus] = useState<LoadMoreStatus>('idle');
  // Tracks the in-flight request so a new search (or load-more) can cancel
  // a still-pending older one — otherwise, whichever response resolves
  // *last* wins regardless of submission order (a stale-response race).
  // Shared between handleSearch and handleLoadMore: only one network
  // operation should ever be "the current one" at a time, whichever kind.
  const pendingRequestRef = useRef<AbortController | null>(null);
  // handleLoadMore needs to resubmit the same query the last search used —
  // the user doesn't re-fill the form to see more of the same search.
  // Seeded from the cache so "Load more" works on a restored view without
  // requiring a fresh search first.
  const currentQueryRef = useRef<SearchQuery | null>(cachedAtMount?.query ?? null);

  async function handleSearch(query: SearchQuery) {
    pendingRequestRef.current?.abort();
    const controller = new AbortController();
    pendingRequestRef.current = controller;
    currentQueryRef.current = query;

    setStatus('loading');
    setErrorMessage(null);
    setLoadMoreStatus('idle');

    try {
      const result = await fetchSearchResults(query, controller.signal);
      const fetchedAt = new Date().toISOString();
      setCompanies(result.companies);
      setCenter(centerFromCompanies(result.companies, DEFAULT_CENTER));
      setStatus('idle');
      setPage(1);
      setHasMore(result.hasMore);
      setLastFetchedAt(fetchedAt);
      writeCachedSearch({
        query,
        companies: result.companies,
        page: 1,
        hasMore: result.hasMore,
        fetchedAt,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        // Superseded by a newer search — not a real failure, and that newer
        // search already owns the loading/error state, so there's nothing
        // for this cancelled request to update.
        return;
      }
      setCompanies([]);
      // Otherwise the map stays centered on a stale prior location with no
      // markers on it — reset to the default view along with clearing results.
      setCenter(DEFAULT_CENTER);
      setStatus('error');
      setHasMore(false);
      setErrorMessage(error instanceof Error ? error.message : 'Something went wrong — try again.');
    } finally {
      // Guards against a cancelled request's `finally` running after a
      // newer one has already taken over — only the current request's
      // completion should flip hasSearched.
      if (pendingRequestRef.current === controller) {
        setHasSearched(true);
      }
    }
  }

  async function handleLoadMore() {
    const query = currentQueryRef.current;
    if (!query) {
      return;
    }

    pendingRequestRef.current?.abort();
    const controller = new AbortController();
    pendingRequestRef.current = controller;

    const nextPage = page + 1;
    setLoadMoreStatus('loading');

    try {
      const result = await fetchSearchResults(query, controller.signal, nextPage);
      // The response already reflects the full accumulated job set
      // (page 1 + ... + nextPage) regrouped into companies — replacing
      // state with it is correct, not a naive array-append, since a
      // company already shown might now have additional matchedJobs too.
      // The cache write below follows the same logic: it stores this same
      // accumulated snapshot, not a delta to append to anything.
      const fetchedAt = new Date().toISOString();
      setCompanies(result.companies);
      setCenter(centerFromCompanies(result.companies, DEFAULT_CENTER));
      setPage(nextPage);
      setHasMore(result.hasMore);
      setLoadMoreStatus('idle');
      setLastFetchedAt(fetchedAt);
      writeCachedSearch({
        query,
        companies: result.companies,
        page: nextPage,
        hasMore: result.hasMore,
        fetchedAt,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return; // superseded by a newer search/load-more — nothing to update
      }
      // Deliberately does NOT clear `companies`/`center` — the currently
      // shown results stay visible; only the load-more control itself
      // reflects the failure.
      setLoadMoreStatus('error');
    }
  }

  return (
    <main>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <h1>Jobs by Map</h1>
        <button
          type="button"
          onClick={() => setIsFormCollapsed((collapsed) => !collapsed)}
          aria-expanded={!isFormCollapsed}
          aria-controls={formPanelId}
          aria-label={isFormCollapsed ? 'Show search form' : 'Hide search form'}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '2rem',
            height: '2rem',
            padding: 0,
            background: 'none',
            cursor: 'pointer',
          }}
        >
          {/* A chevron, not text — the direction itself communicates
              expanded (pointing down, toward the form below) vs. collapsed
              (pointing right, as if tucked away); aria-label above carries
              the same meaning for screen readers, since an icon alone
              wouldn't. */}
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            style={{
              transform: isFormCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
              transition: 'transform 0.15s ease',
            }}
          >
            <path
              d="M4 6l4 4 4-4"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      <div id={formPanelId} hidden={isFormCollapsed}>
        <SearchForm
          onSearch={handleSearch}
          isLoading={status === 'loading'}
          {...(cachedAtMount && { initialQuery: cachedAtMount.query })}
        />
      </div>

      {/* aria-live region: the loading/error state is announced to
          screen-reader users too, not just shown visually (docs/SPEC.md §8). */}
      <p role="status" aria-live="polite" style={{ minHeight: '1.5em' }}>
        {status === 'loading' && 'Searching…'}
        {status === 'error' && (errorMessage ?? 'Something went wrong — try again.')}
        {status === 'idle' &&
          loadMoreStatus === 'error' &&
          'Could not load more results — try again.'}
        {status === 'idle' &&
          loadMoreStatus !== 'error' &&
          hasSearched &&
          `${companies.length} ${companies.length === 1 ? 'company' : 'companies'} found.`}
      </p>

      {/* Same visibility condition as the result-count text above, so this
          caption never shows alongside an error or an empty "no companies
          found" state — it just tracks whatever's currently on screen,
          whether that's a fresh fetch or results restored from a prior
          visit (packages/web/src/storage/resultsCache.ts). */}
      {status === 'idle' &&
        loadMoreStatus !== 'error' &&
        hasSearched &&
        companies.length > 0 &&
        lastFetchedAt && (
          <p style={{ margin: '0.2rem 0 0', fontSize: '0.85em', color: 'var(--muted-text-color)' }}>
            Results from {new Date(lastFetchedAt).toLocaleString()}
          </p>
        )}

      <div
        style={{
          display: 'flex',
          gap: '1rem',
          marginTop: '1rem',
          height: '70vh',
          minHeight: '480px',
        }}
      >
        <section
          style={{ flex: '1 1 40%', overflowY: 'auto', height: '100%' }}
          aria-label="Results list"
        >
          <ResultsList
            companies={companies}
            highlightedCompany={highlightedCompany}
            onHighlight={setHighlightedCompany}
            hasMore={hasMore}
            isLoadingMore={loadMoreStatus === 'loading'}
            onLoadMore={handleLoadMore}
          />
        </section>
        <section style={{ flex: '1 1 60%', height: '100%' }} aria-label="Results map">
          <ResultsMap
            companies={companies}
            center={center}
            highlightedCompany={highlightedCompany}
          />
        </section>
      </div>
    </main>
  );
}

export default App;
