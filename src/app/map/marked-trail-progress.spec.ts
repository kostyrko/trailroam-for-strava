import { describe, expect, it } from 'vitest';
import { summarizeProgress, trailProgress } from './marked-trail-progress';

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
    const library = { tracks: 5, missing: 0 };
    const done = (coveredMeters: number, tracks: number[], isWhole = true) =>
      summarizeProgress({ totalMeters: 4000, coveredMeters, tracks }, isWhole, library);
    expect(done(0, [])).toEqual({ text: 'None recorded on this trail', share: 0 });
    expect(done(2480, [3])).toEqual({ text: '62% done', detail: '2.5 km in 1 activity', share: 0.62 });
    expect(done(3950, [1, 2])).toEqual({ text: 'All of it done', detail: 'in 2 activities', share: 1 });
    expect(done(2480, [3], false)).toEqual({ text: '2.5 km done', detail: 'in 1 activity' });
  });

  it('says when something could not be compared', () => {
    const none = { totalMeters: 4000, coveredMeters: 0, tracks: [] };
    expect(summarizeProgress(none, true, { tracks: 5, missing: 12 }))
      .toEqual({ text: 'None recorded on this trail', detail: '12 activities without a GPS track not checked', share: 0 });
    expect(summarizeProgress(none, true, { tracks: 0, missing: 0 })).toEqual({ text: 'No GPS tracks in your library yet' });
    expect(summarizeProgress({ ...none, totalMeters: 0 }, true, { tracks: 5, missing: 0 })).toEqual({ text: 'Could not be compared' });
  });
});
