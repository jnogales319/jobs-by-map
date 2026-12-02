import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CachedSearch } from './resultsCache.ts';
import { readCachedSearch, writeCachedSearch } from './resultsCache.ts';

const SAMPLE: CachedSearch = {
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
  page: 1,
  hasMore: false,
  fetchedAt: '2026-01-01T00:00:00.000Z',
};

describe('resultsCache', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('returns null when nothing has been cached', () => {
    expect(readCachedSearch()).toBeNull();
  });

  it('round-trips a written entry', () => {
    writeCachedSearch(SAMPLE);
    expect(readCachedSearch()).toEqual(SAMPLE);
  });

  it('returns null instead of throwing on corrupt stored JSON', () => {
    localStorage.setItem('jobs-by-map:last-search:v1', '{not valid json');
    expect(readCachedSearch()).toBeNull();
  });

  it('returns null for syntactically valid JSON that is not a CachedSearch shape', () => {
    // A bare number parses fine but has no .companies at all — this is what
    // used to reach App.tsx's centerFromCompanies() and throw on
    // `undefined.flatMap` at mount, instead of being treated as "no cache."
    localStorage.setItem('jobs-by-map:last-search:v1', '42');
    expect(readCachedSearch()).toBeNull();
  });

  it('returns null when companies is missing or not an array', () => {
    localStorage.setItem(
      'jobs-by-map:last-search:v1',
      JSON.stringify({ ...SAMPLE, companies: undefined }),
    );
    expect(readCachedSearch()).toBeNull();
  });

  it('does not throw when localStorage.getItem throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(readCachedSearch()).toBeNull();
  });

  it('does not throw when localStorage.setItem throws (e.g. quota exceeded)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    expect(() => writeCachedSearch(SAMPLE)).not.toThrow();
  });
});
