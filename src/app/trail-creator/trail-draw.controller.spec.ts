import { TestBed } from '@angular/core/testing';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { TrailDrawController } from './trail-draw.controller';
import { TrailCreatorService } from './trail-creator.service';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { DataRefreshService } from '../shared/data-refresh.service';

/**
 * Minimal LineString-feature factory for the Terra Draw mock snapshot. Coordinates are
 * `[lng, lat]` pairs, matching the GeoJSON convention the real Terra Draw returns.
 */
function lineStringFeature(coordinates: [number, number][]) {
  return {
    type: 'Feature' as const,
    geometry: { type: 'LineString' as const, coordinates },
    properties: {},
  };
}

// Mocked Terra Draw instance state. Shared across all TerraDraw instances so the test can observe
// calls regardless of which instance the controller is currently bound to (init/teardown/re-init
// against different maps constructs multiple TerraDraw instances, but they should all report to
// the same spies for verification).
const mockStart = vi.fn();
const mockStop = vi.fn();
const mockSetMode = vi.fn();
const mockOn = vi.fn();
const mockOff = vi.fn();
const mockGetSnapshot = vi.fn().mockReturnValue([]);
const mockLineStringOptions = { pointerDistance: undefined as number | undefined };

vi.mock('terra-draw', () => {
  return {
    TerraDraw: class {
      constructor(_config: unknown) {}
      start = () => mockStart();
      stop = () => mockStop();
      setMode = (mode: string) => mockSetMode(mode);
      on = (event: string, cb: unknown) => mockOn(event, cb);
      off = (event: string, cb: unknown) => mockOff(event, cb);
      getSnapshot = () => mockGetSnapshot();
    },
    TerraDrawLineStringMode: class {
      constructor(options?: { pointerDistance?: number }) {
        mockLineStringOptions.pointerDistance = options?.pointerDistance;
      }
    },
  };
});

vi.mock('terra-draw-maplibre-gl-adapter', () => ({
  TerraDrawMapLibreGLAdapter: class {
    constructor(_config: unknown) {}
  },
}));

function makeMockMap(): MapLibreMap {
  return {} as MapLibreMap;
}

