import { describe, expect, it } from 'vitest';
import { isDefenseRelated } from './defenseFilter.js';

function job(overrides: { companyName?: string; title?: string; description?: string }) {
  return {
    companyName: 'Acme Corp',
    title: 'Software Engineer',
    ...overrides,
  };
}

describe('isDefenseRelated — company-name denylist', () => {
  it.each(['Raytheon', 'raytheon', 'RAYTHEON', ' Raytheon ', 'Leidos', 'Northrop Grumman'])(
    'flags any posting at a denylisted company, regardless of casing/whitespace ("%s")',
    (companyName) => {
      expect(isDefenseRelated(job({ companyName, title: 'Totally Unrelated Role' }))).toBe(true);
    },
  );

  it('does not flag a company not on the denylist, even with a similar-sounding name', () => {
    expect(isDefenseRelated(job({ companyName: 'Northrop Grummain Imposter LLC' }))).toBe(false);
  });
});

describe('isDefenseRelated — keyword heuristic over title + description', () => {
  it.each([
    ['title', { title: 'Software Engineer (Military Systems)' }],
    ['description', { description: 'Must hold an active DoD security clearance.' }],
    ['description, "classified"', { description: 'Work on classified programs.' }],
    [
      'description, "department of defense"',
      { description: 'Supports Department of Defense contracts.' },
    ],
  ])('flags a job via %s', (_label, overrides) => {
    expect(isDefenseRelated(job(overrides))).toBe(true);
  });

  it('does not flag a job with no denylisted company and no defense keywords', () => {
    expect(
      isDefenseRelated(
        job({
          companyName: 'Some Startup',
          title: 'Software Engineer',
          description: 'Build web apps for small businesses.',
        }),
      ),
    ).toBe(false);
  });

  it('accepted false positive: "security clearance" mentioned for an unrelated reason', () => {
    // Documented, accepted limitation (docs/SPEC.md §7) — this is a
    // best-effort heuristic, not a guarantee. Pinned here so the behavior
    // is a deliberate, known trade-off rather than a surprise regression:
    // building/airport security clearance has nothing to do with defense
    // work, but the phrase match can't tell the difference.
    expect(
      isDefenseRelated(
        job({
          companyName: 'Some Startup',
          title: 'Facilities Coordinator',
          description: 'Candidates must pass a building security clearance for badge access.',
        }),
      ),
    ).toBe(true);
  });
});
