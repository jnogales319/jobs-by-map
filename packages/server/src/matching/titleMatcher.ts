/**
 * Deterministic title-relevance matcher — docs/SPEC.md §5.
 *
 * Staged, no ML/LLM dependency for v1:
 *   1. Normalize (lowercase, strip seniority/work-arrangement noise tokens).
 *   2. Alias table (synonym clustering, e.g. "software engineer" / "developer" / "SWE").
 *   3. Negative list (phrases that share vocabulary but aren't the same discipline).
 *
 * Seniority (senior/junior/staff/...) is deliberately stripped as noise rather
 * than modeled — §5 point 4 treats it as an independent axis for a future
 * filter, not something this matcher reasons about at all in v1.
 *
 * The alias/negative tables are intentionally small and curated, not
 * exhaustive — see titleMatcher.test.ts for the paired real-title fixtures
 * that pin each decision (regression-tested, not vibes-checked, per §5).
 */

interface TitleCluster {
  id: string;
  /** Normalized (lowercase, space-separated, no punctuation) synonym phrases. */
  aliases: string[];
}

// Multi-word noise phrases, stripped before tokenizing (word-boundary aware).
const NOISE_PHRASES = ['entry level', 'full time', 'part time', 'on site'];

// Single-word noise tokens: seniority markers, work-arrangement words (already
// modeled separately via workArrangement.ts — not the discipline matcher's
// job), and bare roman-numeral/level suffixes ("Software Engineer II").
const NOISE_WORDS = new Set([
  'senior',
  'sr',
  'jr',
  'junior',
  'lead',
  'principal',
  'staff',
  'intern',
  'internship',
  'contract',
  'contractor',
  'remote',
  'hybrid',
  'onsite',
  'i',
  'ii',
  'iii',
  'iv',
  'v',
]);

// Synonym clusters — kept small and curated. Covers the spec's own example
// cluster (§5): software engineer / developer / SWE / programmer / full-stack
// engineer all satisfy a "Software Developer" filter.
const CLUSTERS: TitleCluster[] = [
  {
    id: 'software-developer',
    aliases: [
      'software engineer',
      'software developer',
      'swe',
      'programmer',
      'full stack engineer',
      'full stack developer',
      'backend engineer',
      'backend developer',
      'frontend engineer',
      'frontend developer',
      'application developer',
      'applications engineer',
    ],
  },
];

// Explicit exclusions (§5 point 3): share vocabulary with the cluster above
// but are a different discipline entirely.
const NEGATIVE_PHRASES = [
  'sales engineer',
  'sales engineering',
  'solutions architect',
  'solution architect',
  'engineering manager',
  'engineering director',
  'director of engineering',
  'recruiter',
  'technical recruiter',
];

function normalize(title: string): string {
  let normalized = title.toLowerCase();
  // Collapse all punctuation/hyphens/parens to spaces so "full-stack" and
  // "full stack" normalize identically.
  normalized = normalized.replace(/[^a-z0-9]+/g, ' ');

  for (const phrase of NOISE_PHRASES) {
    normalized = normalized.replace(new RegExp(`\\b${phrase}\\b`, 'g'), ' ');
  }

  const tokens = normalized
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => !NOISE_WORDS.has(token));

  return tokens.join(' ');
}

function containsPhrase(haystack: string, phrase: string): boolean {
  return ` ${haystack} `.includes(` ${phrase} `);
}

function findCluster(normalizedFilter: string): TitleCluster | undefined {
  return CLUSTERS.find((cluster) =>
    cluster.aliases.some(
      (alias) => containsPhrase(normalizedFilter, alias) || containsPhrase(alias, normalizedFilter),
    ),
  );
}

function matchesNegativeList(normalizedJobTitle: string, normalizedFilter: string): boolean {
  return NEGATIVE_PHRASES.some((phrase) => {
    if (!containsPhrase(normalizedJobTitle, phrase)) {
      return false;
    }

    // The negative list exists to stop a *different* discipline's search
    // from false-positive-matching on shared vocabulary (e.g. a "Software
    // Engineer" search shouldn't pull in "Sales Engineer"). It should NOT
    // reject a job when the filter is itself targeting that very
    // discipline — e.g. filter "Recruiter" must still find "Technical
    // Recruiter", filter "Sales Engineer" must still find "Sales Engineer".
    const filterTargetsThisPhrase =
      containsPhrase(normalizedFilter, phrase) || containsPhrase(phrase, normalizedFilter);
    return !filterTargetsThisPhrase;
  });
}

/**
 * Does `jobTitle` satisfy the user's `titleFilter`? Pure and deterministic —
 * no network I/O — so it's fully unit-testable (docs/SPEC.md §8).
 */
export function matchesTitleFilter(jobTitle: string, titleFilter: string): boolean {
  const normalizedJob = normalize(jobTitle);
  const normalizedFilter = normalize(titleFilter);

  // A filter that normalizes to nothing (e.g. "Remote", "Senior" — pure
  // seniority/work-arrangement noise, stripped entirely by normalize())
  // carries no actual discipline signal. Without this check, the substring
  // fallback below (`haystack.includes('')`) is vacuously true in JS for
  // *every* job title — an accidental "matches everything" rather than the
  // deliberate "matches nothing" a contentless filter should produce.
  if (normalizedFilter === '') {
    return false;
  }

  if (matchesNegativeList(normalizedJob, normalizedFilter)) {
    return false;
  }

  const cluster = findCluster(normalizedFilter);
  if (cluster) {
    // The filter maps to a curated cluster — match if the job title contains
    // *any* synonym in that cluster, not just the exact words the user typed.
    if (cluster.aliases.some((alias) => containsPhrase(normalizedJob, alias))) {
      return true;
    }
    // No curated alias matched, but don't give up yet: a generic single-word
    // filter (e.g. "Software", "Engineer") routes into a cluster simply by
    // being a substring of one of its curated aliases (findCluster matches
    // either direction). That shouldn't exclude a job that plainly contains
    // the filter word itself but not a full curated phrase — "Software QA
    // Engineer" or "Civil Engineer" are obvious matches for "Software" /
    // "Engineer" that no curated alias happens to spell out. Fall through to
    // the same direct substring check used below for non-cluster filters.
  }

  // The filter text isn't one of our curated clusters (not every discipline
  // has one yet) — fall back to direct substring containment so the matcher
  // still behaves reasonably rather than matching nothing.
  return containsPhrase(normalizedJob, normalizedFilter);
}
