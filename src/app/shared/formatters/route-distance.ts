import { haversineMeters } from './geo-distance';

/**
 * Total great-circle length of a polyline, in metres. Returns 0 for fewer than two points.
 *
 * Coordinates are `[longitude, latitude]` pairs in decimal degrees — the convention used by
 * {@link PlannedRouteRecord.coordinates}, {@link ActivityRouteRecord.simplifiedCoordinates},
 * MapLibre, and GeoJSON. Internally delegates to {@link haversineMeters} (which takes
 * `{latitude, longitude}`) so the haversine formula stays in one place.
 */
export function computeRouteDistanceMeters(coordinates: [number, number][]): number {
  if (coordinates.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coordinates.length; i++) {
    total += haversineMeters(
      { longitude: coordinates[i - 1][0], latitude: coordinates[i - 1][1] },
      { longitude: coordinates[i][0], latitude: coordinates[i][1] },
    );
  }
  return total;
}

/**
 * Cumulative distance from the start at each vertex, in metres. Index 0 is always 0.
 *
 * Same coordinate convention as {@link computeRouteDistanceMeters}. For fewer than two points
 * returns `[0]` (one vertex) or `[]` (no vertices) so the result always aligns 1:1 with the input.
 */
export function computeCumulativeDistancesMeters(coordinates: [number, number][]): number[] {
  if (coordinates.length === 0) return [];
  const cumulative: number[] = [0];
  for (let i = 1; i < coordinates.length; i++) {
    cumulative.push(
      cumulative[i - 1] +
        haversineMeters(
          { longitude: coordinates[i - 1][0], latitude: coordinates[i - 1][1] },
          { longitude: coordinates[i][0], latitude: coordinates[i][1] },
        ),
    );
  }
  return cumulative;
}
