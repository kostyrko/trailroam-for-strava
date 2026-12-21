import {
  isValidCoordinate,
  calculateBounds,
  normalizeRouteCoordinates,
  simplifyCoordinates,
  simplifyCoordinatesForEditing,
  simplifyTrackForEditing,
  selectAnchorIndices,
} from './route-coordinate-utils';
import { computeRouteDistanceMeters } from '../shared/formatters/route-distance';


/** A perfectly straight ~10 m-spaced trail of the given total length in metres (at lat 50°). */
function straightLine(totalMeters: number): [number, number][] {
  const stepMeters = 10;
  const lngPerMeter = 1 / 71_600; // ~71.6 km per degree of longitude at lat 50°
  const count = Math.floor(totalMeters / stepMeters) + 1;
  return Array.from({ length: count }, (_, i) => [19.9 + i * stepMeters * lngPerMeter, 50.06]);
}

/**
 * A realistic winding trail: ~10 m-spaced points along a gentle S-curve (amplitude ~60 m,
 * wavelength ~1.5 km) — the shape decimation must not silently shorten.
 */
function windingTrail(points: number): [number, number][] {
  return Array.from({ length: points }, (_, i) => {
    const xMeters = i * 10;
    return [19.9 + xMeters / 71_600, 50.06 + Math.sin((xMeters / 1500) * 2 * Math.PI) * 0.00054];
  });
}

describe('simplifyCoordinates', () => {
  const line = (n: number): [number, number][] =>
    Array.from({ length: n }, (_, i) => [i * 0.001, 50 + i * 0.001]);

  it('should return the input unchanged when at or below the target', () => {
    const coords = line(50);
    expect(simplifyCoordinates(coords, 100)).toBe(coords);
  });

  it('should honour an explicit target and keep first and last points', () => {
    const result = simplifyCoordinates(line(5000), 100);
    expect(result.length).toBeLessThanOrEqual(101);
    expect(result[0]).toEqual([0, 50]);
    expect(result[result.length - 1]).toEqual(line(5000)[4999]);
  });
});

describe('selectAnchorIndices', () => {
  it('should return all indices for routes with fewer than 3 points', () => {
    expect(selectAnchorIndices([], 10)).toEqual([]);
    expect(selectAnchorIndices([[0, 0]], 10)).toEqual([0]);
    expect(selectAnchorIndices([[0, 0], [1, 1]], 10)).toEqual([0, 1]);
  });

  it('should collapse a straight line to its endpoints', () => {
    expect(selectAnchorIndices(straightLine(10_000), 50)).toEqual([0, 1000]);
  });

  it('should keep corner indices on an L-shaped route', () => {
    const coords: [number, number][] = [];
    for (let i = 0; i <= 100; i++) {
      coords.push([19.9 + i / 7_160, 50.06]);
    }
    for (let j = 1; j <= 100; j++) {
      coords.push([19.9 + 100 / 7_160, 50.06 + j / 11_054]);
    }
    expect(selectAnchorIndices(coords, 50)).toEqual([0, 100, 200]);
  });

  it('should keep at least as many anchors for a tighter tolerance', () => {
    const coords = windingTrail(2000);
    const coarse = selectAnchorIndices(coords, 50);
    const fine = selectAnchorIndices(coords, 1);
    expect(fine.length).toBeGreaterThanOrEqual(coarse.length);
    expect(coarse[0]).toBe(0);
    expect(coarse[coarse.length - 1]).toBe(coords.length - 1);
  });
});

describe('simplifyTrackForEditing', () => {
  it('keeps the height of each retained point when simplifying an imported route', () => {
    const coords = straightLine(63_000);
    const heights = coords.map((_, i) => i);
    const track = simplifyTrackForEditing(coords, heights);
    expect(track.elevations).toEqual([0, coords.length - 1]);
    expect(simplifyTrackForEditing(coords, [1]).elevations).toBeUndefined();
  });
});

describe('simplifyCoordinatesForEditing', () => {
  it('should return short tracks unchanged', () => {
    const coords = windingTrail(50);
    expect(simplifyCoordinatesForEditing(coords)).toBe(coords);
  });

  it('should collapse a straight route to its endpoints', () => {
    const coords = straightLine(63_000); // 6301 recorded points along a perfectly straight line
    const result = simplifyCoordinatesForEditing(coords);
    expect(result.length).toBe(2);
    expect(result[0]).toEqual(coords[0]);
    expect(result[result.length - 1]).toEqual(coords[coords.length - 1]);
  });

  it('should keep corner vertices on an L-shaped route', () => {
    // 1 km east, then 1 km north, recorded every ~10 m. Only start, corner and end matter.
    const coords: [number, number][] = [];
    for (let i = 0; i <= 100; i++) {
      coords.push([19.9 + i / 7_160, 50.06]); // ~10 m steps east at lat 50°
    }
    for (let j = 1; j <= 100; j++) {
      coords.push([19.9 + 100 / 7_160, 50.06 + j / 11_054]); // ~10 m steps north
    }
    const corner = coords[100];
    const result = simplifyCoordinatesForEditing(coords);
    expect(result.length).toBe(3);
    expect(result[1]).toEqual(corner);
    expect(computeRouteDistanceMeters(result)).toBeGreaterThanOrEqual(
      computeRouteDistanceMeters(coords) * 0.999,
    );
  });

  it('should keep the decimated length within 1% of the original', () => {
    const original = computeRouteDistanceMeters(windingTrail(5000));
    const simplified = computeRouteDistanceMeters(simplifyCoordinatesForEditing(windingTrail(5000)));
    expect(simplified).toBeGreaterThanOrEqual(original * 0.99);
    expect(simplified).toBeLessThanOrEqual(original);
  });

  it('should fall back to stride sampling above the waypoint ceiling', () => {
    // A sawtooth where every apex is a ~60 m bend: no tolerance can drop a corner, so the
    // result exceeds the ceiling and the stride fallback caps the node count.
    const coords: [number, number][] = Array.from({ length: 801 }, (_, i) => [
      19.9 + (i * 50) / 71_600,
      50.06 + (i % 2 === 0 ? -30 : 30) / 110_540,
    ]);
    const result = simplifyCoordinatesForEditing(coords);
    expect(result.length).toBeLessThanOrEqual(601);
    expect(result.length).toBeGreaterThanOrEqual(2);
  });
});

