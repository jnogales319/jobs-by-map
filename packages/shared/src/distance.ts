import type { Coordinates } from './types.js';

const EARTH_RADIUS_MILES = 3958.8;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle distance between two coordinates, in miles, via the haversine
 * formula. Note: provider-supplied coordinates are area-centroid precision at
 * best (docs/SPEC.md §3.1a) — this function is exact, the *inputs* aren't.
 */
export function distanceInMiles(a: Coordinates, b: Coordinates): number {
  const dLat = toRadians(b.latitude - a.latitude);
  const dLon = toRadians(b.longitude - a.longitude);

  const lat1 = toRadians(a.latitude);
  const lat2 = toRadians(b.latitude);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);

  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));

  return EARTH_RADIUS_MILES * c;
}

/**
 * Of a set of coordinates, the one nearest to `origin`, paired with its
 * distance in miles. Used to pick a company's nearest qualifying office (§3).
 */
export function nearest<T extends Coordinates>(
  origin: Coordinates,
  points: readonly T[],
): { point: T; distanceMiles: number } | undefined {
  let best: { point: T; distanceMiles: number } | undefined;

  for (const point of points) {
    const distanceMiles = distanceInMiles(origin, point);
    if (!best || distanceMiles < best.distanceMiles) {
      best = { point, distanceMiles };
    }
  }

  return best;
}
