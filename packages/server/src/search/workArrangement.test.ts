import { describe, expect, it } from 'vitest';
import { detectWorkArrangement } from './workArrangement.js';

describe('detectWorkArrangement', () => {
  it('detects hybrid', () => {
    expect(detectWorkArrangement('Hybrid Software Engineer role, 3 days onsite')).toBe('hybrid');
  });

  it('detects remote', () => {
    expect(detectWorkArrangement('This is a fully remote position based in the US')).toBe('remote');
  });

  it('detects onsite', () => {
    expect(detectWorkArrangement('This role is on-site at our San Diego campus')).toBe('onsite');
  });

  it('prefers hybrid over remote when both words appear', () => {
    expect(detectWorkArrangement('Hybrid role with some remote flexibility')).toBe('hybrid');
  });

  it('defaults to unknown when the text gives no signal', () => {
    expect(detectWorkArrangement('Software Engineer II - Test Solutions Center')).toBe('unknown');
  });

  it('does not false-positive on substrings like "remotely" or "offsite"', () => {
    // word-boundary check: these contain the substrings but aren't the words
    expect(detectWorkArrangement('Manages offsite inventory remotely-controlled systems')).toBe(
      'unknown',
    );
  });
});
