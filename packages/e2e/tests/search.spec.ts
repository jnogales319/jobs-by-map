import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * Happy-path scaffold per docs/SPEC.md §8. The search form doesn't yet call
 * a real backend (the /api/search endpoint is a 501 stub — see
 * packages/server/src/app.ts), so this exercises what's actually wired today:
 * the form renders accessibly and the list/map layout is present. Extend this
 * once the real search pipeline lands.
 */
test('search form renders with accessible labels and sample results', async ({ page }) => {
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
