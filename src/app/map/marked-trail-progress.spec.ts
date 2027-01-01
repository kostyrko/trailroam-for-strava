import { describe, expect, it } from 'vitest';
import { describeProgress, trailProgress } from './marked-trail-progress';

// Metres east and north of a place in the Tatras.
const at = (east: number, north: number): [number, number] =>
  [20 + east / (111_195 * Math.cos((49.25 * Math.PI) / 180)), 49.25 + north / 111_195];
const track = (...points: [number, number][]) => points.map(([x, y]) => at(x, y));
const east = (from: number, to: number, north = 0) =>
  Array.from({ length: Math.round(Math.abs(to - from) / 50) + 1 }, (_, i) => at(from + Math.sign(to - from) * i * 50, north));
const TRAIL = [track([0, 0], [1000, 0]), track([1000, 0], [2000, 0])];
const percent = (tracks: [number, number][][]) => {
  const { coveredMeters, totalMeters } = trailProgress(TRAIL, tracks);
  return Math.round((coveredMeters / totalMeters) * 100);
};

describe('trail progress', () => {
  it('measures the part that was walked', () => {
    expect(trailProgress(TRAIL, []).totalMeters).toBeCloseTo(2000, 0);
    expect(percent([east(0, 1000, 15)])).toBeGreaterThanOrEqual(50);
    expect(percent([east(0, 1000, 15)])).toBeLessThanOrEqual(53);
  });

  it('counts a part once, in either direction', () => {
    const progress = trailProgress(TRAIL, [east(0, 2000), east(2000, 0)]);
    expect(progress.coveredMeters).toBeCloseTo(progress.totalMeters);
    expect(progress.tracks).toEqual([0, 1]);
  });

  it('ignores paths that cross the trail, run beside it or end at it', () => {
    expect(percent([track([500, -300], [500, 300])])).toBe(0);
    expect(percent([east(0, 2000, 80)])).toBe(0);
    expect(percent([track([0, 0], [0, 300])])).toBe(0);
  });

  it('ignores a gap in the recording', () => {
    expect(percent([track([0, 0], [2000, 0])])).toBe(0);
  });

  it('describes the result', () => {
    expect(describeProgress({ totalMeters: 4000, coveredMeters: 0, tracks: [] }, true)).toBe('not yet');
    expect(describeProgress({ totalMeters: 4000, coveredMeters: 2480, tracks: [3] }, true)).toBe('62% (2.5 km), 1 activity');
    expect(describeProgress({ totalMeters: 4000, coveredMeters: 3950, tracks: [1, 2] }, true)).toBe('all of it, 2 activities');
    expect(describeProgress({ totalMeters: 4000, coveredMeters: 2480, tracks: [3] }, false)).toBe('2.5 km, 1 activity');
  });
});
