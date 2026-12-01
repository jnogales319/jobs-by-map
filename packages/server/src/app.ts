import cors from 'cors';
import express, { type Request, type Response } from 'express';
import type { AdzunaCredentials } from './adapters/adzuna.js';
import { GeocodeError } from './geocoding/nominatim.js';
import { runSearch } from './search/searchPipeline.js';

const DEFAULT_RANGE_MILES = 25; // docs/SPEC.md §4

function readCredentials(): AdzunaCredentials {
  return {
    appId: process.env.ADZUNA_APP_ID ?? '',
    appKey: process.env.ADZUNA_APP_KEY ?? '',
  };
}

/**
 * Exported separately from index.ts so tests can exercise it with supertest
 * without binding a real port.
 */
export function createApp(credentials: AdzunaCredentials = readCredentials()) {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  // Real implementation: fan out to the Adzuna adapter (via the geocode +
  // Adzuna-response caches in search/searchPipeline.ts), group by company,
  // run office-qualification (docs/SPEC.md §3.1) and the title matcher (§5),
  // and return a SearchResult (@jobs-by-map/shared).
  app.get('/api/search', (req: Request, res: Response) => {
    void handleSearch(req, res, credentials);
  });

  return app;
}

async function handleSearch(req: Request, res: Response, credentials: AdzunaCredentials) {
  const locationParam = req.query.location;
  const titleFilterParam = req.query.titleFilter;
  const rangeMilesParam = req.query.rangeMiles;

  const location = typeof locationParam === 'string' ? locationParam.trim() : '';
  const titleFilter = typeof titleFilterParam === 'string' ? titleFilterParam.trim() : '';

  if (!location) {
    res.status(400).json({ error: '"location" is required' });
    return;
  }
  if (!titleFilter) {
    res.status(400).json({ error: '"titleFilter" is required' });
    return;
  }

  let rangeMiles = DEFAULT_RANGE_MILES;
  if (rangeMilesParam !== undefined) {
    const parsed = Number(rangeMilesParam);
    if (typeof rangeMilesParam !== 'string' || !Number.isFinite(parsed) || parsed <= 0) {
      res.status(400).json({ error: '"rangeMiles" must be a positive number' });
      return;
    }
    rangeMiles = parsed;
  }

  try {
    const result = await runSearch({ location, rangeMiles, titleFilter }, credentials);
    res.json(result);
  } catch (error) {
    if (error instanceof GeocodeError) {
      // A geocoding failure (e.g. a nonsense location string) is a bad
      // request, not a server error.
      res.status(400).json({ error: error.message });
      return;
    }

    console.error('search failed:', error);
    res.status(502).json({ error: 'Search failed — try again' });
  }
}
