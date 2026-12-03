import { describe, expect, it } from 'vitest';
import { buildAdzunaWhatOrTerms, matchesTitleFilter } from './titleMatcher.js';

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
    'Computer Programmer Engineer', // real Adzuna fixture title — software-adjacent, not manufacturing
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
    // Real false positives observed in manual testing — "programmer" alone
    // is intentionally broad, but these are a different (manufacturing)
    // discipline. The last one isn't even an adjacent phrase ("cnc" ...
    // "programmer" with "machinist" in between).
    'CNC Programmer',
    'CMM Programmer',
    'Senior CNC Machinist / Programmer',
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
    expect(matchesTitleFilter('CNC Programmer', 'Software Engineer')).toBe(false);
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

describe('matchesTitleFilter — a filter that itself targets a non-software "programmer" title', () => {
  // Same symmetry principle as the negative-list block above, for the
  // disambiguated-programmer check instead of a NEGATIVE_PHRASES entry.
  it('filter "CNC Programmer" still finds "CNC Programmer"', () => {
    expect(matchesTitleFilter('CNC Programmer', 'CNC Programmer')).toBe(true);
  });

  it('a bare qualifier filter ("CNC") still finds "CNC Programmer" — the filter need not also say "programmer"', () => {
    expect(matchesTitleFilter('CNC Programmer', 'CNC')).toBe(true);
    expect(matchesTitleFilter('Senior CNC Machinist / Programmer', 'CNC Machinist')).toBe(true);
  });

  it('a different manufacturing discipline does NOT exempt a non-matching one (regression)', () => {
    // Both are "disambiguated non-software programmer titles," but a CMM
    // filter has no business matching a CNC job just because neither is
    // software — the symmetry check requires the *same* qualifier.
    expect(matchesTitleFilter('CNC Programmer', 'CMM Programmer')).toBe(false);
    expect(matchesTitleFilter('CMM Programmer', 'CNC Programmer')).toBe(false);
  });

  it('a cross-discipline search still excludes the non-software programmer title (regression)', () => {
    expect(matchesTitleFilter('CNC Programmer', 'Software Engineer')).toBe(false);
    expect(matchesTitleFilter('CMM Programmer', 'Software Engineer')).toBe(false);
  });
});

describe('matchesTitleFilter — a generic single-word filter that overlaps a cluster alias', () => {
  // "software" and "engineer" are each substrings of a curated
  // software-developer alias ("software engineer"), so the filter routes
  // into that cluster — but it must still fall back to a direct substring
  // match rather than requiring a full curated alias phrase, or an obvious
  // match like "Civil Engineer" would be silently excluded.
  it('filter "Software" matches titles that merely contain "software"', () => {
    expect(matchesTitleFilter('Software QA Engineer', 'Software')).toBe(true);
    expect(matchesTitleFilter('Software Architect', 'Software')).toBe(true);
    expect(matchesTitleFilter('Software Engineer', 'Software')).toBe(true); // still via cluster
  });

  it('filter "Software" does not match titles without the word at all', () => {
    expect(matchesTitleFilter('Civil Engineer', 'Software')).toBe(false);
    expect(matchesTitleFilter('Registered Nurse', 'Software')).toBe(false);
  });

  it('filter "Engineer" matches titles that merely contain "engineer"', () => {
    expect(matchesTitleFilter('Civil Engineer', 'Engineer')).toBe(true);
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

describe('buildAdzunaWhatOrTerms', () => {
  // A coarse, recall-preserving pre-filter for Adzuna's `what_or` param
  // (docs/SPEC.md §7) — distinct from matchesTitleFilter's precise aliases.
  it('returns the curated cluster keywords for a filter that maps to one', () => {
    expect(buildAdzunaWhatOrTerms('Software Developer')).toEqual([
      'software',
      'developer',
      'engineer',
      'swe',
      'programmer',
    ]);
    // Alias symmetry: a different filter in the same cluster gets the same keywords.
    expect(buildAdzunaWhatOrTerms('Software Engineer')).toEqual(
      buildAdzunaWhatOrTerms('Software Developer'),
    );
  });

  it('falls back to the normalized filter words for a filter outside any curated cluster', () => {
    expect(buildAdzunaWhatOrTerms('Product Manager')).toEqual(['product', 'manager']);
  });

  it('falls back to the filter word itself for a generic single word (still routes via a cluster)', () => {
    // "Engineer" routes into the software-developer cluster (it's a
    // substring of a curated alias) — it should still get that cluster's
    // broader keyword set, not just itself, since any of those keywords are
    // a reasonable pre-filter for a bare "Engineer" search too.
    expect(buildAdzunaWhatOrTerms('Engineer')).toEqual([
      'software',
      'developer',
      'engineer',
      'swe',
      'programmer',
    ]);
  });

  it('returns no keywords for a noise-only filter — nothing useful to narrow by', () => {
    expect(buildAdzunaWhatOrTerms('Remote')).toEqual([]);
    expect(buildAdzunaWhatOrTerms('')).toEqual([]);
  });
});
