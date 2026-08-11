import { describe, it, expect } from 'vitest';
import {
  computeRouteDistanceMeters,
  computeCumulativeDistancesMeters,
} from './route-distance';

describe('computeRouteDistanceMeters', () => {
  it('returns 0 for empty input', () => {
    expect(computeRouteDistanceMeters([])).toBe(0);
  });

  it('returns 0 for a single point', () => {
    expect(computeRouteDistanceMeters([[19.9, 50.05]])).toBe(0);
  });

  it('returns 0 for two identical points', () => {
    expect(
      computeRouteDistanceMeters([
        [19.9, 50.05],
        [19.9, 50.05],
      ]),
    ).toBe(0);
  });

  it('measures a known two-point distance (Kraków main square, ~115m)', () => {
    // [lng, lat] ordering
    const d = computeRouteDistanceMeters([
      [19.9372, 50.0614],
      [19.9366, 50.0622],
    ]);
    expect(d).toBeGreaterThan(80);
    expect(d).toBeLessThan(130);
  });

  it('sums across multiple segments', () => {
    // Two ~100m segments end-to-end → ~200m total
    const d = computeRouteDistanceMeters([
      [19.9372, 50.0614],
      [19.9366, 50.0622],
      [19.9380, 50.0630],
    ]);
    expect(d).toBeGreaterThan(160);
    expect(d).toBeLessThan(260);
  });

  it('matches the last cumulative-distance entry for the same input', () => {
    const coords: [number, number][] = [
      [19.9, 50.05],
      [19.91, 50.06],
      [19.92, 50.04],
    ];
    const total = computeRouteDistanceMeters(coords);
    const cumulative = computeCumulativeDistancesMeters(coords);
    expect(cumulative[cumulative.length - 1]).toBeCloseTo(total, 6);
  });
});

describe('computeCumulativeDistancesMeters', () => {
  it('returns [] for empty input', () => {
    expect(computeCumulativeDistancesMeters([])).toEqual([]);
  });

  it('returns [0] for a single point', () => {
    expect(computeCumulativeDistancesMeters([[19.9, 50.05]])).toEqual([0]);
  });

  it('starts at 0 and grows monotonically', () => {
    const cumulative = computeCumulativeDistancesMeters([
      [19.9372, 50.0614],
      [19.9366, 50.0622],
      [19.9380, 50.0630],
    ]);
    expect(cumulative[0]).toBe(0);
    expect(cumulative.length).toBe(3);
    for (let i = 1; i < cumulative.length; i++) {
      expect(cumulative[i]).toBeGreaterThanOrEqual(cumulative[i - 1]);
    }
  });

  it('produces entries equal in length to the input', () => {
    const coords: [number, number][] = [
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
    ];
    expect(computeCumulativeDistancesMeters(coords).length).toBe(coords.length);
  });

  it('returns [0] for two identical points (zero-length segment)', () => {
    expect(
      computeCumulativeDistancesMeters([
        [19.9, 50.05],
        [19.9, 50.05],
      ]),
    ).toEqual([0, 0]);
  });
});
