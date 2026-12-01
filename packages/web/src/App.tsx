import { useRef, useState } from 'react';
import type { Company, Coordinates, SearchQuery } from '@jobs-by-map/shared';
import { SearchForm } from './components/SearchForm.tsx';
import { ResultsList } from './components/ResultsList.tsx';
import { ResultsMap } from './components/ResultsMap.tsx';
import { fetchSearchResults } from './api/searchClient.ts';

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
  const [highlightedCompany, setHighlightedCompany] = useState<string | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [center, setCenter] = useState<Coordinates>(DEFAULT_CENTER);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  // "Load more" (docs/SPEC.md §7) state, deliberately separate from the
  // main search's status/errorMessage above — a load-more request is
  // additive, not a replacement search, so it must never wipe the
  // currently-shown results the way a fresh search's error path does.
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadMoreStatus, setLoadMoreStatus] = useState<LoadMoreStatus>('idle');
  // Tracks the in-flight request so a new search (or load-more) can cancel
  // a still-pending older one — otherwise, whichever response resolves
  // *last* wins regardless of submission order (a stale-response race).
  // Shared between handleSearch and handleLoadMore: only one network
  // operation should ever be "the current one" at a time, whichever kind.
  const pendingRequestRef = useRef<AbortController | null>(null);
  // handleLoadMore needs to resubmit the same query the last search used —
  // the user doesn't re-fill the form to see more of the same search.
  const currentQueryRef = useRef<SearchQuery | null>(null);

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
      setCompanies(result.companies);
      setCenter(centerFromCompanies(result.companies, DEFAULT_CENTER));
      setStatus('idle');
      setPage(1);
      setHasMore(result.hasMore);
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
      setCompanies(result.companies);
      setCenter(centerFromCompanies(result.companies, DEFAULT_CENTER));
      setPage(nextPage);
      setHasMore(result.hasMore);
      setLoadMoreStatus('idle');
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
      <h1>Jobs by Map</h1>
      <SearchForm onSearch={handleSearch} isLoading={status === 'loading'} />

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
