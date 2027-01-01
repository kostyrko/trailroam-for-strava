import { describe, expect, it } from 'vitest';
import { formatMinutes, trailCard, trailFacts } from './marked-trail-details';

describe('marked trail details', () => {
  it('formats walking time', () => {
    expect([45, 60, 200].map(formatMinutes)).toEqual(['45 min', '1 h', '3 h 20 min']);
  });

  it('leaves out what is unknown', () => {
    expect(trailFacts({ c: 'red' })).toEqual([]);
    expect(trailFacts({ c: 'red', km: 0.8, sac: 3 })).toEqual([
      ['Length', '0.8 km'],
      ['Hardest section', 'T3, demanding'],
    ]);
  });

  it('shows names from the data as text and falls back to the colour', () => {
    const card = trailCard('12', { c: 'red', name: '<img src=x>' }, '#d9262b');
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('summary')?.textContent).toBe('<img src=x>');
    expect(trailCard('12', { c: 'green', ref: '5600' }, '#16883a').querySelector('summary')?.textContent).toBe('Green trail 5600');
  });
});
