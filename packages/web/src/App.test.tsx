import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Company } from '@jobs-by-map/shared';
import App from './App.tsx';
import { readCachedSearch, writeCachedSearch } from './storage/resultsCache.ts';

// Stubbed so the map's `center` prop is directly assertable (DEFAULT_CENTER
// vs. a result-derived center) without depending on react-leaflet/jsdom
// internals — none of these tests need the real map rendering.
vi.mock('./components/ResultsMap.tsx', () => ({
  ResultsMap: ({ center }: { center: { latitude: number; longitude: number } }) => (
    <div data-testid="map-center">{`${center.latitude},${center.longitude}`}</div>
  ),
}));

const DEFAULT_CENTER = { latitude: 32.7157, longitude: -117.1611 };

const LEIDOS_COMPANY = {
  name: 'Leidos',
  careersPageUrl: 'https://example.com/apply/1',
  offices: [
    {
      locationLabel: 'San Diego, San Diego County',
      coordinates: { latitude: 32.773978, longitude: -117.136851 },
      distanceMiles: 3.2,
    },
  ],
  matchedJobs: [
    {
      title: 'Software Engineer',
      workArrangement: 'onsite',
      applyUrl: 'https://example.com/apply/1',
    },
  ],
  distanceMiles: 3.2,
};

