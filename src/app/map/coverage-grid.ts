import { MAX_GAP_METERS } from './recorded-routes';

/**
 * Divides the world into equal cells on the Web Mercator map and works out which ones a set of
 * tracks has visited. Square cells are the zoom 14 map tiles that StatsHunters, VeloViewer and
 * others use, so the numbers are comparable. Hexagons have the same area.
 */
export type CoverageShape = 'hexagons' | 'squares';
type Point = [number, number];

const ZOOM = 14;
const WORLD = 2 ** ZOOM;
/** Side of a hexagon whose area is one square tile. */
const HEX_SIDE = Math.sqrt(2 / (3 * Math.sqrt(3)));
const HEX_WIDTH = Math.sqrt(3) * HEX_SIDE;
const HEX_ROW = 1.5 * HEX_SIDE;
/** Distance between checked points on a track, in tiles. Corners cut by less can be missed. */
const STEP = 0.04;
const EARTH_CIRCUMFERENCE = 40_075_017;
const MAX_LATITUDE = 85.05;

/** Position in tiles from the top left corner of the map. */
export function project([lng, lat]: Point): Point {
  const clamped = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
  const y = Math.asinh(Math.tan((clamped * Math.PI) / 180));
  return [((lng + 180) / 360) * WORLD, ((1 - y / Math.PI) / 2) * WORLD];
}

export function unproject([x, y]: Point): Point {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI;
  return [(x / WORLD) * 360 - 180, lat];
}

/** A cell as "column,row". Odd hexagon rows are shifted right by half a cell. */
export function cellAt([x, y]: Point, shape: CoverageShape): string {
  if (shape === 'squares') return `${Math.floor(x)},${Math.floor(y)}`;
  // The nearest centre is in one of the two rows around the point.
  const above = Math.floor(y / HEX_ROW);
  let best = '';
  let bestDistance = Infinity;
  for (const row of [above, above + 1]) {
    const column = Math.round(x / HEX_WIDTH - (row & 1) / 2);
    const [cx, cy] = hexCenter(column, row);
    const distance = (x - cx) ** 2 + (y - cy) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = `${column},${row}`;
    }
  }
  return best;
}

export function visitedCells(tracks: Iterable<Point[]>, shape: CoverageShape): Set<string> {
  const cells = new Set<string>();
  for (const track of tracks) {
    let previous: Point | null = null;
    for (const coordinate of track) {
      const point = project(coordinate);
      if (previous) {
        const dx = point[0] - previous[0];
        const dy = point[1] - previous[1];
        const length = Math.hypot(dx, dy);
        const tileMeters =
          (EARTH_CIRCUMFERENCE * Math.cos((coordinate[1] * Math.PI) / 180)) / WORLD;
        if (length * tileMeters <= MAX_GAP_METERS) {
          const steps = Math.floor(length / STEP);
          for (let i = 1; i <= steps; i++) {
            const t = i / (steps + 1);
            cells.add(cellAt([previous[0] + dx * t, previous[1] + dy * t], shape));
          }
        }
      }
      cells.add(cellAt(point, shape));
      previous = point;
    }
  }
  return cells;
}

function parse(cell: string): Point {
  const comma = cell.indexOf(',');
  return [Number(cell.slice(0, comma)), Number(cell.slice(comma + 1))];
}

function hexCenter(column: number, row: number): Point {
  return [(column + (row & 1) / 2) * HEX_WIDTH, row * HEX_ROW];
}

/** Corners in tiles, clockwise on screen, without repeating the first. */
function corners(cell: string, shape: CoverageShape): Point[] {
  const [column, row] = parse(cell);
  if (shape === 'squares') {
    return [[column, row], [column + 1, row], [column + 1, row + 1], [column, row + 1]];
  }
  const [x, y] = hexCenter(column, row);
  const half = HEX_WIDTH / 2;
  return [
    [x, y - HEX_SIDE],
    [x + half, y - HEX_SIDE / 2],
    [x + half, y + HEX_SIDE / 2],
    [x, y + HEX_SIDE],
    [x - half, y + HEX_SIDE / 2],
    [x - half, y - HEX_SIDE / 2],
  ];
}

export function cellRing(cell: string, shape: CoverageShape): Point[] {
  const points = corners(cell, shape).map(unproject);
  return [...points, points[0]];
}

/** Unvisited cells inside the bounds, or none when there would be too many to draw. */
export function unvisitedCellsIn(
  bounds: [Point, Point],
  visited: Set<string>,
  shape: CoverageShape,
  limit: number,
): string[] {
  const [west, bottom] = project(bounds[0]);
  const [east, top] = project(bounds[1]);
  const [width, height] = shape === 'squares' ? [1, 1] : [HEX_WIDTH, HEX_ROW];
  const firstColumn = Math.floor(west / width) - 1;
  const lastColumn = Math.ceil(east / width) + 1;
  const firstRow = Math.floor(top / height) - 1;
  const lastRow = Math.ceil(bottom / height) + 1;
  if ((lastColumn - firstColumn + 1) * (lastRow - firstRow + 1) > limit) return [];
  const cells: string[] = [];
  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      const cell = `${column},${row}`;
      if (!visited.has(cell)) cells.push(cell);
    }
  }
  return cells;
}

