/** Colours of the trail lines and the paint of the marks. */
export const TRAIL_COLORS: Record<string, string> = {
  red: '#d9262b',
  blue: '#1d5fd1',
  green: '#16883a',
  yellow: '#f4c20d',
  black: '#1f1f1f',
  orange: '#ee7d11',
  purple: '#8a3ffc',
  brown: '#8a5a2b',
  white: '#ffffff',
  gray: '#8b8f8d',
  other: '#b0377a',
};

/** Start of the map image name. The `osmc:symbol` values follow, one a line. */
export const TRAIL_MARK_IMAGE = 'trail-mark:';

export interface TrailMark {
  /** Seen around a background with a shape. */
  surround: string;
  background: string;
  backgroundShape: string;
  shapes: { color: string; shape: string }[];
  text: string;
  textColor: string;
}

/**
 * Reads an `osmc:symbol` value: `waycolor:background:foreground:foreground2:text:textcolor`.
 * Fields at the end may be missing, and so may the second foreground.
 * See https://wiki.openstreetmap.org/wiki/Key:osmc:symbol
 */
export function parseTrailMark(symbol: string): TrailMark {
  const [way, background = '', ...rest] = symbol
    .replace(/\bgrey\b|\bgrey(?=_)/g, 'gray')
    .replace(/\b(?:dark|light)_(?=blue|green)/g, '')
    .split(':').map((field) => field.trim());
  let text = '';
  let textColor = '';
  const last = rest.at(-1) ?? '';
  // A text comes right before its colour. "blue_bar" is a shape, "blue" alone a colour.
  if (rest.length >= 2 && (last in TRAIL_COLORS || !last) && !isShape(rest.at(-2)!)) {
    textColor = rest.pop()!;
    text = rest.pop()!;
  } else if (rest.length >= 2 && /[A-Z\d]/.test(last) && !(last.replace(/^[a-z]+_/, '') in SHAPES)) {
    // Many trail numbers come without a colour.
    text = rest.pop()!;
  }
  const ground = split(background, 'white');
  return {
    // A white shape needs something darker around it.
    surround: ground.color !== 'white' ? 'white' : way in TRAIL_COLORS && way !== 'white' ? way : 'black',
    background: ground.color,
    backgroundShape: ground.shape,
    shapes: rest.filter(Boolean).map((field) => split(field, field.startsWith('shell') ? 'yellow' : way)),
    text: text.slice(0, 4),
    textColor: textColor || 'black',
  };
}

const MARK = 30;
const GAP = 3;

/** Draws the marks of the trails on one path next to each other. */
export function drawTrailMarks(symbols: string[]): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = symbols.length * (MARK + GAP) - GAP;
  canvas.height = MARK;
  const context = canvas.getContext('2d')!;
  symbols.forEach((symbol, i) => {
    context.save();
    context.translate(i * (MARK + GAP), 0);
    drawMark(context, parseTrailMark(symbol));
    context.restore();
  });
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

export function trailMarkUrl(symbol: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MARK;
  canvas.getContext('2d')!.putImageData(drawTrailMarks([symbol]), 0, 0);
  return canvas.toDataURL();
}

