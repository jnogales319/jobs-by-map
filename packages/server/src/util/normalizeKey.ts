/**
 * Shared cache/grouping-key normalization: trim + case-fold a string so
 * trivially different inputs ("San Diego, CA" / "san diego, ca") hash to the
 * same key. Previously duplicated independently across nominatim.ts's
 * cacheKey(), searchPipeline.ts's providerCacheKey(), and
 * officeGrouping.ts's normalizeCompanyKey() — three places that could
 * silently drift apart if one changed and the others didn't.
 *
 * `collapseWhitespace` is opt-in: company names observed in the wild carry
 * stray internal whitespace ("Leidos  Inc") in a way location strings
 * haven't been seen to, so it's parameterized rather than applied
 * unconditionally to every caller.
 */
export function normalizeKey(value: string, { collapseWhitespace = false } = {}): string {
  const trimmed = value.trim();
  const whitespaceNormalized = collapseWhitespace ? trimmed.replace(/\s+/g, ' ') : trimmed;
  return whitespaceNormalized.toLowerCase();
}
