import { describe, expect, it } from 'vitest';
import { formatMinutes, trailFacts, trailName, trailStats } from './marked-trail-details';
import type { MarkedTrail } from './trail-packs';

const trail = (values: Partial<MarkedTrail>): MarkedTrail => ({ i: 12, c: 'red', t: [], ...values });

describe('marked trail details', () => {
  it('formats walking time', () => {
    expect([45, 60, 200].map(formatMinutes)).toEqual(['45 min', '1 h', '3 h 20 min']);
  });

  it('leaves out what is unknown, and never takes a missing ban for a permission', () => {
    expect(trailStats(trail({}), false)).toEqual([]);
    expect(trailFacts(trail({}))).toEqual([
      { label: 'Cycling', value: 'No ban known', hint: 'The map data may be incomplete. Check the signs.' },
    ]);
  });

  it('swaps climb, descent and time on the way back', () => {
    const values = (back: boolean) =>
      trailStats(trail({ km: 14.9, up: 880, down: 510, min: 350, back: 325 }), back).map(({ value }) => value);
    expect(values(false)).toEqual(['14.9 km', '880 m', '510 m', '5 h 50 min']);
    expect(values(true)).toEqual(['14.9 km', '510 m', '880 m', '5 h 25 min']);
  });

  it('explains the hiking grade and says how much is closed to bikes', () => {
    const [grade, cycling] = trailFacts(trail({ km: 14.9, sac: 4, nobike: 48 }));
    expect(grade).toMatchObject({ value: 'T4, alpine', hint: expect.stringContaining('hands') });
    expect(cycling.value).toBe('Not allowed on 48%, about 7.2 km');
    expect(trailFacts(trail({ nobike: 97 }))[0].value).toBe('Not allowed');
  });

  it('describes a trail without a name', () => {
    expect(trailName(trail({ c: 'green', ref: '5600' }))).toBe('Green trail 5600');
    expect(trailName(trail({ c: 'other' }))).toBe('Trail');
  });
});
