import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * Happy-path scaffold per docs/SPEC.md §8. These two render/a11y checks
 * predate the real /api/search pipeline and still hold regardless of it.
 */
test('search form and results layout render with accessible labels before any search', async ({
  page,
}) => {
  await page.goto('/');

  await expect(page.getByLabel(/location/i)).toBeVisible();
  await expect(page.getByLabel(/range/i)).toBeVisible();
  await expect(page.getByLabel(/job title filter/i)).toBeVisible();

  await expect(page.getByRole('region', { name: /results list/i })).toBeVisible();
  await expect(page.getByRole('region', { name: /results map/i })).toBeVisible();
});

test('home page has no detectable accessibility violations', async ({ page }) => {
  await page.goto('/');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

/**
 * Matches only the actual GET /api/search endpoint — a loose glob like
 * '**\/api/search**' also matches unrelated module paths that merely start
 * with "search" (e.g. /src/api/searchClient.ts, served as a JS module in
 * Vite dev mode), which breaks the whole page by returning JSON where a JS
 * module was expected. Pathname equality avoids that trap entirely.
 */
function isSearchApiRequest(url: URL): boolean {
  return url.pathname === '/api/search';
}

/**
 * Real search happy path: submit the form and see it go through loading to
 * real results. The network call is intercepted at the browser level
 * (page.route) rather than hitting a live backend/Adzuna — docs/SPEC.md §8
 * rules out live-network tests in CI, and this adapter/provider pairing is
 * already covered by the server's own fixture-based unit tests.
 */
test('search happy path: loading state, then real results render', async ({ page }) => {
  await page.route(isSearchApiRequest, async (route) => {
    // Hold the response briefly so the loading state is actually observable
    // rather than racing past it.
    await new Promise((resolve) => setTimeout(resolve, 200));

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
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
      }),
    });
  });

  await page.goto('/');

  await page.getByLabel(/location/i).fill('San Diego, CA');
  await page.getByLabel(/job title filter/i).fill('Software Developer');
  await page.getByRole('button', { name: /^search$/i }).click();

  // Loading: the button disables and relabels, and the status region
  // announces it — an accessible equivalent, not just a visual change
  // (docs/SPEC.md §8).
  await expect(page.getByRole('button', { name: /searching/i })).toBeDisabled();
  await expect(page.getByRole('status')).toHaveText(/searching/i);

  // Real results render once the request resolves.
  await expect(page.getByRole('heading', { name: 'Leidos' })).toBeVisible();
  await expect(page.getByText('Software Engineer')).toBeVisible();
  await expect(page.getByRole('button', { name: /^search$/i })).toBeEnabled();
  await expect(page.getByRole('status')).toHaveText(/1 company found/i);
});

test('search error path: a failed request shows an error message, not a silent failure', async ({
  page,
}) => {
  await page.route(isSearchApiRequest, async (route) => {
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Could not find a location matching "asdf"' }),
    });
  });

  await page.goto('/');

  await page.getByLabel(/location/i).fill('asdf');
  await page.getByLabel(/job title filter/i).fill('Software Developer');
  await page.getByRole('button', { name: /^search$/i }).click();

  await expect(page.getByRole('status')).toHaveText(/could not find a location/i);
  await expect(page.getByRole('button', { name: /^search$/i })).toBeEnabled();
});
