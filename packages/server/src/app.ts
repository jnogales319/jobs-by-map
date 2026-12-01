import cors from 'cors';
import express, { type Request, type Response } from 'express';
import { AdzunaError, type AdzunaCredentials } from './adapters/adzuna.js';
import { GeocodeError } from './geocoding/nominatim.js';
import { runSearch } from './search/searchPipeline.js';

const DEFAULT_RANGE_MILES = 25; // docs/SPEC.md §4

/**
 * Fails fast at startup if the Adzuna key isn't configured, rather than
 * silently defaulting to empty strings and failing mysteriously on the
 * first real request (every search would 401 against Adzuna with no clue
 * why from the server logs alone).
 */
function readCredentials(): AdzunaCredentials {
  const appId = process.env.ADZUNA_APP_ID;
  const appKey = process.env.ADZUNA_APP_KEY;

  if (!appId || !appKey) {
    throw new Error(
      'Missing Adzuna credentials: set ADZUNA_APP_ID and ADZUNA_APP_KEY (see packages/server/.env.example) before starting the server.',
    );
  }

  return { appId, appKey };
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

  // Optional, defaults to false — anything other than the literal string
  // "true" (including absent/garbage) is treated as not set, per
  // SearchQuery.excludeDefense's default-off intent (docs/SPEC.md §7).
  const excludeDefense = req.query.excludeDefense === 'true';

  // Optional, defaults to 1 — "load more" requests page 2, 3, etc. for an
  // otherwise-identical search (docs/SPEC.md §7). Each additional page is a
  // real Adzuna call, so this is validated the same way rangeMiles is.
  const pageParam = req.query.page;
  let page = 1;
  if (pageParam !== undefined) {
    const parsed = Number(pageParam);
    if (typeof pageParam !== 'string' || !Number.isInteger(parsed) || parsed <= 0) {
      res.status(400).json({ error: '"page" must be a positive integer' });
      return;
    }
    page = parsed;
  }

  try {
    const result = await runSearch(
      { location, rangeMiles, titleFilter, excludeDefense },
      credentials,
      page,
    );
    res.json(result);
  } catch (error) {
    if (error instanceof GeocodeError) {
      // A geocoding failure (e.g. a nonsense location string) is a bad
      // request, not a server error.
      res.status(400).json({ error: error.message });
      return;
    }

    if (error instanceof AdzunaError) {
      // Differentiate server-side at least enough to know which kind of
      // upstream failure this was — bad credentials, rate-limited, or a
      // real outage look identical to the client (a generic 502), but
      // shouldn't look identical in the logs.
      if (error.status === 401 || error.status === 403) {
        console.error(
          'Adzuna authentication failed — check ADZUNA_APP_ID/ADZUNA_APP_KEY:',
          error.message,
        );
      } else if (error.status === 429) {
        console.error('Adzuna rate-limited (429):', error.message);
      } else {
        console.error('Adzuna request failed:', error.message);
      }
      res.status(502).json({ error: 'Search failed — try again' });
      return;
    }

    console.error('search failed (unexpected):', error);
    res.status(502).json({ error: 'Search failed — try again' });
  }
}
