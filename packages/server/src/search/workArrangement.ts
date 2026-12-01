import type { WorkArrangement } from '@jobs-by-map/shared';

/**
 * Adzuna has no structured remote/hybrid/onsite field (docs/SPEC.md §3.1a —
 * `what=remote software engineer` returned 0 results, confirming there's no
 * native remote filter). The only signal available is text: a small keyword
 * check against the job's title + description. `unknown` is the correct
 * default when the text gives no signal — this is deliberately simple, not a
 * full NLP classifier.
 *
 * Checked in priority order (hybrid before remote) because "hybrid remote"
 * postings exist and hybrid is the more specific claim.
 */
export function detectWorkArrangement(text: string): WorkArrangement {
  const lower = text.toLowerCase();

  if (/\bhybrid\b/.test(lower)) {
    return 'hybrid';
  }
  if (/\bremote\b/.test(lower)) {
    return 'remote';
  }
  if (/\bon[\s-]?site\b/.test(lower) || /\bin[\s-]?office\b/.test(lower)) {
    return 'onsite';
  }

  return 'unknown';
}
