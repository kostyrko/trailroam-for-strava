import { TRAIL_COLORS, trailMarkUrl } from './trail-mark';
import type { MarkedTrail } from './trail-packs';

const SAC_LABELS = ['easy path', 'mountain path', 'demanding', 'alpine', 'demanding alpine', 'difficult alpine'];
const SVG = 'http://www.w3.org/2000/svg';

export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours} h` : '', rest || !hours ? `${rest} min` : ''].filter(Boolean).join(' ');
}

/** Lines of plain text, in the order they are shown. */
export function trailFacts(trail: MarkedTrail): [label: string, value: string][] {
  const facts: [string, string][] = [];
  if (trail.km != null) facts.push(['Length', `${trail.km} km`]);
  if (trail.up != null && trail.down != null) {
    facts.push(['Climb', `↑ ${trail.up} m   ↓ ${trail.down} m`]);
  }
  if (trail.min != null && trail.back != null) {
    facts.push(['Walking time', `about ${formatMinutes(trail.min)}`], ['Way back', `about ${formatMinutes(trail.back)}`]);
  }
  if (trail.top != null) facts.push(['Highest point', `${trail.top} m`]);
  if (trail.sac) facts.push(['Hardest section', `T${trail.sac}, ${SAC_LABELS[trail.sac - 1]}`]);
  if (trail.paved != null) facts.push(['Paved', trail.paved ? `${trail.paved}%` : 'no']);
  if (trail.nobike != null) {
    facts.push(['Cycling', trail.nobike >= 95 ? 'not allowed' : `not allowed on ${trail.nobike}%`]);
  }
  if (trail.op) facts.push(['Looked after by', trail.op]);
  return facts;
}

/** One trail in the popup. Everything from the data goes in as text, never as HTML. */
export function trailCard(trail: MarkedTrail): HTMLDetailsElement {
  const card = element('details', 'marked-trail') as HTMLDetailsElement;
  card.style.setProperty('--trail-color', TRAIL_COLORS[trail.c] ?? TRAIL_COLORS['other']);
  const heading = element('summary', 'marked-trail-name');
  if (trail.m) {
    const mark = element('img', 'marked-trail-mark') as HTMLImageElement;
    mark.src = trailMarkUrl(trail.m);
    mark.alt = '';
    heading.append(mark);
  }
  heading.append(trailName(trail));
  const list = element('dl', 'marked-trail-facts');
  for (const [label, value] of trailFacts(trail)) {
    list.append(element('dt', '', label), element('dd', '', value));
  }
  const link = element('a', 'marked-trail-link', 'OpenStreetMap') as HTMLAnchorElement;
  link.href = `https://www.openstreetmap.org/relation/${trail.i}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  card.append(heading);
  if (trail.prof && trail.prof.length > 2) card.append(profile(trail.prof));
  card.append(list, link);
  return card;
}

/** Puts a fact above the others. Its value can be filled in later. */
export function addFact(card: HTMLElement, label: string, value: string): HTMLElement {
  const text = element('dd', 'marked-trail-progress', value);
  card.querySelector('dl')?.prepend(element('dt', 'marked-trail-progress', label), text);
  return text;
}

function trailName({ name, c, ref }: MarkedTrail): string {
  if (name) return name;
  const kind = c === 'other' ? 'Trail' : `${c[0].toUpperCase()}${c.slice(1)} trail`;
  return ref ? `${kind} ${ref}` : kind;
}

function profile(heights: number[]): SVGElement {
  const low = Math.min(...heights);
  // At least 100 m of scale, so a flat trail looks flat.
  const range = Math.max(Math.max(...heights) - low, 100);
  const points = heights.map((height, i) =>
    `${((i / (heights.length - 1)) * 240).toFixed(1)},${(42 - ((height - low) / range) * 38).toFixed(1)}`);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 240 46');
  svg.setAttribute('class', 'marked-trail-profile');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Elevation from ${heights[0]} m to ${heights[heights.length - 1]} m`);
  const area = document.createElementNS(SVG, 'polygon');
  area.setAttribute('points', `0,46 ${points.join(' ')} 240,46`);
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('points', points.join(' '));
  svg.append(area, line);
  return svg;
}

function element(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}
