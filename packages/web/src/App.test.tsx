import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.tsx';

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

  beforeEach(() => {
    // jsdom has no ResizeObserver, which Leaflet's MapContainer needs.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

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
});
