import { describe, expect, it } from 'vitest';
import { formatMinutes, trailCard, trailFacts } from './marked-trail-details';
import type { MarkedTrail } from './trail-packs';

const trail = (values: Partial<MarkedTrail>): MarkedTrail => ({ i: 12, c: 'red', t: [], ...values });

describe('marked trail details', () => {
  it('formats walking time', () => {
    expect([45, 60, 200].map(formatMinutes)).toEqual(['45 min', '1 h', '3 h 20 min']);
  });

  it('leaves out what is unknown', () => {
    expect(trailFacts(trail({}))).toEqual([]);
    expect(trailFacts(trail({ km: 0.8, sac: 3 }))).toEqual([
      ['Length', '0.8 km'],
      ['Hardest section', 'T3, demanding'],
    ]);
  });

  it('shows names from the data as text', () => {
    const card = trailCard(trail({ name: '<img src=x>' }));
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('summary')?.textContent).toBe('<img src=x>');
    expect(card.querySelector('a')?.href).toBe('https://www.openstreetmap.org/relation/12');
  });

  it('describes a trail without a name', () => {
    const title = (values: Partial<MarkedTrail>) => trailCard(trail(values)).querySelector('summary')?.textContent;
    expect(title({ c: 'green', ref: '5600' })).toBe('Green trail 5600');
    expect(title({ c: 'other' })).toBe('Trail');
  });
});
