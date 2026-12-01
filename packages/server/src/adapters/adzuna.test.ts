import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AdzunaError,
  buildAdzunaSearchUrl,
  normalizeAdzunaResponse,
  searchAdzuna,
} from './adzuna.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadFixture() {
  const raw = readFileSync(join(__dirname, '__fixtures__/adzuna-search-response.json'), 'utf-8');
  return JSON.parse(raw);
}

describe('buildAdzunaSearchUrl', () => {
  it('includes credentials and required params', () => {
    const url = buildAdzunaSearchUrl(
      { where: 'San Diego', what: 'software engineer' },
      { appId: 'id123', appKey: 'key456' },
    );

    expect(url).toContain('app_id=id123');
    expect(url).toContain('app_key=key456');
    expect(url).toContain('where=San+Diego');
    expect(url).toContain('what=software+engineer');
  });

  it('includes distance only when provided — confirmed as a real, respected param (§3.1a)', () => {
    const withDistance = buildAdzunaSearchUrl(
      { where: 'San Diego', what: 'software engineer', distanceMiles: 25 },
      { appId: 'id', appKey: 'key' },
    );
    const withoutDistance = buildAdzunaSearchUrl(
      { where: 'San Diego', what: 'software engineer' },
      { appId: 'id', appKey: 'key' },
    );

    expect(withDistance).toContain('distance=25');
    expect(withoutDistance).not.toContain('distance=');
  });

  it("omits `what` entirely when not provided — the search pipeline deliberately does not pass the user's titleFilter here (docs/SPEC.md §7)", () => {
    const url = buildAdzunaSearchUrl({ where: 'San Diego' }, { appId: 'id', appKey: 'key' });

    expect(url).not.toContain('what=');
  });

  it('includes `what_or` only when provided — the coarse, OR-matched recall pre-filter (docs/SPEC.md §7)', () => {
    const withWhatOr = buildAdzunaSearchUrl(
      { where: 'San Diego', whatOr: 'software developer engineer swe' },
      { appId: 'id', appKey: 'key' },
    );
    const withoutWhatOr = buildAdzunaSearchUrl(
      { where: 'San Diego' },
      { appId: 'id', appKey: 'key' },
    );

    expect(withWhatOr).toContain('what_or=software+developer+engineer+swe');
    expect(withoutWhatOr).not.toContain('what_or=');
  });

  it('defaults to page 1, and uses the given page number in the URL path — for "load more"', () => {
    const defaultPage = buildAdzunaSearchUrl(
      { where: 'San Diego' },
      { appId: 'id', appKey: 'key' },
    );
    const explicitPage1 = buildAdzunaSearchUrl(
      { where: 'San Diego', page: 1 },
      { appId: 'id', appKey: 'key' },
    );
    const page2 = buildAdzunaSearchUrl(
      { where: 'San Diego', page: 2 },
      { appId: 'id', appKey: 'key' },
    );

    expect(defaultPage).toContain('/search/1?');
    expect(explicitPage1).toContain('/search/1?');
    expect(page2).toContain('/search/2?');
  });
});

describe('normalizeAdzunaResponse', () => {
  it('maps every raw field this app relies on', () => {
    const result = normalizeAdzunaResponse(loadFixture());

    expect(result.totalCount).toBe(1137);
    expect(result.jobs).toHaveLength(2);

    const [raytheon] = result.jobs;
    expect(raytheon).toMatchObject({
      title: 'Software Engineer II - Test Solutions Center',
      companyName: 'Raytheon',
      locationLabel: 'San Diego, San Diego County',
      coordinates: { latitude: 32.726967, longitude: -117.164709 },
    });
  });

  it('does not invent a work-arrangement field — Adzuna has none to normalize (§3.1a)', () => {
    const result = normalizeAdzunaResponse(loadFixture());
    for (const job of result.jobs) {
      expect(job).not.toHaveProperty('workArrangement');
    }
  });

  it('falls back to "Unknown" company name and omits coordinates when absent', () => {
    const result = normalizeAdzunaResponse({
      count: 1,
      results: [{ title: 'Some Job', redirect_url: 'https://example.com/job' }],
    });

    expect(result.jobs[0]).toMatchObject({
      title: 'Some Job',
      companyName: 'Unknown',
    });
    // exactOptionalPropertyTypes means the key must be omitted outright
    // rather than present-with-undefined — toMatchObject treats those
    // differently, so this is checked explicitly.
    expect(result.jobs[0]).not.toHaveProperty('coordinates');
  });
});

describe('searchAdzuna — error handling', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it.each([401, 429, 500])(
    'throws an AdzunaError carrying the HTTP status on a %i response',
    async (status) => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status,
        statusText: 'Error',
      }) as unknown as typeof fetch;

      const error = await searchAdzuna(
        { where: 'San Diego' },
        { appId: 'id', appKey: 'key' },
      ).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(AdzunaError);
      expect((error as InstanceType<typeof AdzunaError>).status).toBe(status);
    },
  );
});
