import {
  cellAt,
  cellRing,
  project,
  squareRing,
  tileStats,
  unproject,
  unvisitedArea,
  unvisitedCellsIn,
  visitedCells,
} from './coverage-grid';

type Point = [number, number];
const block = (columns: number, rows: number, x = 0, y = 0) =>
  Array.from({ length: columns * rows }, (_, i) => `${x + (i % columns)},${y + Math.floor(i / columns)}`);

function inRing(ring: Point[], [x, y]: Point): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const covered = (area: Point[][][], point: Point) =>
  area.some(([outer, ...holes]) => inRing(outer, point) && !holes.some((h) => inRing(h, point)));

describe('coverage grid', () => {
  it('uses the standard zoom 14 tiles for squares', () => {
    // Kraków main square, checked with the usual slippy map formula.
    const lat = (50.0614 * Math.PI) / 180;
    const x = Math.floor(((19.9372 + 180) / 360) * 16384);
    const y = Math.floor(((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * 16384);
    expect(cellAt(project([19.9372, 50.0614]), 'squares')).toBe(`${x},${y}`);
    const back = unproject(project([19.9372, 50.0614]));
    expect(back[0]).toBeCloseTo(19.9372, 8);
    expect(back[1]).toBeCloseTo(50.0614, 8);
  });

  it('puts every point in the hexagon that is drawn around it', () => {
    for (let i = 0; i < 500; i++) {
      const point: Point = [19 + (i % 25) * 0.0037, 50 + Math.floor(i / 25) * 0.0029];
      expect(inRing(cellRing(cellAt(project(point), 'hexagons'), 'hexagons'), point)).toBe(true);
    }
  });

  it('visits the cells between two points, but not across a gap in the recording', () => {
    const [x, y] = project([19, 50]);
    const from = unproject([Math.floor(x) + 0.9, y]);
    const near = unproject([Math.floor(x) + 1.4, y]);
    const far = unproject([Math.floor(x) + 5.5, y]);
    expect(visitedCells([[from, near]], 'squares').size).toBe(2);
    expect(visitedCells([[from, far]], 'squares').size).toBe(2);
    const diagonal = visitedCells([[from, unproject([Math.floor(x) + 1.3, y])]], 'hexagons');
    expect(diagonal.has(cellAt([Math.floor(x) + 1.1, y], 'hexagons'))).toBe(true);
  });

  it('covers the world except the visited hexagons', () => {
    // A ring around one unvisited hexagon, and another hexagon far away.
    const start = project([19, 50]);
    const cells = new Set<string>();
    for (let angle = 0; angle < 360; angle += 5) {
      const a = (angle * Math.PI) / 180;
      cells.add(cellAt([start[0] + 2.5 * Math.cos(a), start[1] + 2.5 * Math.sin(a)], 'hexagons'));
    }
    cells.add(cellAt(project([10, 40]), 'hexagons'));
    const area = unvisitedArea(cells);
    expect(area.length).toBe(2);
    for (let i = 0; i < 900; i++) {
      const point: Point = [start[0] - 4.5 + (i % 30) * 0.301, start[1] - 4.5 + Math.floor(i / 30) * 0.299];
      expect(covered(area, unproject(point))).toBe(!cells.has(cellAt(point, 'hexagons')));
    }
    expect(covered(area, [10, 40])).toBe(false);
    expect(covered(area, [-70, -30])).toBe(true);
  });

  it('covers everything when nothing was visited', () => {
    const area = unvisitedArea(new Set());
    expect(area).toHaveLength(1);
    expect(covered(area, [19, 50])).toBe(true);
  });

  it('lists the unvisited cells on screen, unless there are too many', () => {
    const bounds: [Point, Point] = [[19, 50], [19.1, 50.05]];
    const visited = new Set([cellAt(project([19.05, 50.02]), 'hexagons')]);
    const cells = unvisitedCellsIn(bounds, visited, 'hexagons', 1000);
    expect(cells.length).toBeGreaterThan(10);
    expect(cells).not.toContain([...visited][0]);
    expect(unvisitedCellsIn([[0, 0], [90, 60]], visited, 'hexagons', 1000)).toEqual([]);
  });

  it('finds the largest square and the cluster', () => {
    const { square, cluster } = tileStats(new Set([...block(5, 4), ...block(3, 3, 20, 20), '6,1']));
    expect(square).toEqual({ side: 4, column: 0, row: 0 });
    // Only the inner 3 by 2 tiles have all four neighbours.
    expect([...cluster].sort()).toEqual(block(3, 2, 1, 1).sort());
    expect(squareRing(square!)).toHaveLength(5);
    expect(tileStats(new Set())).toEqual({ square: null, cluster: new Set() });
  });

  it('stays quick for a very large library', () => {
    const started = performance.now();
    tileStats(new Set(block(200, 200)));
    unvisitedArea(new Set(block(200, 200)));
    expect(performance.now() - started).toBeLessThan(5000);
  });
});
