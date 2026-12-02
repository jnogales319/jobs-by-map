import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearGeocodeCacheForTests } from '../geocoding/nominatim.js';
import { clearAdzunaCacheForTests, runSearch } from './searchPipeline.js';

const FAKE_CREDENTIALS = { appId: 'test-id', appKey: 'test-key' };

/** A single Adzuna job at a fixed San Diego-area coordinate, near the origin below. */
function adzunaJob(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Software Engineer',
    redirect_url: 'https://example.com/apply/1',
    company: { display_name: 'Leidos' },
    location: { display_name: 'San Diego, San Diego County' },
    latitude: 32.726967,
    longitude: -117.164709,
    ...overrides,
  };
}

/**
 * Stubs global.fetch to answer both the Nominatim geocode call (always
 * resolving to San Diego, CA) and the Adzuna search call, recording every
 * Adzuna request URL so tests can assert on params actually sent. No live
 * network — docs/SPEC.md §8.
 *
 * `page1Results` answers page 1 (and every page, unless overridden via
 * `options.pages`). `options.totalCount` overrides the reported `count`
 * (defaults to `page1Results.length`) — needed to simulate "more pages
 * exist" for load-more tests. `options.pages` maps an explicit page number
 * to its own result set, for tests where different pages must return
 * different jobs.
 */
function stubNetwork(
  page1Results: ReturnType<typeof adzunaJob>[],
  adzunaDelayMs = 0,
  nominatimDelayMs = 0,
  options: { totalCount?: number; pages?: Record<number, ReturnType<typeof adzunaJob>[]> } = {},
) {
  const adzunaCalls: URL[] = [];

  global.fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(input.toString());

    if (url.hostname.includes('nominatim.openstreetmap.org')) {
      if (nominatimDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, nominatimDelayMs));
      }
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => [{ lat: '32.7157', lon: '-117.1611' }],
      } as Response;
    }

    if (url.hostname.includes('api.adzuna.com')) {
      adzunaCalls.push(url);
      if (adzunaDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, adzunaDelayMs));
      }
      const pageMatch = /\/search\/(\d+)/.exec(url.pathname);
      const page = pageMatch ? Number(pageMatch[1]) : 1;
      const results = options.pages?.[page] ?? (page === 1 ? page1Results : []);
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ count: options.totalCount ?? page1Results.length, results }),
      } as Response;
    }

    throw new Error(`Unexpected fetch call in test: ${url.toString()}`);
  }) as typeof fetch;

  return { adzunaCalls };
}