const SAMPLE_RESULT = {
  query: { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
  companies: [LEIDOS_COMPANY],
  hasMore: false,
};

describe('App', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    // App reads/writes localStorage (session-to-session results cache) —
    // clear it so one test's cached search can't leak into the next.
    localStorage.clear();
  });

  async function search(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText(/location/i), 'San Diego, CA');
    await user.type(screen.getByLabelText(/job title filter/i), 'Software Developer');
    // Exact match — App now also renders a "Hide search form" toggle, whose
    // accessible name a loose /search/i would also match.
    await user.click(screen.getByRole('button', { name: /^search$/i }));
  }

  it('shows a loading state, then renders the real results from /api/search', async () => {
    let resolveFetch!: (value: unknown) => void;
    globalThis.fetch = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    ) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);

    await search(user);

    expect(screen.getByRole('button', { name: /searching/i })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(/searching/i);

    resolveFetch({ ok: true, json: async () => SAMPLE_RESULT });

    await waitFor(() => {
      expect(screen.getByText('Leidos')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /^search$/i })).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent(/1 company found/i);
  });

  it('shows an error message when the search fails, instead of failing silently', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Could not find a location matching "asdf"' }),
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);

    await search(user);

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/could not find a location/i);
    });
    expect(screen.getByRole('button', { name: /^search$/i })).toBeEnabled();
  });

  it('resets the map center on a failed search, instead of leaving it on a stale prior location', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => SAMPLE_RESULT,
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);

    // First, a successful search recenters the map on the result's office.
    await search(user);
    await waitFor(() => {
      expect(screen.getByTestId('map-center')).toHaveTextContent('32.773978,-117.136851');
    });

    // Then a failing search should reset it back to the default, not leave
    // it pointed at the now-stale prior location with no markers.
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      json: async () => ({ error: 'Could not find a location matching "asdf"' }),
    }) as unknown as typeof fetch;

    await search(user);
    await waitFor(() => {
      expect(screen.getByTestId('map-center')).toHaveTextContent(
        `${DEFAULT_CENTER.latitude},${DEFAULT_CENTER.longitude}`,
      );
    });
  });

  it('cancels a still-pending earlier search so its stale response cannot clobber a later one', async () => {
    const pendingResolvers: Array<(value: unknown) => void> = [];

    globalThis.fetch = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
      return new Promise((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
        pendingResolvers.push(resolve);
      });
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByLabelText(/location/i), 'San Diego, CA');
    await user.type(screen.getByLabelText(/job title filter/i), 'Software Developer');

    // Submit twice back-to-back via the form itself (e.g. pressing Enter
    // twice very quickly) rather than the button — the button disables
    // once React commits the loading state, but that doesn't cover every
    // way a form can resubmit (Enter-key submission included), so the
    // cancellation guard in handleSearch needs to hold regardless of how
    // the second submission happened.
    const form = screen.getByRole('form', { name: /job search/i });
    fireEvent.submit(form); // search #1 — left pending (stale)
    fireEvent.submit(form); // search #2 — submitted before #1 resolved; must abort it

    expect(pendingResolvers).toHaveLength(2);

    // Resolve the CURRENT request (#2) first, with the real result.
    pendingResolvers[1]!({ ok: true, json: async () => SAMPLE_RESULT });
    await waitFor(() => {
      expect(screen.getByText('Leidos')).toBeInTheDocument();
    });

    // Now "resolve" the STALE request (#1) — a no-op, since AbortController
    // already rejected it — simulating a slow network response for the
    // superseded search arriving after the newer one already landed.
    pendingResolvers[0]!({
      ok: true,
      json: async () => ({
        query: SAMPLE_RESULT.query,
        companies: [{ ...SAMPLE_RESULT.companies[0], name: 'StaleCo' }],
      }),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByText('Leidos')).toBeInTheDocument();
    expect(screen.queryByText('StaleCo')).not.toBeInTheDocument();
  });

  it('shows "Load more" when hasMore is true, and requests page 2 when clicked', async () => {
    const fetchCalls: string[] = [];
    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      fetchCalls.push(input.toString());
      return Promise.resolve({
        ok: true,
        json: async () => ({ ...SAMPLE_RESULT, hasMore: true }),
      });
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);
    await search(user);
    await waitFor(() => {
      expect(screen.getByText('Leidos')).toBeInTheDocument();
    });

    const loadMoreButton = screen.getByRole('button', { name: /^load more$/i });

    globalThis.fetch = vi.fn((input: string | URL | Request) => {
      fetchCalls.push(input.toString());
      return Promise.resolve({
        ok: true,
        json: async () => ({
          ...SAMPLE_RESULT,
          companies: [LEIDOS_COMPANY, { ...LEIDOS_COMPANY, name: 'PageTwoCo' }],
          hasMore: false,
        }),
      });
    }) as unknown as typeof fetch;

    await user.click(loadMoreButton);

    await waitFor(() => {
      expect(screen.getByText('PageTwoCo')).toBeInTheDocument();
    });
    // The original company is still shown — load-more extends the list,
    // it doesn't replace it with only the new page's content.
    expect(screen.getByText('Leidos')).toBeInTheDocument();
    expect(fetchCalls[fetchCalls.length - 1]).toContain('page=2');
    // hasMore is now false, so the control disappears.
    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });

  it('keeps the currently-shown results visible if "load more" itself fails', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...SAMPLE_RESULT, hasMore: true }),
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);
    await search(user);
    await waitFor(() => {
      expect(screen.getByText('Leidos')).toBeInTheDocument();
    });

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Search failed — try again' }),
    }) as unknown as typeof fetch;

    await user.click(screen.getByRole('button', { name: /^load more$/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/could not load more/i);
    });
    // The existing result set is untouched by the load-more failure — a
    // load-more request must not wipe currently-shown results the way a
    // fresh search's error path does.
    expect(screen.getByText('Leidos')).toBeInTheDocument();
  });

  it('does not show "Load more" when hasMore is false', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => SAMPLE_RESULT,
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);
    await search(user);
    await waitFor(() => {
      expect(screen.getByText('Leidos')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });

  it('restores a previously-cached search on mount, with no network request', async () => {
    writeCachedSearch({
      query: SAMPLE_RESULT.query,
      companies: SAMPLE_RESULT.companies as Company[],
      page: 1,
      hasMore: false,
      fetchedAt: '2026-01-01T12:00:00.000Z',
    });
    globalThis.fetch = vi.fn() as unknown as typeof fetch;

    render(<App />);

    expect(screen.getByText('Leidos')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/1 company found/i);
    expect(screen.getByText(/results from/i)).toHaveTextContent(
      new Date('2026-01-01T12:00:00.000Z').toLocaleString(),
    );
    expect(screen.getByLabelText(/location/i)).toHaveValue(SAMPLE_RESULT.query.location);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('writes a successful search to the cache', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => SAMPLE_RESULT,
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);
    await search(user);
    await waitFor(() => {
      expect(screen.getByText('Leidos')).toBeInTheDocument();
    });

    const cached = readCachedSearch();
    expect(cached?.query).toEqual(expect.objectContaining(SAMPLE_RESULT.query));
    expect(cached?.companies).toEqual(SAMPLE_RESULT.companies);
    expect(cached?.page).toBe(1);
  });

  it('leaves a previously-cached search untouched when a fresh search fails', async () => {
    writeCachedSearch({
      query: SAMPLE_RESULT.query,
      companies: SAMPLE_RESULT.companies as Company[],
      page: 1,
      hasMore: false,
      fetchedAt: '2026-01-01T12:00:00.000Z',
    });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Could not find a location matching "asdf"' }),
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);
    await search(user);
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/could not find a location/i);
    });

    expect(readCachedSearch()?.fetchedAt).toBe('2026-01-01T12:00:00.000Z');
  });

  it('updates the cached entry when "load more" succeeds', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ...SAMPLE_RESULT, hasMore: true }),
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);
    await search(user);
    await waitFor(() => {
      expect(screen.getByText('Leidos')).toBeInTheDocument();
    });

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ...SAMPLE_RESULT,
        companies: [LEIDOS_COMPANY, { ...LEIDOS_COMPANY, name: 'PageTwoCo' }],
        hasMore: false,
      }),
    }) as unknown as typeof fetch;

    await user.click(screen.getByRole('button', { name: /^load more$/i }));
    await waitFor(() => {
      expect(screen.getByText('PageTwoCo')).toBeInTheDocument();
    });

    const cached = readCachedSearch();
    expect(cached?.page).toBe(2);
    expect(cached?.hasMore).toBe(false);
    expect(cached?.companies.map((c) => c.name)).toEqual(['Leidos', 'PageTwoCo']);
  });

  it('hides the form fields behind a toggle, and shows them again without losing what was typed', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByLabelText(/job title filter/i), 'Draft, not yet submitted');

    const toggle = screen.getByRole('button', { name: /hide form/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle);
    expect(screen.getByLabelText(/job title filter/i)).not.toBeVisible();
    expect(screen.getByRole('button', { name: /show form/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    // Toggling back shows the fields again with the draft input intact — the
    // form stays mounted (hidden via display:none, not unmounted) specifically
    // so this isn't lost.
    await user.click(screen.getByRole('button', { name: /show form/i }));
    expect(screen.getByLabelText(/job title filter/i)).toBeVisible();
    expect(screen.getByLabelText(/job title filter/i)).toHaveValue('Draft, not yet submitted');
  });

  it('keeps the Search button visible and submittable while the fields are collapsed', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => SAMPLE_RESULT,
    }) as unknown as typeof fetch;

    const user = userEvent.setup();
    render(<App />);
    await search(user);
    await waitFor(() => {
      expect(screen.getByText('Leidos')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /hide form/i }));
    expect(screen.getByLabelText(/location/i)).not.toBeVisible();

    const searchButton = screen.getByRole('button', { name: /^search$/i });
    expect(searchButton).toBeVisible();

    await user.click(searchButton);
    // Resubmits with whatever the (hidden, but still-mounted) fields already
    // held — the same query search() filled in above.
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/1 company found/i);
    });
  });
});
