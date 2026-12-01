import { describe, expect, it } from 'vitest';
import { matchesTitleFilter } from './titleMatcher.js';

// Real-title fixtures, paired with expected match/no-match — regression-tested
// per docs/SPEC.md §5, not vibes-checked.
describe('matchesTitleFilter — "Software Developer" filter', () => {
  const filter = 'Software Developer';

  it.each([
    'Software Engineer',
    'Software Developer',
    'SWE',
    'Senior Software Engineer',
    'Software Engineer II - Test Solutions Center', // real Adzuna fixture title (§3.1a)
    'Full-Stack Engineer',
    'Full Stack Developer',
    'Backend Engineer',
    'Frontend Developer',
    'Programmer',
    'Applications Engineer',
  ])('matches "%s"', (title) => {
    expect(matchesTitleFilter(title, filter)).toBe(true);
  });

  it.each([
    'Sales Engineer',
    'Engineering Manager',
    'Director of Engineering',
    'Solutions Architect',
    'Technical Recruiter',
    'Marketing Manager',
    'Registered Nurse',
  ])('does not match "%s"', (title) => {
    expect(matchesTitleFilter(title, filter)).toBe(false);
  });
});

describe('matchesTitleFilter — "Software Engineer" filter (alias symmetry)', () => {
  it('matches "Software Developer" because both map to the same cluster', () => {
    expect(matchesTitleFilter('Software Developer', 'Software Engineer')).toBe(true);
  });

  it('still excludes negative-list titles', () => {
    expect(matchesTitleFilter('Sales Engineer', 'Software Engineer')).toBe(false);
    expect(matchesTitleFilter('Engineering Manager', 'Software Engineer')).toBe(false);
  });
});

describe('matchesTitleFilter — filters outside the curated clusters', () => {
  it('falls back to substring containment', () => {
    expect(matchesTitleFilter('Senior Product Manager', 'Product Manager')).toBe(true);
    expect(matchesTitleFilter('Registered Nurse', 'Product Manager')).toBe(false);
  });

  it('is case-insensitive and ignores punctuation noise', () => {
    expect(matchesTitleFilter('PRODUCT-MANAGER (Remote)', 'product manager')).toBe(true);
  });
});

describe('matchesTitleFilter — a filter that targets a negative-listed discipline itself', () => {
  // The negative list stops a DIFFERENT discipline's search from
  // false-positive-matching on shared vocabulary (e.g. "Software Engineer"
  // shouldn't pull in "Sales Engineer") — it must not also reject a search
  // that is itself targeting that very discipline.
  it('filter "Recruiter" still finds "Technical Recruiter" and "Recruiter"', () => {
    expect(matchesTitleFilter('Technical Recruiter', 'Recruiter')).toBe(true);
    expect(matchesTitleFilter('Recruiter', 'Recruiter')).toBe(true);
  });

  it('filter "Sales Engineer" still finds "Sales Engineer"', () => {
    expect(matchesTitleFilter('Sales Engineer', 'Sales Engineer')).toBe(true);
  });

  it('filter "Solutions Architect" still finds "Solutions Architect"', () => {
    expect(matchesTitleFilter('Solutions Architect', 'Solutions Architect')).toBe(true);
  });

  it('filter "Engineering Manager" still finds "Engineering Manager"', () => {
    expect(matchesTitleFilter('Engineering Manager', 'Engineering Manager')).toBe(true);
  });

  it('filter "Director of Engineering" still finds "Director of Engineering"', () => {
    expect(matchesTitleFilter('Director of Engineering', 'Director of Engineering')).toBe(true);
  });

  it('a cross-discipline search still excludes the negative-listed title (regression)', () => {
    expect(matchesTitleFilter('Sales Engineer', 'Software Engineer')).toBe(false);
    expect(matchesTitleFilter('Technical Recruiter', 'Software Engineer')).toBe(false);
  });
});

describe('matchesTitleFilter — a titleFilter that is pure noise', () => {
  // A filter that normalizes to '' (seniority/work-arrangement words only)
  // must not fall into the substring fallback — `''.includes('')` is always
  // true in JS, which would make a contentless filter match every job
  // instead of none.
  it.each(['Remote', 'Senior', 'Hybrid', 'Contract', 'Senior Remote'])(
    'matches nothing for filter "%s"',
    (titleFilter) => {
      expect(matchesTitleFilter('Software Engineer', titleFilter)).toBe(false);
      expect(matchesTitleFilter('Registered Nurse', titleFilter)).toBe(false);
      expect(matchesTitleFilter('', titleFilter)).toBe(false);
    },
  );
});
