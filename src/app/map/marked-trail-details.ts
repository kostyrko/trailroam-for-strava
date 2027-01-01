/** What the trail data says about one marked trail. Absent fields are unknown, never zero. */
export interface MarkedTrail {
  /** Colour name. */
  c: string;
  name?: string;
  /** Who looks after the trail. */
  op?: string;
  ref?: string;
  km?: number;
  /** Climb and descent in metres, walking from the lower end. */
  up?: number;
  down?: number;
  /** Estimated walking minutes from the lower end, and back. */
  min?: number;
  back?: number;
  top?: number;
  /** Heights at even distances from the lower end. */
  prof?: number[];
  /** Hardest section on the SAC hiking scale, 1 to 6. */
  sac?: number;
  /** Percent of the trail with a hard surface. */
  paved?: number;
  /** Percent of the trail where cycling is not allowed. */
  nobike?: number;
}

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
export function trailCard(id: string, trail: MarkedTrail, color: string): HTMLDetailsElement {
  const card = element('details', 'marked-trail') as HTMLDetailsElement;
  card.style.setProperty('--trail-color', color);
  const heading = element('summary', 'marked-trail-name');
  const mark = element('span', 'marked-trail-mark');
  mark.setAttribute('aria-hidden', 'true');
  heading.append(mark, trail.name ?? `${trail.c[0].toUpperCase()}${trail.c.slice(1)} trail${trail.ref ? ` ${trail.ref}` : ''}`);
  const list = element('dl', 'marked-trail-facts');
  for (const [label, value] of trailFacts(trail)) {
    list.append(element('dt', '', label), element('dd', '', value));
  }
  const link = element('a', 'marked-trail-link', 'OpenStreetMap') as HTMLAnchorElement;
  link.href = `https://www.openstreetmap.org/relation/${encodeURIComponent(id)}`;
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
