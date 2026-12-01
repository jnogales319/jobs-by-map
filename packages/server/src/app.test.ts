import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';
import { clearGeocodeCacheForTests } from './geocoding/nominatim.js';
import { clearAdzunaCacheForTests } from './search/searchPipeline.js';

const FAKE_CREDENTIALS = { appId: 'test-id', appKey: 'test-key' };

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
});