describe('TrailDrawController', () => {
  let controller: TrailDrawController;
  let trailCreatorService: TrailCreatorService;

  beforeEach(() => {
    mockStart.mockReset();
    mockStop.mockReset();
    mockSetMode.mockReset();
    mockOn.mockReset();
    mockOff.mockReset();
    mockGetSnapshot.mockReset();
    mockGetSnapshot.mockReturnValue([]);
    mockLineStringOptions.pointerDistance = undefined;

    TestBed.configureTestingModule({
      providers: [
        TrailDrawController,
        TrailCreatorService,
        {
          provide: TRAILROAM_REPOSITORIES,
          useValue: {
            plannedRoutes: { put: vi.fn(), list: vi.fn().mockResolvedValue([]) },
            activities: {},
            activityRoutes: {},
            routeGeometry: {},
            syncState: {},
            syncHistory: {},
            settings: {},
            accessState: {},
            savedPlaces: {},
            trails: {},
          },
        },
        { provide: DataRefreshService, useValue: { emitRefresh: vi.fn() } },
      ],
    });
    controller = TestBed.inject(TrailDrawController);
    trailCreatorService = TestBed.inject(TrailCreatorService);
  });

  describe('init()', () => {
    it('constructs Terra Draw against the given map (idempotent for the same map)', async () => {
      const map = makeMockMap();
      await controller.init(map);
      expect(controller.isInitialised()).toBe(true);
      expect(mockOn).toHaveBeenCalledWith('change', expect.any(Function));
      expect(mockOn).toHaveBeenCalledWith('finish', expect.any(Function));

      // Calling again with the same map is a no-op (no re-registration of listeners).
      await controller.init(map);
      expect(mockOn).toHaveBeenCalledTimes(2);
    });

    it('tears down the previous instance when initialised against a different map', async () => {
      const map1 = makeMockMap();
      const map2 = makeMockMap();
      await controller.init(map1);
      const firstOffCount = mockOff.mock.calls.length;

      await controller.init(map2);

      // The previous instance's listeners are removed via off().
      expect(mockOff.mock.calls.length).toBeGreaterThan(firstOffCount);
      expect(controller.isInitialised()).toBe(true);
    });

    it('configures the LineString mode with a small click-to-finish radius so dense points do not end the line', async () => {
      await controller.init(makeMockMap());

      // The default Terra Draw closing-point radius (40 px) finishes the line when a new waypoint
      // is clicked close to the previous one. The controller must pass a much smaller radius so
      // waypoints placed a few metres apart (e.g. every 5 m) no longer end the drawing.
      expect(mockLineStringOptions.pointerDistance).not.toBeUndefined();
      expect(mockLineStringOptions.pointerDistance!).toBeLessThan(10);
    });
  });

  describe('snapshot forwarding', () => {
    it('forwards the latest LineString coordinates to TrailCreatorService on change/finish', async () => {
      const coords: [number, number][] = [
        [19.9, 50.05],
        [19.91, 50.06],
      ];
      await controller.init(makeMockMap());

      // Simulate Terra Draw firing 'change' with a LineString now present in the snapshot.
      mockGetSnapshot.mockReturnValue([lineStringFeature(coords)]);
      const changeCb = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      changeCb();

      expect(trailCreatorService.coordinates()).toEqual(coords);
    });

    it('forwards an empty array when no LineString feature exists', async () => {
      await controller.init(makeMockMap());

      mockGetSnapshot.mockReturnValue([
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [] },
          properties: {},
        },
      ]);
      const changeCb = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      changeCb();

      expect(trailCreatorService.coordinates()).toEqual([]);
    });

    it('picks the most recent LineString when multiple exist', async () => {
      await controller.init(makeMockMap());
      const first: [number, number][] = [[0, 0]];
      const latest: [number, number][] = [
        [1, 1],
        [2, 2],
      ];
      mockGetSnapshot.mockReturnValue([lineStringFeature(first), lineStringFeature(latest)]);

      const changeCb = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      changeCb();

      expect(trailCreatorService.coordinates()).toEqual(latest);
    });

    it('also forwards on the finish event (not just change)', async () => {
      const coords: [number, number][] = [[5, 5]];
      await controller.init(makeMockMap());

      mockGetSnapshot.mockReturnValue([lineStringFeature(coords)]);
      const finishCb = mockOn.mock.calls.find((c) => c[0] === 'finish')![1] as () => void;
      finishCb();

      expect(trailCreatorService.coordinates()).toEqual(coords);
    });

    it('drops the trailing provisional "live" coordinate while the LineString is still being drawn', async () => {
      const committed: [number, number][] = [
        [19.9, 50.05],
        [19.91, 50.06],
      ];
      await controller.init(makeMockMap());

      // Terra Draw keeps a cursor-tracking "live" vertex at the end of an in-progress LineString
      // (properties.currentlyDrawing === true). It should not be forwarded to the service so the
      // point count and saved route reflect only the committed waypoints.
      mockGetSnapshot.mockReturnValue([
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [...committed, [19.92, 50.07]],
          },
          properties: { currentlyDrawing: true },
        },
      ]);
      const changeCb = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      changeCb();

      expect(trailCreatorService.coordinates()).toEqual(committed);
    });
  });

  describe('start()', () => {
    it('calls draw.start and draw.setMode with the requested mode', async () => {
      await controller.init(makeMockMap());

      controller.start('linestring');
      expect(mockStart).toHaveBeenCalledTimes(1);
      expect(mockSetMode).toHaveBeenCalledWith('linestring');
    });

    it('logs and does not throw when called before init', async () => {
      // Fresh controller with no init — should be a safe no-op, not a crash.
      expect(() => controller.start('linestring')).not.toThrow();
    });
  });

  describe('stop()', () => {
    it('calls draw.stop', async () => {
      await controller.init(makeMockMap());

      controller.stop();
      expect(mockStop).toHaveBeenCalledTimes(1);
    });

    it('is a safe no-op when not initialised', () => {
      expect(() => controller.stop()).not.toThrow();
    });
  });

  describe('teardown()', () => {
    it('removes listeners, stops draw, and clears initialised state', async () => {
      await controller.init(makeMockMap());
      expect(controller.isInitialised()).toBe(true);

      controller.teardown();

      expect(mockStop).toHaveBeenCalled();
      expect(mockOff).toHaveBeenCalledWith('change', expect.any(Function));
      expect(mockOff).toHaveBeenCalledWith('finish', expect.any(Function));
      expect(controller.isInitialised()).toBe(false);
    });

    it('is a safe no-op when not initialised', () => {
      expect(() => controller.teardown()).not.toThrow();
      expect(controller.isInitialised()).toBe(false);
    });

    it('allows re-init after teardown', async () => {
      const map = makeMockMap();
      await controller.init(map);
      controller.teardown();

      await controller.init(map);
      expect(controller.isInitialised()).toBe(true);
    });
  });
});
