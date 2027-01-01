import type { PMTiles } from 'pmtiles';
import type { MarkedTrail } from './trail-packs';

type Position = [number, number];
const ZOOM = 12;

/** The whole course of a trail, put together from the tiles that hold it. */
export async function trailLines(tiles: PMTiles, index: number, trail: MarkedTrail): Promise<Position[][]> {
  const [{ VectorTile }, { default: Pbf }] = await Promise.all([import('@mapbox/vector-tile'), import('pbf')]);
  const lines = await Promise.all(tileList(trail.t).map(async ([x, y]) => {
    const tile = await tiles.getZxy(ZOOM, x, y);
    const layer = tile && new VectorTile(new Pbf(tile.data)).layers['trails'];
    const found: Position[][] = [];
    for (let i = 0; layer && i < layer.length; i++) {
      const feature = layer.feature(i);
      if (!String(feature.properties['r']).includes(`|${index}|`)) continue;
      for (const ring of feature.loadGeometry()) {
        for (const part of clipLine(ring.map((point): Position => [point.x, point.y]), layer.extent)) {
          found.push(part.map((point) => toLngLat(point, x, y, layer.extent)));
        }
      }
    }
    return found;
  }));
  return lines.flat();
}

export function tileList(steps: number[]): Position[] {
  const tiles: Position[] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i + 1 < steps.length; i += 2) {
    x += steps[i];
    y += steps[i + 1];
    tiles.push([x, y]);
  }
  return tiles;
}

/** Cuts a line at the tile's edge. Tiles overlap a little, and no part may count twice. */
export function clipLine(line: Position[], extent: number): Position[][] {
  const parts: Position[][] = [];
  let current: Position[] = [];
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const [dx, dy] = [line[i][0] - ax, line[i][1] - ay];
    let from = 0;
    let to = 1;
    for (const [start, step] of [[ax, dx], [ay, dy]]) {
      if (!step) {
        if (start < 0 || start > extent) to = -1;
        continue;
      }
      const [enter, leave] = [(0 - start) / step, (extent - start) / step].sort((a, b) => a - b);
      from = Math.max(from, enter);
      to = Math.min(to, leave);
    }
    if (from < to) {
      if (!current.length) current.push([ax + dx * from, ay + dy * from]);
      current.push([ax + dx * to, ay + dy * to]);
    }
    if ((from >= to || to < 1) && current.length) {
      parts.push(current);
      current = [];
    }
  }
  if (current.length) parts.push(current);
  return parts;
}

function toLngLat([px, py]: Position, x: number, y: number, extent: number): Position {
  const size = 2 ** ZOOM;
  const north = Math.PI * (1 - (2 * (y + py / extent)) / size);
  return [((x + px / extent) / size) * 360 - 180, (Math.atan(Math.sinh(north)) * 180) / Math.PI];
}
