import { Injectable, signal } from '@angular/core';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import {
  cellRing,
  squareRing,
  tileStats,
  unvisitedArea,
  unvisitedCellsIn,
  visitedCells,
  type CoverageShape,
} from './coverage-grid';
import type { MapRouteFeature } from './mock-routes';
import { ROUTES_LAYER_ID } from './route-renderer.service';

export const COVERAGE_AREA_SOURCE_ID = 'trailroam-coverage-area';
export const COVERAGE_GRID_SOURCE_ID = 'trailroam-coverage-grid';
export const COVERAGE_SQUARE_SOURCE_ID = 'trailroam-coverage-square';
/** Above this many cells on screen, they are too small for their borders to be useful. */
const MAX_GRID_CELLS = 2500;

export interface CoverageSummary {
  shape: CoverageShape;
  visited: number;
  /** Only for squares. */
  largestSquare: number;
  largestCluster: number;
}

interface Coverage {
  summary: CoverageSummary;
  cells: Set<string>;
  area: GeoJSON.FeatureCollection;
  square: GeoJSON.FeatureCollection;
}

const polygon = (
  coordinates: [number, number][][],
  properties: GeoJSON.GeoJsonProperties = {},
): GeoJSON.Feature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Polygon', coordinates },
});
const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features,
});

/** Draws where the user has and hasn't been: covered hexagons, or explorer tiles. */
@Injectable({ providedIn: 'root' })
export class CoverageLayerService {
  readonly summary = signal<CoverageSummary | null>(null);

  private map: MapLibreMap | null = null;
  private coverage: Coverage | null = null;
  private calculatedFor: { routes: MapRouteFeature[]; shape: CoverageShape } | null = null;

  init(map: MapLibreMap): void {
    if (this.map === map) return;
    this.map = map;
    map.on('moveend', () => this.drawGrid());
  }

  /** Forgets the map. Removing the map also removes its listeners. */
  detach(): void {
    this.map = null;
  }

  show(shape: CoverageShape | null, routes: MapRouteFeature[]): void {
    if (!shape) {
      this.coverage = null;
      this.calculatedFor = null;
    } else if (this.calculatedFor?.shape !== shape || this.calculatedFor.routes !== routes) {
      this.coverage = calculate(shape, routes);
      this.calculatedFor = { shape, routes };
    }
    this.summary.set(this.coverage?.summary ?? null);
    this.draw();
  }

  /** Draws the current state again, for example after the basemap was changed. */
  draw(): void {
    const map = this.map;
    if (!map) return;
    if (!map.getSource(COVERAGE_AREA_SOURCE_ID)) {
      if (!this.coverage) return;
      this.addLayers(map);
    }
    this.setData(COVERAGE_AREA_SOURCE_ID, this.coverage?.area ?? collection([]));
    this.setData(COVERAGE_SQUARE_SOURCE_ID, this.coverage?.square ?? collection([]));
    this.drawGrid();
  }

  private drawGrid(): void {
    const map = this.map;
    if (!map?.getSource(COVERAGE_GRID_SOURCE_ID)) return;
    const coverage = this.coverage;
    if (coverage?.summary.shape !== 'hexagons') {
      this.setData(COVERAGE_GRID_SOURCE_ID, collection([]));
      return;
    }
    const bounds = map.getBounds();
    const cells = unvisitedCellsIn(
      [
        [bounds.getWest(), bounds.getSouth()],
        [bounds.getEast(), bounds.getNorth()],
      ],
      coverage.cells,
      'hexagons',
      MAX_GRID_CELLS,
    );
    this.setData(
      COVERAGE_GRID_SOURCE_ID,
      collection(cells.map((cell) => polygon([cellRing(cell, 'hexagons')]))),
    );
  }

  private setData(id: string, data: GeoJSON.FeatureCollection): void {
    (this.map?.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  }

  private addLayers(map: MapLibreMap): void {
    const source = { type: 'geojson' as const, data: collection([]), tolerance: 0 };
    map.addSource(COVERAGE_AREA_SOURCE_ID, source);
    map.addSource(COVERAGE_GRID_SOURCE_ID, source);
    map.addSource(COVERAGE_SQUARE_SOURCE_ID, source);
    // Routes stay on top of the coverage.
    const routes = `${ROUTES_LAYER_ID}-casing`;
    const before = map.getLayer(routes) ? routes : undefined;
    map.addLayer(
      {
        id: `${COVERAGE_AREA_SOURCE_ID}-fill`,
        type: 'fill',
        source: COVERAGE_AREA_SOURCE_ID,
        paint: {
          'fill-antialias': false,
          'fill-color': [
            'match', ['get', 'kind'], 'unvisited', '#23302a', 'cluster', '#185c89', '#1f6f50',
          ],
          'fill-opacity': ['match', ['get', 'kind'], 'unvisited', 0.5, 0.3],
        },
      },
      before,
    );
    map.addLayer(
      {
        id: `${COVERAGE_AREA_SOURCE_ID}-line`,
        type: 'line',
        source: COVERAGE_AREA_SOURCE_ID,
        paint: { 'line-color': '#1f6f50', 'line-opacity': 0.6, 'line-width': 1 },
      },
      before,
    );
    map.addLayer(
      {
        id: `${COVERAGE_GRID_SOURCE_ID}-line`,
        type: 'line',
        source: COVERAGE_GRID_SOURCE_ID,
        paint: { 'line-color': '#ffffff', 'line-opacity': 0.25, 'line-width': 1 },
      },
      before,
    );
    map.addLayer(
      {
        id: `${COVERAGE_SQUARE_SOURCE_ID}-line`,
        type: 'line',
        source: COVERAGE_SQUARE_SOURCE_ID,
        paint: { 'line-color': '#d15b2f', 'line-width': 3 },
      },
      before,
    );
  }
}

function calculate(shape: CoverageShape, routes: MapRouteFeature[]): Coverage {
  const cells = visitedCells(routes.map((route) => route.coordinates), shape);
  if (shape === 'hexagons') {
    return {
      summary: { shape, visited: cells.size, largestSquare: 0, largestCluster: 0 },
      cells,
      area: collection(unvisitedArea(cells).map((rings) => polygon(rings, { kind: 'unvisited' }))),
      square: collection([]),
    };
  }
  const { cluster, square } = tileStats(cells);
  return {
    summary: {
      shape,
      visited: cells.size,
      largestSquare: square?.side ?? 0,
      largestCluster: cluster.size,
    },
    cells,
    area: collection(
      [...cells].map((cell) =>
        polygon([cellRing(cell, shape)], { kind: cluster.has(cell) ? 'cluster' : 'visited' }),
      ),
    ),
    square: collection(square ? [polygon([squareRing(square)])] : []),
  };
}