describe('runSearch — provider-response caching (docs/SPEC.md §7)', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    clearGeocodeCacheForTests();
    clearAdzunaCacheForTests();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('fetches at the ceiling radius with a single-page resultsPerPage, a coarse what_or, and no `what` filter', async () => {
    const { adzunaCalls } = stubNetwork([adzunaJob()]);

    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(adzunaCalls).toHaveLength(1);
    expect(adzunaCalls[0]!.searchParams.get('distance')).toBe('50');
    expect(adzunaCalls[0]!.searchParams.get('results_per_page')).toBe('50');
    // Adzuna's own fuzzy text match must not precisely pre-filter which jobs
    // we ever see — that's titleMatcher.ts's job, applied downstream
    // (docs/SPEC.md §7). what_or is still used as a coarse, OR-matched,
    // recall-preserving pre-filter (confirmed to do genuine OR matching).
    expect(adzunaCalls[0]!.searchParams.has('what')).toBe(false);
    expect(adzunaCalls[0]!.searchParams.get('what_or')).toBe(
      'software developer engineer swe programmer',
    );
  });

  it('caches by location + what_or keyword set — same-cluster titleFilters and any rangeMiles reuse one fetch', async () => {
    const { adzunaCalls } = stubNetwork([adzunaJob()]);

    // All three map to the same curated cluster (software-developer), so
    // they share one what_or keyword set and one cache entry, despite
    // different titleFilter text and rangeMiles.
    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );
    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Engineer' },
      FAKE_CREDENTIALS,
    );
    await runSearch(
      { location: 'san diego, ca', rangeMiles: 40, titleFilter: 'SWE' },
      FAKE_CREDENTIALS,
    );

    expect(adzunaCalls).toHaveLength(1);
  });

  it('a titleFilter outside the cluster gets its own cache entry, since the fetch itself differs', async () => {
    const { adzunaCalls } = stubNetwork([adzunaJob()]);

    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );
    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Product Manager' },
      FAKE_CREDENTIALS,
    );

    expect(adzunaCalls).toHaveLength(2);
    expect(adzunaCalls[0]!.searchParams.get('what_or')).toBe(
      'software developer engineer swe programmer',
    );
    expect(adzunaCalls[1]!.searchParams.get('what_or')).toBe('product manager');
  });

  it('re-filters the cached ceiling-radius set locally for a smaller requested range', async () => {
    // San Diego origin (32.7157, -117.1611) vs. this job's coordinate is
    // ~0.8mi — well within a 1mi request, so it should still show up even
    // though the underlying fetch happened at the 50mi ceiling.
    stubNetwork([adzunaJob()]);

    const result = await runSearch(
      { location: 'San Diego, CA', rangeMiles: 1, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(result.companies).toHaveLength(1);
    expect(result.companies[0]!.name).toBe('Leidos');
  });

  it('excludes jobs outside the requested range even though the cached set covers the ceiling', async () => {
    // Same job, but request a range smaller than its ~0.8mi distance.
    stubNetwork([adzunaJob()]);

    const result = await runSearch(
      { location: 'San Diego, CA', rangeMiles: 0.1, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(result.companies).toHaveLength(0);
  });

  it('applies the title matcher downstream, not via Adzuna — a non-matching title is excluded locally', async () => {
    stubNetwork([adzunaJob({ title: 'Registered Nurse' })]);

    const result = await runSearch(
      { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(result.companies).toHaveLength(0);
  });

  it('refetches with a widened ceiling when a requested range exceeds the cached one', async () => {
    const { adzunaCalls } = stubNetwork([adzunaJob()]);

    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );
    expect(adzunaCalls).toHaveLength(1);
    expect(adzunaCalls[0]!.searchParams.get('distance')).toBe('50');

    // 80mi exceeds the cached 50mi ceiling — must refetch, new ceiling = 80.
    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 80, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );
    expect(adzunaCalls).toHaveLength(2);
    expect(adzunaCalls[1]!.searchParams.get('distance')).toBe('80');

    // A third request back within the now-80mi ceiling reuses the cache again.
    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );
    expect(adzunaCalls).toHaveLength(2);
  });

  it('expires the provider-response cache after its TTL', async () => {
    const { adzunaCalls } = stubNetwork([adzunaJob()]);
    vi.useFakeTimers();

    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );
    expect(adzunaCalls).toHaveLength(1);

    vi.advanceTimersByTime(44 * 60 * 1000); // still within the 45-minute TTL
    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );
    expect(adzunaCalls).toHaveLength(1);

    vi.advanceTimersByTime(2 * 60 * 1000); // now past the 45-minute TTL
    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );
    expect(adzunaCalls).toHaveLength(2);
  });

  it('dedupes two concurrent identical-key requests to a single in-flight Adzuna call', async () => {
    const { adzunaCalls } = stubNetwork([adzunaJob()], 20);

    // Fire both before either resolves — simulates a double-click or two tabs.
    const [first, second] = await Promise.all([
      runSearch(
        { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
        FAKE_CREDENTIALS,
      ),
      runSearch(
        { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
        FAKE_CREDENTIALS,
      ),
    ]);

    expect(adzunaCalls).toHaveLength(1);
    expect(first.companies).toHaveLength(1);
    expect(second.companies).toHaveLength(1);
  });

  it('still fetches again if a second concurrent request needs a wider ceiling than the in-flight one', async () => {
    const { adzunaCalls } = stubNetwork([adzunaJob()], 20);

    const [, second] = await Promise.all([
      runSearch(
        { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
        FAKE_CREDENTIALS,
      ),
      runSearch(
        { location: 'San Diego, CA', rangeMiles: 80, titleFilter: 'Software Developer' },
        FAKE_CREDENTIALS,
      ),
    ]);

    expect(adzunaCalls).toHaveLength(2);
    expect(second.companies).toHaveLength(1);
  });

  it('runs geocoding and the provider fetch concurrently, not sequentially', async () => {
    stubNetwork([adzunaJob()], 50, 50);

    const start = Date.now();
    await runSearch(
      { location: 'San Diego, CA', rangeMiles: 10, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );
    const elapsedMs = Date.now() - start;

    // Sequential would be ~100ms+; concurrent should be close to the slower
    // of the two (~50ms). Generous margin for test-runner jitter.
    expect(elapsedMs).toBeLessThan(90);
  });
});

describe('runSearch — excludeDefense (docs/SPEC.md §7)', () => {
  beforeEach(() => {
    clearGeocodeCacheForTests();
    clearAdzunaCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('excludes a company on the denylist entirely when excludeDefense is set', async () => {
    stubNetwork([adzunaJob({ company: { display_name: 'Leidos' } })]);

    const result = await runSearch(
      {
        location: 'San Diego, CA',
        rangeMiles: 25,
        titleFilter: 'Software Developer',
        excludeDefense: true,
      },
      FAKE_CREDENTIALS,
    );

    expect(result.companies).toHaveLength(0);
  });

  it('includes the same company when excludeDefense is unset (default off)', async () => {
    stubNetwork([adzunaJob({ company: { display_name: 'Leidos' } })]);

    const result = await runSearch(
      { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(result.companies).toHaveLength(1);
  });

  it('excludes a non-denylisted company whose posting text trips the keyword heuristic', async () => {
    stubNetwork([
      adzunaJob({
        company: { display_name: 'Some Startup' },
        description: 'Must hold an active DoD security clearance.',
      }),
    ]);

    const result = await runSearch(
      {
        location: 'San Diego, CA',
        rangeMiles: 25,
        titleFilter: 'Software Developer',
        excludeDefense: true,
      },
      FAKE_CREDENTIALS,
    );

    expect(result.companies).toHaveLength(0);
  });

  it('keeps a non-defense company with its own qualifying office even when a denylisted one is excluded', async () => {
    stubNetwork([
      adzunaJob({
        company: { display_name: 'Leidos' },
        redirect_url: 'https://example.com/apply/leidos',
      }),
      adzunaJob({
        company: { display_name: 'Some Startup' },
        redirect_url: 'https://example.com/apply/startup',
      }),
    ]);

    const result = await runSearch(
      {
        location: 'San Diego, CA',
        rangeMiles: 25,
        titleFilter: 'Software Developer',
        excludeDefense: true,
      },
      FAKE_CREDENTIALS,
    );

    expect(result.companies).toHaveLength(1);
    expect(result.companies[0]!.name).toBe('Some Startup');
  });
});

describe('runSearch — pagination / "load more" (docs/SPEC.md §7)', () => {
  beforeEach(() => {
    clearGeocodeCacheForTests();
    clearAdzunaCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reports hasMore: true when Adzuna's totalCount exceeds what has been fetched", async () => {
    stubNetwork([adzunaJob()], 0, 0, { totalCount: 120 });

    const result = await runSearch(
      { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(result.hasMore).toBe(true);
  });

  it('reports hasMore: false when totalCount is already fully covered by page 1', async () => {
    stubNetwork([adzunaJob()], 0, 0, { totalCount: 1 });

    const result = await runSearch(
      { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(result.hasMore).toBe(false);
  });

  it('page 2 fetches specifically Adzuna page 2 (not page 1 again) with the same where/distance/what_or', async () => {
    const { adzunaCalls } = stubNetwork(
      [adzunaJob({ company: { display_name: 'Leidos' } })],
      0,
      0,
      {
        totalCount: 120,
        pages: {
          2: [
            adzunaJob({
              company: { display_name: 'PageTwoCo' },
              redirect_url: 'https://example.com/apply/2',
            }),
          ],
        },
      },
    );

    const query = { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' };
    await runSearch(query, FAKE_CREDENTIALS, 1);
    await runSearch(query, FAKE_CREDENTIALS, 2);

    expect(adzunaCalls).toHaveLength(2);
    expect(adzunaCalls[0]!.pathname).toContain('/search/1');
    expect(adzunaCalls[1]!.pathname).toContain('/search/2');
    // Same where/distance/what_or on both requests.
    for (const call of adzunaCalls) {
      expect(call.searchParams.get('where')).toBe('San Diego, CA');
      expect(call.searchParams.get('distance')).toBe('50');
      expect(call.searchParams.get('what_or')).toBe('software developer engineer swe programmer');
    }
  });

  it("page 2 appends to page 1's jobs — companies from both pages are present", async () => {
    const { adzunaCalls } = stubNetwork(
      [adzunaJob({ company: { display_name: 'Leidos' } })],
      0,
      0,
      {
        totalCount: 120,
        pages: {
          2: [
            adzunaJob({
              company: { display_name: 'PageTwoCo' },
              redirect_url: 'https://example.com/apply/2',
            }),
          ],
        },
      },
    );

    const query = { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' };
    await runSearch(query, FAKE_CREDENTIALS, 1);
    const result = await runSearch(query, FAKE_CREDENTIALS, 2);

    expect(adzunaCalls).toHaveLength(2);
    expect(result.companies.map((c) => c.name).sort()).toEqual(['Leidos', 'PageTwoCo']);
  });

  it('requesting a page already covered by an accumulated multi-page cache does not refetch', async () => {
    const { adzunaCalls } = stubNetwork(
      [adzunaJob({ company: { display_name: 'Leidos' } })],
      0,
      0,
      {
        totalCount: 120,
        pages: {
          2: [
            adzunaJob({
              company: { display_name: 'PageTwoCo' },
              redirect_url: 'https://example.com/apply/2',
            }),
          ],
        },
      },
    );

    const query = { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' };
    await runSearch(query, FAKE_CREDENTIALS, 1);
    await runSearch(query, FAKE_CREDENTIALS, 2);
    expect(adzunaCalls).toHaveLength(2);

    // Re-requesting page 1 (or page 2) after page 2 is already cached reuses
    // the accumulated entry — no new Adzuna call, and both companies still
    // show up since the full accumulated job set is always re-grouped.
    const result = await runSearch(query, FAKE_CREDENTIALS, 1);
    expect(adzunaCalls).toHaveLength(2);
    expect(result.companies.map((c) => c.name).sort()).toEqual(['Leidos', 'PageTwoCo']);
  });

  it('does not fetch another page when no more exist, per totalCount', async () => {
    const { adzunaCalls } = stubNetwork([adzunaJob()], 0, 0, { totalCount: 1 });

    const query = { location: 'San Diego, CA', rangeMiles: 25, titleFilter: 'Software Developer' };
    const first = await runSearch(query, FAKE_CREDENTIALS, 1);
    expect(first.hasMore).toBe(false);

    // Asking for "page 2" when there's nothing more should be a no-op, not
    // a wasted Adzuna call — the design explicitly calls for checking
    // hasMorePages before fetching.
    const second = await runSearch(query, FAKE_CREDENTIALS, 2);
    expect(adzunaCalls).toHaveLength(1);
    expect(second.hasMore).toBe(false);
  });

  it('a widened ceiling discards previously accumulated pages and starts fresh at page 1', async () => {
    const { adzunaCalls } = stubNetwork(
      [adzunaJob({ company: { display_name: 'Leidos' } })],
      0,
      0,
      {
        totalCount: 120,
        pages: {
          2: [
            adzunaJob({
              company: { display_name: 'PageTwoCo' },
              redirect_url: 'https://example.com/apply/2',
            }),
          ],
        },
      },
    );

    const narrowQuery = {
      location: 'San Diego, CA',
      rangeMiles: 25,
      titleFilter: 'Software Developer',
    };
    await runSearch(narrowQuery, FAKE_CREDENTIALS, 1);
    await runSearch(narrowQuery, FAKE_CREDENTIALS, 2); // accumulate page 2 too
    expect(adzunaCalls).toHaveLength(2);

    // A wider range exceeds the cached 50mi ceiling — must refetch fresh at
    // page 1, not append to the old (now-stale) accumulated pages.
    const widerQuery = {
      location: 'San Diego, CA',
      rangeMiles: 80,
      titleFilter: 'Software Developer',
    };
    const result = await runSearch(widerQuery, FAKE_CREDENTIALS, 1);

    expect(adzunaCalls).toHaveLength(3);
    expect(adzunaCalls[2]!.pathname).toContain('/search/1');
    expect(adzunaCalls[2]!.searchParams.get('distance')).toBe('80');
    // PageTwoCo came from the discarded generation — gone now.
    expect(result.companies.map((c) => c.name)).toEqual(['Leidos']);
  });
});

describe('runSearch — Adzuna where-resolution fallback (docs/SPEC.md §7)', () => {
  beforeEach(() => {
    clearGeocodeCacheForTests();
    clearAdzunaCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * Unlike stubNetwork above (which answers Adzuna purely by page number),
   * this responds by the `where` param actually sent — needed to simulate
   * Adzuna resolving the raw query text to nothing while a broader
   * Nominatim-derived fallback (e.g. a ZIP) resolves to real jobs.
   */
  function stubWhereDependentNetwork(options: {
    nominatimAddress?: Record<string, string>;
    adzunaResultsByWhere: Record<string, ReturnType<typeof adzunaJob>[]>;
  }) {
    const adzunaCalls: URL[] = [];

    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input.toString());

      if (url.hostname.includes('nominatim.openstreetmap.org')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => [
            {
              lat: '32.9001382',
              lon: '-117.1894572',
              ...(options.nominatimAddress && { address: options.nominatimAddress }),
            },
          ],
        } as Response;
      }

      if (url.hostname.includes('api.adzuna.com')) {
        adzunaCalls.push(url);
        const where = url.searchParams.get('where') ?? '';
        const results = options.adzunaResultsByWhere[where] ?? [];
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({ count: results.length, results }),
        } as Response;
      }

      throw new Error(`Unexpected fetch call in test: ${url.toString()}`);
    }) as typeof fetch;

    return { adzunaCalls };
  }

  it("retries with Nominatim's derived postcode when the raw query text returns zero Adzuna results", async () => {
    const { adzunaCalls } = stubWhereDependentNetwork({
      nominatimAddress: {
        suburb: 'Sorrento Mesa',
        city: 'San Diego',
        state: 'California',
        postcode: '92121',
      },
      adzunaResultsByWhere: { '92121': [adzunaJob()] },
    });

    const result = await runSearch(
      { location: 'Sorrento Mesa, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(adzunaCalls).toHaveLength(2);
    expect(adzunaCalls[0]!.searchParams.get('where')).toBe('Sorrento Mesa, CA');
    expect(adzunaCalls[1]!.searchParams.get('where')).toBe('92121');
    expect(result.companies).toHaveLength(1);
    expect(result.companies[0]!.name).toBe('Leidos');
    expect(result.hasMore).toBe(false);
  });

  it('does not retry when Nominatim offers no fallback — a genuinely empty area still reports zero results', async () => {
    const { adzunaCalls } = stubWhereDependentNetwork({ adzunaResultsByWhere: {} });

    const result = await runSearch(
      { location: 'Nowhere, CA', rangeMiles: 25, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(adzunaCalls).toHaveLength(1);
    expect(result.companies).toHaveLength(0);
  });

  it('does not retry when the derived fallback is the same text already tried', async () => {
    // The user typed the ZIP directly — Nominatim's own postcode-derived
    // fallback would just be that same ZIP again, so retrying would be a
    // wasted, identical Adzuna call.
    const { adzunaCalls } = stubWhereDependentNetwork({
      nominatimAddress: { postcode: '92121' },
      adzunaResultsByWhere: {},
    });

    await runSearch(
      { location: '92121', rangeMiles: 25, titleFilter: 'Software Developer' },
      FAKE_CREDENTIALS,
    );

    expect(adzunaCalls).toHaveLength(1);
  });

  it('caches the fallback-fetched result, so a repeated identical search does not retry again', async () => {
    const { adzunaCalls } = stubWhereDependentNetwork({
      nominatimAddress: { postcode: '92121' },
      adzunaResultsByWhere: { '92121': [adzunaJob()] },
    });

    const query = {
      location: 'Sorrento Mesa, CA',
      rangeMiles: 25,
      titleFilter: 'Software Developer',
    };
    await runSearch(query, FAKE_CREDENTIALS);
    expect(adzunaCalls).toHaveLength(2);

    await runSearch(query, FAKE_CREDENTIALS);
    expect(adzunaCalls).toHaveLength(2); // reuses the now-nonzero cached entry — no retry needed
  });

  it('does not retry forever when the fallback location is itself a genuine dead end', async () => {
    // The fallback also comes back empty — a real "nothing here," not a
    // resolution failure. A second identical search within the TTL should
    // not pay for another fallback attempt once one has already been made.
    const { adzunaCalls } = stubWhereDependentNetwork({
      nominatimAddress: { postcode: '92121' },
      adzunaResultsByWhere: {},
    });

    const query = {
      location: 'Sorrento Mesa, CA',
      rangeMiles: 25,
      titleFilter: 'Software Developer',
    };
    const first = await runSearch(query, FAKE_CREDENTIALS);
    expect(adzunaCalls).toHaveLength(2); // primary + one fallback attempt
    expect(first.companies).toHaveLength(0);

    const second = await runSearch(query, FAKE_CREDENTIALS);
    expect(adzunaCalls).toHaveLength(2); // no further retries
    expect(second.companies).toHaveLength(0);
  });

  it('"load more" reuses the fallback where that actually worked, not the raw query text that failed', async () => {
    const adzunaCalls: URL[] = [];

    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input.toString());

      if (url.hostname.includes('nominatim.openstreetmap.org')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => [
            { lat: '32.9001382', lon: '-117.1894572', address: { postcode: '92121' } },
          ],
        } as Response;
      }

      if (url.hostname.includes('api.adzuna.com')) {
        adzunaCalls.push(url);
        const where = url.searchParams.get('where') ?? '';
        const pageMatch = /\/search\/(\d+)/.exec(url.pathname);
        const page = pageMatch ? Number(pageMatch[1]) : 1;

        if (where === '92121') {
          const results =
            page === 1
              ? [adzunaJob({ company: { display_name: 'Leidos' } })]
              : [
                  adzunaJob({
                    company: { display_name: 'PageTwoCo' },
                    redirect_url: 'https://example.com/apply/2',
                  }),
                ];
          return {
            ok: true,
            status: 200,
            statusText: 'OK',
            json: async () => ({ count: 120, results }),
          } as Response;
        }

        // The raw query text never resolves to anything, on any page — if
        // "load more" regressed to re-sending it for page 2, this is what
        // it would hit instead of the working fallback.
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({ count: 0, results: [] }),
        } as Response;
      }

      throw new Error(`Unexpected fetch call in test: ${url.toString()}`);
    }) as typeof fetch;

    const query = {
      location: 'Sorrento Mesa, CA',
      rangeMiles: 25,
      titleFilter: 'Software Developer',
    };
    const first = await runSearch(query, FAKE_CREDENTIALS, 1);
    expect(first.companies.map((c) => c.name)).toEqual(['Leidos']);
    expect(first.hasMore).toBe(true);

    const second = await runSearch(query, FAKE_CREDENTIALS, 2);

    expect(second.companies.map((c) => c.name).sort()).toEqual(['Leidos', 'PageTwoCo']);
    const page2Calls = adzunaCalls.filter((u) => /\/search\/2$/.test(u.pathname));
    expect(page2Calls).toHaveLength(1);
    expect(page2Calls[0]!.searchParams.get('where')).toBe('92121');
  });

  it('dedupes two concurrent fallback retries for the same zero-result query to one Adzuna call', async () => {
    const adzunaCalls: URL[] = [];

    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input.toString());

      if (url.hostname.includes('nominatim.openstreetmap.org')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => [
            { lat: '32.9001382', lon: '-117.1894572', address: { postcode: '92121' } },
          ],
        } as Response;
      }

      if (url.hostname.includes('api.adzuna.com')) {
        adzunaCalls.push(url);
        const where = url.searchParams.get('where') ?? '';
        // A real (short) delay on every Adzuna response — gives both
        // concurrent runSearch calls time to reach their fallback-retry
        // decision before either's fetch resolves, so this test actually
        // exercises the race instead of passing by sheer luck.
        await new Promise((resolve) => setTimeout(resolve, 20));

        const results = where === '92121' ? [adzunaJob()] : [];
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({ count: results.length, results }),
        } as Response;
      }

      throw new Error(`Unexpected fetch call in test: ${url.toString()}`);
    }) as typeof fetch;

    const query = {
      location: 'Sorrento Mesa, CA',
      rangeMiles: 25,
      titleFilter: 'Software Developer',
    };

    const [first, second] = await Promise.all([
      runSearch(query, FAKE_CREDENTIALS),
      runSearch(query, FAKE_CREDENTIALS),
    ]);

    const fallbackCalls = adzunaCalls.filter((u) => u.searchParams.get('where') === '92121');
    expect(fallbackCalls).toHaveLength(1);
    expect(first.companies).toHaveLength(1);
    expect(second.companies).toHaveLength(1);
  });
});