function drawMark(context: CanvasRenderingContext2D, mark: TrailMark): void {
  context.fillStyle = '#5b645f';
  context.fillRect(0, 0, MARK, MARK);
  // From here on, the mark is a square from 0 to 1.
  context.translate(1.5, 1.5);
  context.scale(MARK - 3, MARK - 3);
  context.beginPath();
  context.rect(0, 0, 1, 1);
  context.clip();
  const ground = paint(mark.background);
  context.fillStyle = mark.backgroundShape ? paint(mark.surround) : ground;
  context.fillRect(0, 0, 1, 1);
  context.fillStyle = context.strokeStyle = ground;
  if (mark.backgroundShape === 'round') dot(context, 0.5);
  if (mark.backgroundShape === 'circle') ring(context, 0.42);
  if (mark.backgroundShape === 'frame') {
    context.lineWidth = 0.14;
    context.strokeRect(0.07, 0.07, 0.86, 0.86);
  }
  if (!['round', 'circle', 'frame'].includes(mark.backgroundShape)) SHAPES[mark.backgroundShape]?.(context);
  for (const { color, shape } of mark.shapes) {
    context.fillStyle = context.strokeStyle = paint(color);
    (mark.text && ['white', 'yellow'].includes(color) && NUMBERED[shape] || SHAPES[shape] || SHAPES['dot'])(context);
  }
  if (mark.text === FERRATA) {
    context.fillStyle = paint(mark.textColor);
    for (const [x, y] of [[0.5, 0.28], [0.26, 0.7], [0.74, 0.7]]) {
      context.beginPath();
      context.arc(x, y, 0.13, 0, 2 * Math.PI);
      context.fill();
    }
  } else if (mark.text) {
    context.fillStyle = paint(mark.textColor);
    context.font = `bold ${mark.text.length > 2 ? 0.46 : 0.66}px sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(mark.text, 0.5, 0.54, 0.94);
  }
}

type Draw = (context: CanvasRenderingContext2D) => void;
const polygon = (...points: [number, number][]): Draw => (context) => {
  context.beginPath();
  points.forEach(([x, y]) => context.lineTo(x, y));
  context.closePath();
  context.fill();
};
const line = (width: number, ...points: [number, number][]): Draw => (context) => {
  context.beginPath();
  context.lineWidth = width;
  points.forEach(([x, y]) => context.lineTo(x, y));
  context.stroke();
};
const both = (...draws: Draw[]): Draw => (context) => draws.forEach((draw) => draw(context));
function dot(context: CanvasRenderingContext2D, radius: number): void {
  context.beginPath();
  context.arc(0.5, 0.5, radius, 0, 2 * Math.PI);
  context.fill();
}
function ring(context: CanvasRenderingContext2D, radius: number): void {
  context.beginPath();
  context.lineWidth = 0.14;
  context.arc(0.5, 0.5, radius, 0, 2 * Math.PI);
  context.stroke();
}
const arc = (y: number, radius: number, upper: boolean): Draw => (context) => {
  context.beginPath();
  context.lineWidth = 0.18;
  context.arc(0.5, y, radius, upper ? Math.PI : 0, upper ? 2 * Math.PI : Math.PI);
  context.stroke();
};

const SHAPES: Record<string, Draw> = {
  '': (context) => context.fillRect(0, 0, 1, 1),
  bar: polygon([0, 0.33], [1, 0.33], [1, 0.67], [0, 0.67]),
  stripe: polygon([0.33, 0], [0.67, 0], [0.67, 1], [0.33, 1]),
  lower: polygon([0, 0.5], [1, 0.5], [1, 1], [0, 1]),
  upper: polygon([0, 0], [1, 0], [1, 0.5], [0, 0.5]),
  left: polygon([0, 0], [0.5, 0], [0.5, 1], [0, 1]),
  right: polygon([0.5, 0], [1, 0], [1, 1], [0.5, 1]),
  // Walking paths: the lower left half is painted, the upper right half stays white.
  corner: polygon([0, 0], [1, 1], [0, 1]),
  backslash: line(0.3, [-0.1, -0.1], [1.1, 1.1]),
  slash: line(0.3, [-0.1, 1.1], [1.1, -0.1]),
  cross: both(polygon([0.4, 0.1], [0.6, 0.1], [0.6, 0.9], [0.4, 0.9]), polygon([0.1, 0.4], [0.9, 0.4], [0.9, 0.6], [0.1, 0.6])),
  x: both(line(0.2, [0.15, 0.15], [0.85, 0.85]), line(0.2, [0.15, 0.85], [0.85, 0.15])),
  double_cross: both(line(0.14, [0.5, 0.08], [0.5, 0.92]), line(0.13, [0.28, 0.3], [0.72, 0.3]), line(0.13, [0.18, 0.55], [0.82, 0.55])),
  triangle: polygon([0.5, 0.15], [0.9, 0.85], [0.1, 0.85]),
  triangle_turned: polygon([0.1, 0.15], [0.9, 0.15], [0.5, 0.85]),
  triangle_line: (context) => {
    context.beginPath();
    context.lineWidth = 0.12;
    context.moveTo(0.5, 0.2);
    context.lineTo(0.85, 0.82);
    context.lineTo(0.15, 0.82);
    context.closePath();
    context.stroke();
  },
  diamond: polygon([0.5, 0.18], [0.97, 0.5], [0.5, 0.82], [0.03, 0.5]),
  diamond_line: line(0.11, [0.5, 0.2], [0.93, 0.5], [0.5, 0.8], [0.07, 0.5], [0.5, 0.2], [0.93, 0.5]),
  rectangle: polygon([0.12, 0.25], [0.88, 0.25], [0.88, 0.75], [0.12, 0.75]),
  rectangle_line: (context) => {
    context.lineWidth = 0.1;
    context.strokeRect(0.15, 0.25, 0.7, 0.5);
  },
  dot: (context) => dot(context, 0.3),
  circle: (context) => ring(context, 0.32),
  turned_T: both(polygon([0.15, 0.62], [0.85, 0.62], [0.85, 0.85], [0.15, 0.85]), polygon([0.38, 0.15], [0.62, 0.15], [0.62, 0.65], [0.38, 0.65])),
  L: both(polygon([0.2, 0.15], [0.45, 0.15], [0.45, 0.85], [0.2, 0.85]), polygon([0.2, 0.62], [0.82, 0.62], [0.82, 0.85], [0.2, 0.85])),
  bowl: arc(0.35, 0.33, false),
  arch: arc(0.7, 0.33, true),
  fork: both(line(0.13, [0.95, 0.5], [0.45, 0.5]), line(0.13, [0.05, 0.2], [0.5, 0.5], [0.05, 0.8])),
  pointer: polygon([0.1, 0.15], [0.95, 0.5], [0.1, 0.85]),
  arrow: both(polygon([0.05, 0.4], [0.5, 0.4], [0.5, 0.6], [0.05, 0.6]), polygon([0.45, 0.18], [0.95, 0.5], [0.45, 0.82])),
  red_diamond: (context) => {
    SHAPES['diamond'](context);
    context.fillStyle = TRAIL_COLORS['red'];
    polygon([0.5, 0.33], [0.75, 0.5], [0.5, 0.67], [0.25, 0.5])(context);
  },
  // The pilgrims' scallop, as rays from one side.
  shell_modern: both(...[-60, -36, -12, 12, 36, 60].map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return line(0.08, [0.14, 0.5], [0.14 + 0.72 * Math.cos(angle), 0.5 + 0.44 * Math.sin(angle) * 1.1]);
  })),
};
SHAPES['shell'] = SHAPES['shell_modern'];

/** Alpine signs leave more room for the trail number between the two outer stripes. */
const NUMBERED: Record<string, Draw> = {
  bar: polygon([0, 0.2], [1, 0.2], [1, 0.8], [0, 0.8]),
  stripe: polygon([0.13, 0], [0.87, 0], [0.87, 1], [0.13, 1]),
};

/** Three dots mark a via ferrata. Few fonts have the sign. */
const FERRATA = '⸫';

function isShape(field: string): boolean {
  return /^(?:[a-z]+_)+[a-zA-Z]+$/.test(field) || (field in SHAPES && field.length > 1);
}

/** "blue_diamond_line" is a blue "diamond_line"; "blue" is all blue; "fork" takes the way's colour. */
function split(field: string, fallback: string): { color: string; shape: string } {
  const [first, ...rest] = field.split('_');
  return first in TRAIL_COLORS ? { color: first, shape: rest.join('_') } : { color: fallback, shape: field };
}

function paint(color: string): string {
  return TRAIL_COLORS[color] ?? '#ffffff';
}
