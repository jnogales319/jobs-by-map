import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSearchResults } from './searchClient.ts';

describe('fetchSearchResults', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('builds the query string and returns the parsed SearchResult', async () => {
    const fakeResult = {
      query: { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      companies: [],
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => fakeResult,
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await fetchSearchResults({
      location: 'San Diego, CA',
      rangeMiles: 25,
      titleFilter: 'Software Developer',
    });

    expect(result).toEqual(fakeResult);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain('/api/search?');
    expect(url).toContain('location=San+Diego%2C+CA');
    expect(url).toContain('titleFilter=Software+Developer');
    expect(url).toContain('rangeMiles=25');
    // Default off — omitted entirely when not requested, not sent as "false".
    expect(url).not.toContain('excludeDefense');
    // page=1 is the implicit default — omitted, not sent explicitly.
    expect(url).not.toContain('page=');
  });

  it('includes page only when requesting page 2 or beyond — for "load more"', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ query: {}, companies: [], hasMore: false }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await fetchSearchResults(
      { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      undefined,
      2,
    );

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain('page=2');
  });

  it('includes excludeDefense=true only when the query asks for it', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ query: {}, companies: [] }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await fetchSearchResults({
      location: 'San Diego, CA',
      rangeMiles: 25,
      titleFilter: 'Software Developer',
      excludeDefense: true,
    });

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain('excludeDefense=true');
  });

  it('forwards an AbortSignal to fetch, so an in-flight request can be cancelled', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ query: {}, companies: [] }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const controller = new AbortController();

    await fetchSearchResults(
      { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      controller.signal,
    );

    const [, init] = fetchMock.mock.calls[0] as [string, { signal?: AbortSignal }];
    expect(init.signal).toBe(controller.signal);
  });

  it('throws the server-provided error message on a failed response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Could not find a location matching "asdf"' }),
    }) as unknown as typeof fetch;

    await expect(
      fetchSearchResults({ location: 'asdf', rangeMiles: 25, titleFilter: 'Software Developer' }),
    ).rejects.toThrow('Could not find a location matching "asdf"');
  });

  it('falls back to a generic message when the error body is unparseable', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      json: async () => {
        throw new Error('not json');
      },
    }) as unknown as typeof fetch;

    await expect(
      fetchSearchResults({ location: 'x', rangeMiles: 25, titleFilter: 'y' }),
    ).rejects.toThrow('Something went wrong');
  });
});
