import type { Company } from '@jobs-by-map/shared';

/**
 * Placeholder data so the layout is visibly functional before the real
 * /api/search integration lands. Coordinates are the real values observed
 * during Adzuna testing (docs/SPEC.md §3.1a) — note they're area-centroid
 * precision, which is why several companies below share one coordinate pair.
 *
 * TODO: replace with a real fetch to the server's /api/search endpoint once
 * the matching pipeline (docs/SPEC.md §5, §7) is implemented.
 */
export const SAMPLE_COMPANIES: Company[] = [
  {
    name: 'Leidos',
    careersPageUrl: 'https://careers.leidos.com',
    distanceMiles: 3.2,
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
        applyUrl: 'https://careers.leidos.com/jobs/example-1',
      },
      {
        title: 'Full Stack Software Engineer',
        workArrangement: 'hybrid',
        applyUrl: 'https://careers.leidos.com/jobs/example-2',
      },
    ],
  },
  {
    name: 'Raytheon',
    careersPageUrl: 'https://careers.rtx.com',
    distanceMiles: 4.1,
    offices: [
      {
        locationLabel: 'San Diego, San Diego County',
        coordinates: { latitude: 32.726967, longitude: -117.164709 },
        distanceMiles: 4.1,
      },
    ],
    matchedJobs: [
      {
        title: 'Software Engineer II - Test Solutions Center',
        workArrangement: 'unknown',
        applyUrl: 'https://careers.rtx.com/jobs/example-3',
      },
    ],
  },
];

export const SAMPLE_QUERY_CENTER = { latitude: 32.7157, longitude: -117.1611 }; // San Diego, CA