/**
 * Covers everything except the visited hexagons, as polygons with holes. Hexagons that touch are
 * merged into one hole, so no seams show between them. Works for hexagons only: they always share
 * whole sides, while squares can meet in a single corner.
 */
export function unvisitedArea(visited: Set<string>): Point[][][] {
  // Walk around the visited area: a side shared by two visited cells is not part of its outline.
  const sides = new Map<string, { to: string; from: Point }>();
  const key = ([x, y]: Point) =>
    `${Math.round(x / (HEX_WIDTH / 2))},${Math.round(y / (HEX_SIDE / 2))}`;
  const sideCount = new Map<string, number>();
  const all: { from: Point; fromKey: string; toKey: string; id: string }[] = [];
  for (const cell of visited) {
    const points = corners(cell, 'hexagons');
    const keys = points.map(key);
    points.forEach((from, i) => {
      const fromKey = keys[i];
      const toKey = keys[(i + 1) % 6];
      const id = fromKey < toKey ? `${fromKey}|${toKey}` : `${toKey}|${fromKey}`;
      sideCount.set(id, (sideCount.get(id) ?? 0) + 1);
      all.push({ from, fromKey, toKey, id });
    });
  }
  for (const side of all) {
    if (sideCount.get(side.id) === 1) sides.set(side.fromKey, { to: side.toKey, from: side.from });
  }

  const rings: Point[][] = [];
  while (sides.size > 0) {
    const start = sides.keys().next().value!;
    const ring: Point[] = [];
    for (let at = start; ; ) {
      const side = sides.get(at);
      if (!side) break;
      sides.delete(at);
      ring.push(side.from);
      at = side.to;
    }
    rings.push(ring);
  }

  // Outlines run clockwise on screen, and gaps inside a visited area run the other way.
  const outlines = rings.filter((ring) => signedArea(ring) > 0);
  const gaps = rings
    .filter((ring) => signedArea(ring) < 0)
    .sort((a, b) => Math.abs(signedArea(a)) - Math.abs(signedArea(b)));
  const world: Point[] = [[0, 0], [WORLD, 0], [WORLD, WORLD], [0, WORLD]];
  const polygons = [world, ...gaps].map((outer) => ({ outer, holes: [] as Point[][] }));
  for (const outline of outlines) {
    // An island inside a gap is cut out of the smallest gap around it.
    const around = polygons.slice(1).find(({ outer }) => contains(outer, outline[0]));
    (around ?? polygons[0]).holes.push(outline);
  }
  return polygons.map(({ outer, holes }) =>
    [outer, ...holes].map((ring) => {
      const points = ring.map(unproject);
      return [...points, points[0]];
    }),
  );
}

function signedArea(ring: Point[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += (x1 - ring[0][0]) * (y2 - ring[0][1]) - (x2 - ring[0][0]) * (y1 - ring[0][1]);
  }
  return sum / 2;
}

function contains(ring: Point[], [x, y]: Point): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface TileStats {
  /** Tiles whose four neighbours are visited too, in the largest connected group. */
  cluster: Set<string>;
  /** Side of the largest fully visited square, and its top left tile. */
  square: { side: number; column: number; row: number } | null;
}

export function tileStats(visited: Set<string>): TileStats {
  const neighbours = (cell: string) => {
    const [column, row] = parse(cell);
    return [`${column - 1},${row}`, `${column + 1},${row}`, `${column},${row - 1}`, `${column},${row + 1}`];
  };
  const surrounded = new Set([...visited].filter((c) => neighbours(c).every((n) => visited.has(n))));
  let cluster = new Set<string>();
  const seen = new Set<string>();
  for (const start of surrounded) {
    if (seen.has(start)) continue;
    const group = new Set([start]);
    seen.add(start);
    // A set can be extended while it is iterated.
    for (const cell of group) {
      for (const next of neighbours(cell)) {
        if (surrounded.has(next) && !seen.has(next)) {
          seen.add(next);
          group.add(next);
        }
      }
    }
    if (group.size > cluster.size) cluster = group;
  }

  // Row by row: a square ending at a tile is one larger than the smallest of its three neighbours.
  const sides = new Map<string, number>();
  let square: TileStats['square'] = null;
  const sorted = [...visited].map(parse).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  for (const [column, row] of sorted) {
    const side =
      1 +
      Math.min(
        sides.get(`${column - 1},${row}`) ?? 0,
        sides.get(`${column},${row - 1}`) ?? 0,
        sides.get(`${column - 1},${row - 1}`) ?? 0,
      );
    sides.set(`${column},${row}`, side);
    if (side > (square?.side ?? 0)) {
      square = { side, column: column - side + 1, row: row - side + 1 };
    }
  }
  return { cluster, square };
}

export function squareRing({ side, column, row }: NonNullable<TileStats['square']>): Point[] {
  const points: Point[] = [[column, row], [column + side, row], [column + side, row + side], [column, row + side]];
  return [...points, points[0]].map(unproject);
}
