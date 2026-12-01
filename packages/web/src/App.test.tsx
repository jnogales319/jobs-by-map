import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App.tsx';

// Stubbed so the map's `center` prop is directly assertable (DEFAULT_CENTER
// vs. a result-derived center) without depending on react-leaflet/jsdom
// internals — none of these tests need the real map rendering.
vi.mock('./components/ResultsMap.tsx', () => ({
  ResultsMap: ({ center }: { center: { latitude: number; longitude: number } }) => (
    <div data-testid="map-center">{`${center.latitude},${center.longitude}`}</div>
  ),
}));

const DEFAULT_CENTER = { latitude: 32.7157, longitude: -117.1611 };

const SAMPLE_RESULT = {
  query: { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
  companies: [
    {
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
    },
  ],
};

describe('App', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function search(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText(/location/i), 'San Diego, CA');
    await user.type(screen.getByLabelText(/job title filter/i), 'Software Developer');
    await user.click(screen.getByRole('button', { name: /search/i }));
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
});
