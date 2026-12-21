import type { RouteBounds } from '../storage/storage.models';
import { computeRouteDistanceMeters } from '../shared/formatters/route-distance';

export type NormalizedCoordinate = [number, number];

export type NormalizeRouteResult =
  | { valid: true; coordinates: NormalizedCoordinate[]; bounds: RouteBounds }
  | { valid: false; reason: 'no_route' | 'empty_route' | 'invalid_coordinates' };

export function isValidCoordinate(lng: number, lat: number): boolean {
  return (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

export function calculateBounds(coordinates: NormalizedCoordinate[]): RouteBounds | undefined {
  if (coordinates.length < 2) {
    return undefined;
  }

  let west = coordinates[0][0];
  let east = coordinates[0][0];
  let south = coordinates[0][1];
  let north = coordinates[0][1];

  for (let i = 1; i < coordinates.length; i++) {
    const [lng, lat] = coordinates[i];
    if (lng < west) west = lng;
    if (lng > east) east = lng;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }

  return { west, south, east, north };
}

const SIMPLIFIED_MIN_POINTS = 300;

/**
 * Decimates a polyline by uniform stride sampling, always keeping the last point.
 * Without {@link targetPoints} the target is at least {@link SIMPLIFIED_MIN_POINTS}
 * (rendering simplification); an explicit target is honoured as-is (e.g. the route
 * editor passes a small waypoint budget so imported tracks stay editable).
 */
export function simplifyCoordinates(
  coordinates: NormalizedCoordinate[],
  targetPoints?: number,
): NormalizedCoordinate[] {
  const target = targetPoints ?? Math.max(SIMPLIFIED_MIN_POINTS, Math.floor(coordinates.length / 2));
  if (coordinates.length <= target) { return coordinates; }
  const step = Math.max(1, Math.floor(coordinates.length / target));
  const result: NormalizedCoordinate[] = [];
  for (let i = 0; i < coordinates.length; i += step) {
    result.push(coordinates[i]);
  }
  if (result.length > 0 && result[result.length - 1] !== coordinates[coordinates.length - 1]) {
    result.push(coordinates[coordinates.length - 1]);
  }
  return result;
}

/** Floor for the editing waypoint count — shorter tracks are editable as recorded. */
const EDIT_MIN_WAYPOINTS = 60;
/** Ceiling for the editing waypoint count — keeps very long routes responsive in the editor. */
const EDIT_MAX_WAYPOINTS = 600;
/** Minimum fraction of the original route length the decimated polyline must retain. */
const EDIT_DISTANCE_TOLERANCE = 0.99;
/** Base perpendicular-deviation tolerance (metres) below which a bend is not worth a node. */
const EDIT_DP_BASE_TOLERANCE_METERS = 1.5;
/** Tolerance growth per kilometre of route length — longer routes tolerate slightly coarser bends. */
const EDIT_DP_TOLERANCE_PER_KM = 0.02;
/** Upper bound for the derived tolerance, so very long routes still keep their hairpins. */
const EDIT_DP_MAX_TOLERANCE_METERS = 8;
/** Lower bound used when the length guarantee forces the tolerance down. */
const EDIT_DP_MIN_TOLERANCE_METERS = 0.25;
/** Metres per degree of latitude; with the cos(lat) longitude scaling, close enough for deviations. */
const METERS_PER_DEGREE = 111_320;

/**
 * Perpendicular distance in metres from point {@link p} to the segment {@link a}–{@link b}, in a
 * local flat-earth approximation: longitudes are scaled by the cosine of the segment's mean
 * latitude. Accurate at the scales route editing works on; avoids a geodesy dependency.
 */
function deviationFromSegmentMeters(
  p: NormalizedCoordinate,
  a: NormalizedCoordinate,
  b: NormalizedCoordinate,
): number {
  const cosLat = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  const ax = a[0] * cosLat;
  const bx = b[0] * cosLat;
  const px = p[0] * cosLat;
  const dx = bx - ax;
  const dy = b[1] - a[1];
  const segmentLengthSq = dx * dx + dy * dy;
  if (segmentLengthSq === 0) {
    return Math.hypot(px - ax, p[1] - a[1]) * METERS_PER_DEGREE;
  }
  const cross = Math.abs((px - ax) * dy - (p[1] - a[1]) * dx);
  return (cross / Math.sqrt(segmentLengthSq)) * METERS_PER_DEGREE;
}

/**
 * Ramer–Douglas–Peucker over indices: returns the indices of coordinates that must be kept so
 * that every dropped point lies within {@link toleranceMeters} (perpendicular deviation) of the
 * simplified line. Always includes the first and last index. Straight runs collapse to their
 * endpoints while corners survive — the property both the editing simplification and the
 * zoom-dependent anchor display rely on.
 */
export function selectAnchorIndices(
  coordinates: NormalizedCoordinate[],
  toleranceMeters: number,
): number[] {
  const n = coordinates.length;
  if (n < 3) {
    return coordinates.map((_, i) => i);
  }
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    if (last - first < 2) {
      continue;
    }
    let maxDeviation = -1;
    let maxIndex = -1;
    for (let i = first + 1; i < last; i++) {
      const deviation = deviationFromSegmentMeters(coordinates[i], coordinates[first], coordinates[last]);
      if (deviation > maxDeviation) {
        maxDeviation = deviation;
        maxIndex = i;
      }
    }
    if (maxDeviation > toleranceMeters) {
      keep[maxIndex] = 1;
      stack.push([first, maxIndex], [maxIndex, last]);
    }
  }
  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) {
      indices.push(i);
    }
  }
  return indices;
}