describe('isValidCoordinate', () => {
  it('should accept valid lng/lat', () => {
    expect(isValidCoordinate(19.94, 50.06)).toBe(true);
  });

  it('should accept coordinates at the extremes', () => {
    expect(isValidCoordinate(-180, -90)).toBe(true);
    expect(isValidCoordinate(180, 90)).toBe(true);
  });

  it('should reject lng below -180', () => {
    expect(isValidCoordinate(-181, 0)).toBe(false);
  });

  it('should reject lng above 180', () => {
    expect(isValidCoordinate(181, 0)).toBe(false);
  });

  it('should reject lat below -90', () => {
    expect(isValidCoordinate(0, -91)).toBe(false);
  });

  it('should reject lat above 90', () => {
    expect(isValidCoordinate(0, 91)).toBe(false);
  });

  it('should reject Infinity values', () => {
    expect(isValidCoordinate(Infinity, 0)).toBe(false);
    expect(isValidCoordinate(0, Infinity)).toBe(false);
  });

  it('should reject NaN values', () => {
    expect(isValidCoordinate(NaN, 0)).toBe(false);
    expect(isValidCoordinate(0, NaN)).toBe(false);
  });
});

describe('calculateBounds', () => {
  it('should calculate bounds from coordinates', () => {
    const coords: [number, number][] = [
      [19.94, 50.06],
      [19.96, 50.08],
      [19.95, 50.07],
    ];

    const bounds = calculateBounds(coords);

    expect(bounds).toEqual({
      west: 19.94,
      south: 50.06,
      east: 19.96,
      north: 50.08,
    });
  });

  it('should handle a single coordinate pair', () => {
    const coords: [number, number][] = [[19.94, 50.06]];

    expect(calculateBounds(coords)).toBeUndefined();
  });

  it('should handle negative coordinates', () => {
    const coords: [number, number][] = [
      [-122.42, 37.77],
      [-122.40, 37.78],
    ];

    const bounds = calculateBounds(coords);

    expect(bounds).toEqual({
      west: -122.42,
      south: 37.77,
      east: -122.40,
      north: 37.78,
    });
  });

  it('should handle crossing the prime meridian', () => {
    const coords: [number, number][] = [
      [-5, 50],
      [5, 52],
    ];

    const bounds = calculateBounds(coords);

    expect(bounds).toEqual({
      west: -5,
      south: 50,
      east: 5,
      north: 52,
    });
  });
});

describe('normalizeRouteCoordinates', () => {
  it('should return valid result with coordinates and bounds', () => {
    const raw: [number, number][] = [
      [19.94, 50.06],
      [19.95, 50.07],
      [19.96, 50.08],
    ];

    const result = normalizeRouteCoordinates(raw);

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.coordinates).toEqual(raw);
      expect(result.bounds).toEqual({ west: 19.94, south: 50.06, east: 19.96, north: 50.08 });
    }
  });

  it('should return empty_route when raw coordinates are empty', () => {
    const result = normalizeRouteCoordinates([]);

    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.reason).toBe('empty_route');
    }
  });

  it('should return invalid_coordinates when fewer than 2 valid points remain after filtering', () => {
    const raw: [number, number][] = [[19.94, 50.06]];

    const result = normalizeRouteCoordinates(raw);

    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.reason).toBe('invalid_coordinates');
    }
  });

  it('should skip invalid coordinate pairs and keep valid ones', () => {
    const raw: [number, number][] = [
      [19.94, 50.06],
      [181, 50.07],
      [19.96, 50.08],
      [0, 91],
    ];

    const result = normalizeRouteCoordinates(raw);

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.coordinates).toHaveLength(2);
      expect(result.coordinates[0]).toEqual([19.94, 50.06]);
      expect(result.coordinates[1]).toEqual([19.96, 50.08]);
    }
  });

  it('should return invalid_coordinates when all points are filtered out', () => {
    const raw: [number, number][] = [
      [181, 50.07],
      [0, 91],
    ];

    const result = normalizeRouteCoordinates(raw);

    expect(result.valid).toBe(false);
    if (!result.valid) {
      expect(result.reason).toBe('invalid_coordinates');
    }
  });

  it('should handle NaN coordinates by filtering them out', () => {
    const raw: [number, number][] = [
      [19.94, 50.06],
      [NaN, 50.07],
      [19.96, NaN],
      [19.98, 50.10],
    ];

    const result = normalizeRouteCoordinates(raw);

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.coordinates).toHaveLength(2);
    }
  });

  it('should handle Infinity coordinates by filtering them out', () => {
    const raw: [number, number][] = [
      [Infinity, 50.06],
      [19.94, 50.06],
      [19.95, 50.07],
    ];

    const result = normalizeRouteCoordinates(raw);

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.coordinates).toHaveLength(2);
      expect(result.coordinates[0]).toEqual([19.94, 50.06]);
      expect(result.coordinates[1]).toEqual([19.95, 50.07]);
    }
  });
});
