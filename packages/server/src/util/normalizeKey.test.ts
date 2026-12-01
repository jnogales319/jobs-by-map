import { describe, expect, it } from 'vitest';
import { normalizeKey } from './normalizeKey.js';

describe('normalizeKey', () => {
  it('trims and case-folds', () => {
    expect(normalizeKey('  San Diego, CA  ')).toBe('san diego, ca');
  });

  it('does not collapse internal whitespace by default', () => {
    expect(normalizeKey('San  Diego, CA')).toBe('san  diego, ca');
  });

  it('collapses internal whitespace when asked', () => {
    expect(normalizeKey('  Leidos   Inc  ', { collapseWhitespace: true })).toBe('leidos inc');
  });

  it('produces the same key for trivially different inputs', () => {
    expect(normalizeKey('San Diego, CA')).toBe(normalizeKey('  san diego, ca  '));
    expect(normalizeKey('Leidos', { collapseWhitespace: true })).toBe(
      normalizeKey('  LEIDOS  ', { collapseWhitespace: true }),
    );
  });
});
