import { describe, expect, it } from 'vitest';
import { distanceInMiles, nearest } from './distance.js';
import type { Coordinates } from './types.js';

const SAN_DIEGO: Coordinates = { latitude: 32.7157, longitude: -117.1611 };
const LOS_ANGELES: Coordinates = { latitude: 34.0522, longitude: -118.2437 };

describe('distanceInMiles', () => {
  it('returns 0 for identical coordinates', () => {
    expect(distanceInMiles(SAN_DIEGO, SAN_DIEGO)).toBeCloseTo(0, 5);
  });

  it('is symmetric', () => {
    expect(distanceInMiles(SAN_DIEGO, LOS_ANGELES)).toBeCloseTo(
      distanceInMiles(LOS_ANGELES, SAN_DIEGO),
      10,
    );
  });

  it('matches the known straight-line distance between San Diego and Los Angeles', () => {
    // Real-world great-circle distance is ~112 miles; allow slack for the
    // specific coordinates chosen rather than pinning an exact figure.
    const miles = distanceInMiles(SAN_DIEGO, LOS_ANGELES);
    expect(miles).toBeGreaterThan(100);
    expect(miles).toBeLessThan(125);
  });
});

describe('nearest', () => {
  it('picks the closest point and reports its distance', () => {
    const offices = [
      { name: 'LA office', ...LOS_ANGELES },
      { name: 'SD office', latitude: 32.7338, longitude: -117.1933 }, // a few miles from origin
    ];

    const result = nearest(SAN_DIEGO, offices);

    expect(result?.point.name).toBe('SD office');
    expect(result?.distanceMiles).toBeLessThan(5);
  });

  it('returns undefined for an empty list', () => {
    expect(nearest(SAN_DIEGO, [])).toBeUndefined();
  });
});
