import type { SearchQuery, SearchResult } from '@jobs-by-map/shared';

/**
 * Calls the real backend `/api/search` endpoint (see
 * packages/server/src/app.ts) — replaces the sample-data placeholder that
 * used to stand in for this. In dev, Vite proxies `/api` to the server
 * (vite.config.ts) so this works with a plain relative path and no CORS
 * setup is needed.
 */
export async function fetchSearchResults(
  query: SearchQuery,
  signal?: AbortSignal,
  page = 1,
): Promise<SearchResult> {
  const params = new URLSearchParams({
    location: query.location,
    titleFilter: query.titleFilter,
    rangeMiles: String(query.rangeMiles),
    ...(query.excludeDefense && { excludeDefense: 'true' }),
    ...(page > 1 && { page: String(page) }),
  });

  const response = await fetch(`/api/search?${params.toString()}`, {
    ...(signal !== undefined && { signal }),
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as { error?: string } | undefined;
    throw new Error(body?.error ?? 'Something went wrong — try again.');
  }

  return (await response.json()) as SearchResult;
}
