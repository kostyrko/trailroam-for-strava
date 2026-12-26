import { TestBed } from '@angular/core/testing';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  COVERAGE_AREA_SOURCE_ID,
  COVERAGE_GRID_SOURCE_ID,
  CoverageLayerService,
} from './coverage-layer.service';
import type { MapRouteFeature } from './mock-routes';
import { ROUTES_LAYER_ID } from './route-renderer.service';

function fakeMap() {
  let sources = new Map<string, { setData: ReturnType<typeof vi.fn> }>();
  const listeners: Record<string, () => void> = {};
  return {
    listeners,
    changeBasemap: () => (sources = new Map()),
    data: (id: string) => sources.get(id)?.setData.mock.lastCall?.[0] as GeoJSON.FeatureCollection,
    getSource: (id: string) => sources.get(id),
    addSource: (id: string) => sources.set(id, { setData: vi.fn() }),
    addLayer: vi.fn(),
    getLayer: () => ({}),
    on: (event: string, listener: () => void) => (listeners[event] = listener),
    getBounds: () => ({ getWest: () => 19, getSouth: () => 50, getEast: () => 19.1, getNorth: () => 50.05 }),
  };
}

const routes = [{ activityId: 'a', coordinates: [[19.05, 50.02], [19.051, 50.021]] }] as MapRouteFeature[];

describe('CoverageLayerService', () => {
  let service: CoverageLayerService;
  let map: ReturnType<typeof fakeMap>;

  beforeEach(() => {
    service = TestBed.inject(CoverageLayerService);
    map = fakeMap();
    service.init(map as unknown as MapLibreMap);
  });

  it('adds nothing to the map until it is turned on', () => {
    service.show(null, routes);
    expect(map.addLayer).not.toHaveBeenCalled();
    expect(service.summary()).toBeNull();
  });

  it('covers unvisited hexagons, below the routes', () => {
    service.show('hexagons', routes);
    expect(map.data(COVERAGE_AREA_SOURCE_ID).features[0].properties).toEqual({ kind: 'unvisited' });
    expect(map.data(COVERAGE_GRID_SOURCE_ID).features.length).toBeGreaterThan(10);
    expect(map.addLayer.mock.calls.every(([, before]) => before === `${ROUTES_LAYER_ID}-casing`)).toBe(true);
    expect(service.summary()).toMatchObject({ shape: 'hexagons' });
  });

  it('draws again after the basemap was changed, and clears when turned off', () => {
    service.show('squares', routes);
    map.changeBasemap();
    service.draw();
    expect(map.data(COVERAGE_AREA_SOURCE_ID).features).toHaveLength(service.summary()!.visited);
    expect(map.data(COVERAGE_GRID_SOURCE_ID).features).toEqual([]);
    service.show(null, routes);
    expect(map.data(COVERAGE_AREA_SOURCE_ID).features).toEqual([]);
  });
});
