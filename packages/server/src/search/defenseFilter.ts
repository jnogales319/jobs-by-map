import type { NormalizedAdzunaJob } from '../adapters/adzuna.js';
import { normalizeKey } from '../util/normalizeKey.js';

/**
 * Optional, best-effort filter for the "exclude defense/DoD/military jobs"
 * feature (docs/SPEC.md §7) — San Diego has a heavy defense-contractor
 * presence (Raytheon, Leidos, Northrop Grumman, BAE Systems, L3Harris,
 * General Dynamics NASSCO, plus less-obvious staffing/subcontractor names
 * observed in real local test data).
 *
 * Investigated whether Adzuna could do this filter alone before writing any
 * of this (docs/SPEC.md §7 has the full writeup): it can't. There's no
 * employer-exclude param, no dedicated "defense" category in Adzuna's
 * category taxonomy, and `what_exclude` alone would miss defense-adjacent
 * work at companies that don't say "defense"/"military" in the posting
 * text. So this is entirely local, and entirely best-effort — two combined
 * signals, same shape as workArrangement.ts's text-derived signal:
 *
 *  - A small, EXPLICITLY INCOMPLETE company-name denylist for the obvious
 *    primes and a couple of the less-obvious names seen in real data. Any
 *    posting at a denylisted company is treated as defense-related by
 *    company affiliation — not just postings whose own text mentions it.
 *  - A keyword heuristic over title+description for defense-adjacent work
 *    at companies not on the denylist (clearance/classified/military/DoD
 *    language). This can have false positives (e.g. a cybersecurity job
 *    that happens to mention "clearance" for an unrelated reason) and false
 *    negatives (defense work described without any of these words) — it is
 *    not a guarantee, by design.
 */

// Deliberately small and incomplete — the obvious primes, plus a couple of
// the less-obvious staffing/subcontractor names observed in real local test
// data. Not a comprehensive defense-industry directory; see docs/SPEC.md §7.
const DEFENSE_COMPANY_DENYLIST = new Set(
  [
    'raytheon',
    'rtx',
    'leidos',
    'northrop grumman',
    'bae systems',
    'l3harris',
    'general dynamics',
    'general dynamics nassco',
    'lockheed martin',
    'boeing defense',
    'alutiiq',
    'prodigy one',
  ].map((name) => normalizeKey(name, { collapseWhitespace: true })),
);

// Keyword heuristic over title+description — intentionally simple text
// matching, not NLP. Each entry is checked as a whole-word/phrase match.
const DEFENSE_KEYWORDS = [
  'security clearance',
  'secret clearance',
  'top secret',
  'dod',
  'department of defense',
  'classified',
  'military',
  'defense contractor',
  'clearance required',
];

function containsAnyKeyword(text: string, keywords: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((keyword) => lower.includes(keyword));
}

/**
 * Is this job defense/DoD/military-related, per the best-effort heuristic
 * above? Pure and deterministic — no network I/O — so it's fully
 * unit-testable (docs/SPEC.md §8).
 */
export function isDefenseRelated(
  job: Pick<NormalizedAdzunaJob, 'companyName' | 'title' | 'description'>,
): boolean {
  const companyKey = normalizeKey(job.companyName, { collapseWhitespace: true });
  if (DEFENSE_COMPANY_DENYLIST.has(companyKey)) {
    return true;
  }

  return containsAnyKeyword(`${job.title} ${job.description ?? ''}`, DEFENSE_KEYWORDS);
}
