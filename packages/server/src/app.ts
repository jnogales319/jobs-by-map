import cors from 'cors';
import express, { type Request, type Response } from 'express';

/**
 * Exported separately from index.ts so tests can exercise it with supertest
 * without binding a real port.
 */
export function createApp() {
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  // TODO: real implementation — fan out to the Adzuna adapter, group by
  // company, run office-qualification (docs/SPEC.md §3.1) and the title
  // matcher (§5), and return a SearchResult (@jobs-by-map/shared).
  app.get('/api/search', (_req: Request, res: Response) => {
    res.status(501).json({ error: 'Not implemented yet' });
  });

  return app;
}
