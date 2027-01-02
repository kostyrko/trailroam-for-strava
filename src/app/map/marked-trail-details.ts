import type { MarkedTrail } from './trail-packs';

/** The SAC hiking scale, 1 to 6, in the words of its official description. */
const HIKING_GRADES = [
  ['easy path', 'Wide, well-made path with no danger of falling.'],
  ['mountain path', 'Clear path, steep in places. Hiking shoes help.'],
  ['demanding', 'Steep, with exposed spots. You may need your hands for balance.'],
  ['alpine', 'Exposed and faint in places. You need your hands here and there.'],
  ['demanding alpine', 'Often no path, with easy climbing. Mountain experience needed.'],
  ['difficult alpine', 'Mostly no path, with climbing and very exposed ground.'],
];

export interface TrailFact {
  label: string;
  value: string;
  /** What the value means, when it isn't plain. */
  hint?: string;
}

export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} h` : '', rest || !hours ? `${rest} min` : ''].filter(Boolean).join(' ');
}

/** The name, or the colour and number where it has none. */
export function trailName({ name, c, ref }: MarkedTrail): string {
  if (name) return name;
  const kind = c === 'other' ? 'Trail' : `${c[0].toUpperCase()}${c.slice(1)} trail`;
  return ref ? `${kind} ${ref}` : kind;
}

/** The numbers to compare trails by, walking from the lower end or back. */
export function trailStats(trail: MarkedTrail, back: boolean): { label: string; value: string }[] {
  const [climb, descent, minutes] = back ? [trail.down, trail.up, trail.back] : [trail.up, trail.down, trail.min];
  const stats: { label: string; value: string }[] = [];
  if (trail.km != null) stats.push({ label: 'Length', value: `${trail.km} km` });
  if (climb != null) stats.push({ label: 'Climb', value: `${climb} m` });
  if (descent != null) stats.push({ label: 'Descent', value: `${descent} m` });
  if (minutes != null) stats.push({ label: 'Walking', value: formatMinutes(minutes) });
  return stats;
}

/** What to know before going, for walkers and cyclists. */
export function trailFacts(trail: MarkedTrail): TrailFact[] {
  const facts: TrailFact[] = [];
  if (trail.sac) {
    const [name, hint] = HIKING_GRADES[trail.sac - 1];
    facts.push({ label: 'Hardest section', value: `T${trail.sac}, ${name}`, hint });
  }
  if (trail.nobike != null) {
    const length = trail.km != null ? `, about ${((trail.km * trail.nobike) / 100).toFixed(1)} km` : '';
    facts.push({ label: 'Cycling', value: trail.nobike >= 95 ? 'Not allowed' : `Not allowed on ${trail.nobike}%${length}` });
  } else {
    // The data holds bans only. A missing one is not a permission.
    facts.push({ label: 'Cycling', value: 'No ban known', hint: 'The map data may be incomplete. Check the signs.' });
  }
  if (trail.paved != null) {
    facts.push({
      label: 'Surface',
      value: trail.paved === 0 ? 'Unpaved' : trail.paved === 100 ? 'Paved' : `${trail.paved}% paved`,
    });
  }
  if (trail.top != null) facts.push({ label: 'Highest point', value: `${trail.top} m` });
  if (trail.op) facts.push({ label: 'Looked after by', value: trail.op });
  return facts;
}
