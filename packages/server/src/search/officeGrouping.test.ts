import { describe, expect, it } from 'vitest';
import type { NormalizedAdzunaJob } from '../adapters/adzuna.js';
import { groupIntoCompanies } from './officeGrouping.js';

// San Diego, CA — used as the query origin throughout.
const ORIGIN = { latitude: 32.7157, longitude: -117.1611 };

// ~4 miles from ORIGIN (same coordinates the real fixture uses — §3.1a).
const SAN_DIEGO_OFFICE = { latitude: 32.726967, longitude: -117.164709 };

// Seattle, WA — far outside any sane range from San Diego.
const SEATTLE_OFFICE = { latitude: 47.6062, longitude: -122.3321 };

function job(overrides: Partial<NormalizedAdzunaJob>): NormalizedAdzunaJob {
  return {
    title: 'Software Engineer',
    companyName: 'Acme Corp',
    applyUrl: 'https://example.com/apply',
    ...overrides,
  };
}

describe('groupIntoCompanies', () => {
  it('includes a company with a matching title and an in-range office', () => {
    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Leidos',
          title: 'Software Engineer',
          locationLabel: 'San Diego, San Diego County',
          coordinates: SAN_DIEGO_OFFICE,
          applyUrl: 'https://careers.leidos.com/jobs/1',
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies).toHaveLength(1);
    expect(companies[0]).toMatchObject({
      name: 'Leidos',
      matchedJobs: [{ title: 'Software Engineer', applyUrl: 'https://careers.leidos.com/jobs/1' }],
    });
    expect(companies[0]!.offices).toHaveLength(1);
    expect(companies[0]!.distanceMiles).toBeGreaterThan(0);
  });

  it('excludes a company whose only office is out of range', () => {
    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Seattle Co',
          locationLabel: 'Seattle, WA',
          coordinates: SEATTLE_OFFICE,
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies).toHaveLength(0);
  });

  it('excludes a company with no office evidence at all (bare "Remote", no city)', () => {
    const companies = groupIntoCompanies([job({ companyName: 'Remote Only Co' })], {
      origin: ORIGIN,
      rangeMiles: 25,
      titleFilter: 'Software Developer',
    });

    expect(companies).toHaveLength(0);
  });

  it('enforces the range filter itself rather than trusting the input list', () => {
    // Same job set, tighter range — the in-range company should drop out.
    const jobs = [
      job({
        companyName: 'Leidos',
        locationLabel: 'San Diego, San Diego County',
        coordinates: SAN_DIEGO_OFFICE,
      }),
    ];

    const wideRange = groupIntoCompanies(jobs, {
      origin: ORIGIN,
      rangeMiles: 25,
      titleFilter: 'Software Developer',
    });
    const tightRange = groupIntoCompanies(jobs, {
      origin: ORIGIN,
      rangeMiles: 0.1,
      titleFilter: 'Software Developer',
    });

    expect(wideRange).toHaveLength(1);
    expect(tightRange).toHaveLength(0);
  });

  it('keeps a remote-eligible job under a company anchored by a real office (§3.1)', () => {
    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Leidos',
          title: 'Software Engineer',
          locationLabel: 'San Diego, San Diego County',
          coordinates: SAN_DIEGO_OFFICE,
          description: 'This is a fully remote role based out of our San Diego office.',
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies).toHaveLength(1);
    expect(companies[0]!.matchedJobs[0]).toMatchObject({ workArrangement: 'remote' });
  });

  it('uses office evidence from any job at the company, even one that fails the title matcher', () => {
    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Leidos',
          title: 'Sales Engineer', // establishes office evidence, but won't be a matched job
          locationLabel: 'San Diego, San Diego County',
          coordinates: SAN_DIEGO_OFFICE,
        }),
        job({
          companyName: 'Leidos',
          title: 'Software Engineer', // no coordinates of its own (e.g. remote posting)
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies).toHaveLength(1);
    expect(companies[0]!.matchedJobs).toHaveLength(1);
    expect(companies[0]!.matchedJobs[0]!.title).toBe('Software Engineer');
  });

  it('excludes a company whose office qualifies but has no title-matching job', () => {
    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Leidos',
          title: 'Sales Engineer',
          locationLabel: 'San Diego, San Diego County',
          coordinates: SAN_DIEGO_OFFICE,
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies).toHaveLength(0);
  });

  it('dedupes multiple postings that share identical area-centroid coordinates (§3.1a)', () => {
    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Leidos',
          title: 'Software Engineer',
          locationLabel: 'San Diego, San Diego County',
          coordinates: SAN_DIEGO_OFFICE,
          applyUrl: 'https://example.com/apply/1',
        }),
        job({
          companyName: 'Leidos',
          title: 'Full Stack Developer',
          locationLabel: 'San Diego, San Diego County',
          coordinates: SAN_DIEGO_OFFICE,
          applyUrl: 'https://example.com/apply/2',
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies).toHaveLength(1);
    expect(companies[0]!.offices).toHaveLength(1);
    expect(companies[0]!.matchedJobs).toHaveLength(2);
  });

  it('sorts companies by distance ascending, as the default (§6)', () => {
    const FAR_BUT_IN_RANGE = { latitude: 32.9, longitude: -117.2 };

    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Farther Co',
          coordinates: FAR_BUT_IN_RANGE,
          locationLabel: 'North County',
        }),
        job({
          companyName: 'Closer Co',
          coordinates: SAN_DIEGO_OFFICE,
          locationLabel: 'San Diego, San Diego County',
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies.map((c) => c.name)).toEqual(['Closer Co', 'Farther Co']);
  });

  it("groups companies by a normalized name — trim/whitespace/case differences don't split them", () => {
    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Leidos',
          title: 'Software Engineer',
          coordinates: SAN_DIEGO_OFFICE,
          locationLabel: 'San Diego, San Diego County',
          applyUrl: 'https://example.com/apply/1',
        }),
        job({
          companyName: '  Leidos  ', // stray whitespace
          title: 'Full Stack Developer',
          applyUrl: 'https://example.com/apply/2',
        }),
        job({
          companyName: 'LEIDOS', // different casing
          title: 'Backend Engineer',
          applyUrl: 'https://example.com/apply/3',
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies).toHaveLength(1);
    expect(companies[0]!.name).toBe('Leidos'); // first-seen display name, not lowercased
    expect(companies[0]!.matchedJobs).toHaveLength(3);
  });

  it('dedupes offices within a small epsilon, not just bit-identical coordinates', () => {
    // ~0.03mi from SAN_DIEGO_OFFICE — near-duplicate, not exact.
    const NEARLY_SAME_OFFICE = { latitude: 32.7273, longitude: -117.164709 };

    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Leidos',
          coordinates: SAN_DIEGO_OFFICE,
          locationLabel: 'San Diego, San Diego County',
          applyUrl: 'https://example.com/apply/1',
        }),
        job({
          companyName: 'Leidos',
          coordinates: NEARLY_SAME_OFFICE,
          locationLabel: 'San Diego, San Diego County',
          applyUrl: 'https://example.com/apply/2',
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies).toHaveLength(1);
    expect(companies[0]!.offices).toHaveLength(1);
  });

  it('keeps genuinely distinct offices (more than the epsilon apart) separate', () => {
    // ~1.4mi from SAN_DIEGO_OFFICE — clearly a different office.
    const DISTINCT_NEARBY_OFFICE = { latitude: 32.747, longitude: -117.164709 };

    const companies = groupIntoCompanies(
      [
        job({
          companyName: 'Leidos',
          coordinates: SAN_DIEGO_OFFICE,
          locationLabel: 'San Diego, San Diego County',
          applyUrl: 'https://example.com/apply/1',
        }),
        job({
          companyName: 'Leidos',
          coordinates: DISTINCT_NEARBY_OFFICE,
          locationLabel: 'Downtown San Diego',
          applyUrl: 'https://example.com/apply/2',
        }),
      ],
      { origin: ORIGIN, rangeMiles: 25, titleFilter: 'Software Developer' },
    );

    expect(companies).toHaveLength(1);
    expect(companies[0]!.offices).toHaveLength(2);
  });
});
