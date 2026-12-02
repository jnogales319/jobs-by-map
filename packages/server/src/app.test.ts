import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';
import { clearGeocodeCacheForTests } from './geocoding/nominatim.js';
import { clearAdzunaCacheForTests } from './search/searchPipeline.js';

const FAKE_CREDENTIALS = { appId: 'test-id', appKey: 'test-key' };

describe('createApp — fails fast without credentials', () => {
  const originalAppId = process.env.ADZUNA_APP_ID;
  const originalAppKey = process.env.ADZUNA_APP_KEY;

  afterEach(() => {
    if (originalAppId === undefined) delete process.env.ADZUNA_APP_ID;
    else process.env.ADZUNA_APP_ID = originalAppId;
    if (originalAppKey === undefined) delete process.env.ADZUNA_APP_KEY;
    else process.env.ADZUNA_APP_KEY = originalAppKey;
  });

  it('throws immediately if ADZUNA_APP_ID/ADZUNA_APP_KEY are unset, rather than defaulting silently', () => {
    delete process.env.ADZUNA_APP_ID;
    delete process.env.ADZUNA_APP_KEY;

    expect(() => createApp()).toThrow(/ADZUNA_APP_ID/);
  });
});

describe('GET /health', () => {
  it('reports ok', async () => {
    const response = await request(createApp(FAKE_CREDENTIALS)).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });
});

describe('GET /api/search — validation', () => {
  it('requires a location', async () => {
    const response = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      titleFilter: 'Software Developer',
    });
    expect(response.status).toBe(400);
  });

  it('requires a titleFilter', async () => {
    const response = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      location: 'San Diego, CA',
    });
    expect(response.status).toBe(400);
  });

  it('rejects a non-positive rangeMiles', async () => {
    const response = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      location: 'San Diego, CA',
      titleFilter: 'Software Developer',
      rangeMiles: '-5',
    });
    expect(response.status).toBe(400);
  });

  it.each(['-1', '0', '1.5', 'abc'])('rejects an invalid page value "%s"', async (page) => {
    const response = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      location: 'San Diego, CA',
      titleFilter: 'Software Developer',
      page,
    });
    expect(response.status).toBe(400);
  });
});

describe('GET /api/search — happy path (network stubbed, no live calls)', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    clearGeocodeCacheForTests();
    clearAdzunaCacheForTests();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('returns a SearchResult built from the (stubbed) geocode + Adzuna responses', async () => {
    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input.toString();

      if (url.includes('nominatim.openstreetmap.org')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => [{ lat: '32.7157', lon: '-117.1611' }],
        } as Response;
      }

      if (url.includes('api.adzuna.com')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            count: 1,
            results: [
              {
                title: 'Software Engineer',
                redirect_url: 'https://example.com/apply/1',
                company: { display_name: 'Leidos' },
                location: { display_name: 'San Diego, San Diego County' },
                latitude: 32.726967,
                longitude: -117.164709,
              },
            ],
          }),
        } as Response;
      }

      throw new Error(`Unexpected fetch call in test: ${url}`);
    }) as typeof fetch;

    const response = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      location: 'San Diego, CA',
      titleFilter: 'Software Developer',
    });

    expect(response.status).toBe(200);
    expect(response.body.companies).toHaveLength(1);
    expect(response.body.companies[0]).toMatchObject({
      name: 'Leidos',
      matchedJobs: [{ title: 'Software Engineer' }],
    });
  });

  it("reports hasMore: true when Adzuna's totalCount exceeds what has been fetched, and fetches the requested page", async () => {
    const adzunaCalls: string[] = [];

    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input.toString();

      if (url.includes('nominatim.openstreetmap.org')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => [{ lat: '32.7157', lon: '-117.1611' }],
        } as Response;
      }

      if (url.includes('api.adzuna.com')) {
        adzunaCalls.push(url);
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            count: 120,
            results: [
              {
                title: 'Software Engineer',
                redirect_url: 'https://example.com/apply/1',
                company: { display_name: 'Leidos' },
                location: { display_name: 'San Diego, San Diego County' },
                latitude: 32.726967,
                longitude: -117.164709,
              },
            ],
          }),
        } as Response;
      }

      throw new Error(`Unexpected fetch call in test: ${url}`);
    }) as typeof fetch;

    const first = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      location: 'San Diego, CA',
      titleFilter: 'Software Developer',
    });
    expect(first.status).toBe(200);
    expect(first.body.hasMore).toBe(true);

    const second = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      location: 'San Diego, CA',
      titleFilter: 'Software Developer',
      page: '2',
    });
    expect(second.status).toBe(200);
    expect(adzunaCalls).toHaveLength(2);
    expect(new URL(adzunaCalls[1]!).pathname).toContain('/search/2');
  });

  it('excludes a defense company when excludeDefense=true is requested', async () => {
    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input.toString();

      if (url.includes('nominatim.openstreetmap.org')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => [{ lat: '32.7157', lon: '-117.1611' }],
        } as Response;
      }

      if (url.includes('api.adzuna.com')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({
            count: 1,
            results: [
              {
                title: 'Software Engineer',
                redirect_url: 'https://example.com/apply/1',
                company: { display_name: 'Leidos' },
                location: { display_name: 'San Diego, San Diego County' },
                latitude: 32.726967,
                longitude: -117.164709,
              },
            ],
          }),
        } as Response;
      }

      throw new Error(`Unexpected fetch call in test: ${url}`);
    }) as typeof fetch;

    const response = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      location: 'San Diego, CA',
      titleFilter: 'Software Developer',
      excludeDefense: 'true',
    });

    expect(response.status).toBe(200);
    expect(response.body.companies).toHaveLength(0);
  });

  it('returns 400 when geocoding finds no match for the location', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => [],
    })) as unknown as typeof fetch;

    const response = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      location: 'asdkfjhaslkdjfh',
      titleFilter: 'Software Developer',
    });

    expect(response.status).toBe(400);
  });

  it('returns 502 and logs an authentication-specific message on a 401 from Adzuna', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    global.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = input.toString();

      if (url.includes('nominatim.openstreetmap.org')) {
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => [{ lat: '32.7157', lon: '-117.1611' }],
        } as Response;
      }

      if (url.includes('api.adzuna.com')) {
        return { ok: false, status: 401, statusText: 'Unauthorized' } as Response;
      }

      throw new Error(`Unexpected fetch call in test: ${url}`);
    }) as typeof fetch;

    const response = await request(createApp(FAKE_CREDENTIALS)).get('/api/search').query({
      location: 'San Diego, CA',
      titleFilter: 'Software Developer',
    });

    expect(response.status).toBe(502);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining('Adzuna authentication failed'),
      expect.anything(),
    );
  });
});