/** Ramer–Douglas–Peucker as a coordinate list — see {@link selectAnchorIndices}. */
function douglasPeucker(
  coordinates: NormalizedCoordinate[],
  toleranceMeters: number,
): NormalizedCoordinate[] {
  return selectAnchorIndices(coordinates, toleranceMeters).map((i) => coordinates[i]);
}

/** Uniform stride sampling capped at {@link maxPoints} (+1 when the last point is off-stride). */
function sampleByStride(
  coordinates: NormalizedCoordinate[],
  maxPoints: number,
): NormalizedCoordinate[] {
  const step = Math.ceil(coordinates.length / maxPoints);
  const result: NormalizedCoordinate[] = [];
  for (let i = 0; i < coordinates.length; i += step) {
    result.push(coordinates[i]);
  }
  if (result[result.length - 1] !== coordinates[coordinates.length - 1]) {
    result.push(coordinates[coordinates.length - 1]);
  }
  return result;
}

/**
 * Prepares a recorded track for the route editor. Douglas–Peucker keeps a node at every corner
 * and collapses points that sit on straight segments, so the editor shows few meaningful
 * waypoints instead of a uniform sample of the recording. The tolerance scales gently with
 * route length; if the result loses more than {@link EDIT_DISTANCE_TOLERANCE} of the original
 * great-circle length (corner rounding), the tolerance is halved towards
 * {@link EDIT_DP_MIN_TOLERANCE_METERS} and the simplification re-run. A pathological track that
 * still exceeds {@link EDIT_MAX_WAYPOINTS} waypoints (e.g. thousands of hairpins) falls back to
 * stride sampling at that ceiling.
 */
export function simplifyCoordinatesForEditing(coordinates: NormalizedCoordinate[]): NormalizedCoordinate[] {
  if (coordinates.length <= EDIT_MIN_WAYPOINTS) {
    return coordinates;
  }
  const fullDistance = computeRouteDistanceMeters(coordinates);
  const toleranceFor = (km: number) =>
    Math.min(
      EDIT_DP_MAX_TOLERANCE_METERS,
      EDIT_DP_BASE_TOLERANCE_METERS + km * EDIT_DP_TOLERANCE_PER_KM,
    );
  let tolerance = toleranceFor(fullDistance / 1000);
  let simplified = douglasPeucker(coordinates, tolerance);
  while (
    fullDistance > 0 &&
    computeRouteDistanceMeters(simplified) < fullDistance * EDIT_DISTANCE_TOLERANCE &&
    tolerance > EDIT_DP_MIN_TOLERANCE_METERS
  ) {
    tolerance = Math.max(EDIT_DP_MIN_TOLERANCE_METERS, tolerance / 2);
    simplified = douglasPeucker(coordinates, tolerance);
  }
  if (simplified.length > EDIT_MAX_WAYPOINTS) {
    simplified = sampleByStride(coordinates, EDIT_MAX_WAYPOINTS);
  }
  return simplified;
}

/** The editor retains an ordered subset of the original points, including on looped tracks. */
export function simplifyTrackForEditing(points: NormalizedCoordinate[], heights?: number[]) {
  const coordinates = simplifyCoordinatesForEditing(points);
  if (!heights || heights.length !== points.length || !heights.every(Number.isFinite)) {
    return { coordinates, elevations: undefined };
  }
  const elevations: number[] = [];
  let next = 0;
  for (const point of coordinates) {
    const index = points.indexOf(point, next);
    if (index < 0) return { coordinates, elevations: undefined };
    elevations.push(heights[index]);
    next = index + 1;
  }
  return { coordinates, elevations };
}

export function normalizeRouteCoordinates(
  rawCoordinates: [number, number][],
): NormalizeRouteResult {
  if (rawCoordinates.length === 0) {
    return { valid: false, reason: 'empty_route' };
  }

  const validCoords: NormalizedCoordinate[] = [];

  for (const coord of rawCoordinates) {
    const [lng, lat] = coord;
    if (isValidCoordinate(lng, lat)) {
      validCoords.push([lng, lat]);
    }
  }

  if (validCoords.length < 2) {
    return { valid: false, reason: 'invalid_coordinates' };
  }

  const bounds = calculateBounds(validCoords)!;

  return { valid: true, coordinates: validCoords, bounds };
}
