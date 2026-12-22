import { TestBed } from '@angular/core/testing';
import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  TrailDrawController,
  mergeAnchorCoordinates,
  enforceAnchorScreenSpacing,
} from './trail-draw.controller';
import { TrailCreatorService } from './trail-creator.service';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { DataRefreshService } from '../shared/data-refresh.service';
import { RoutingError } from './routing/routing.models';
import { RoutingService } from './routing/routing.service';
import { ToastService } from '../shared/toast.service';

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
const mockUndo = vi.fn();
const mockClear = vi.fn();
const mockAddFeatures = vi.fn();
const mockSelectFeature = vi.fn();
const mockUpdateFeatureGeometry = vi.fn();
const mockLineStringOnKeyUp = vi.fn();
const mockLineStringOptions = {
  pointerDistance: undefined as number | undefined,
  keyEvents: undefined as { finish?: string; cancel?: string | null } | undefined,
};
// Captures the config object passed to the TerraDraw constructor so the undoRedo option can be
// asserted. Reset in beforeEach.
const terraDrawConfigs: unknown[] = [];

vi.mock('terra-draw', () => {
  return {
    TerraDraw: class {
      constructor(config: unknown) {
        terraDrawConfigs.push(config);
      }
      start = () => mockStart();
      stop = () => mockStop();
      setMode = (mode: string) => mockSetMode(mode);
      on = (event: string, cb: unknown) => mockOn(event, cb);
      off = (event: string, cb: unknown) => mockOff(event, cb);
      getSnapshot = () => mockGetSnapshot();
      undo = () => mockUndo();
      clear = () => mockClear();
      addFeatures = (features: unknown) => mockAddFeatures(features);
      selectFeature = (id: unknown) => mockSelectFeature(id);
      updateFeatureGeometry = (id: unknown, geometry: unknown) =>
        mockUpdateFeatureGeometry(id, geometry);
    },
    TerraDrawLineStringMode: class {
      constructor(options?: {
        pointerDistance?: number;
        keyEvents?: { finish?: string; cancel?: string | null };
      }) {
        mockLineStringOptions.pointerDistance = options?.pointerDistance;
        mockLineStringOptions.keyEvents = options?.keyEvents;
      }
      onKeyUp = (event: unknown) => mockLineStringOnKeyUp(event);
    },
    TerraDrawSelectMode: class {
      constructor(options?: unknown) {
        void options;
      }
    },
    TerraDrawModeUndoRedo: class {},
  };
});

vi.mock('terra-draw-maplibre-gl-adapter', () => ({
  TerraDrawMapLibreGLAdapter: class {
    constructor(_config: unknown) {}
  },
}));

function makeMockMap(): MapLibreMap {
  return {
    on: vi.fn(),
    off: vi.fn(),
    getSource: vi.fn(),
    addSource: vi.fn(),
    getLayer: vi.fn(),
    addLayer: vi.fn(),
    removeLayer: vi.fn(),
    removeSource: vi.fn(),
    doubleClickZoom: { enable: vi.fn(), disable: vi.fn() },
  } as unknown as MapLibreMap;
}

/**
 * Mock map whose projection is scaleable: `setPixelsPerDegree` simulates zooming (more px per
 * degree = zoomed in). Center is at (0, 0). The controller converts 100 px of longitude into a
 * metres-per-pixel figure, driving the anchor tolerance in tests.
 */
function makeProjectedMockMap() {
  let pixelsPerDegree = 100_000;
  const map = {
    on: vi.fn(),
    off: vi.fn(),
    doubleClickZoom: { enable: vi.fn(), disable: vi.fn() },
    getCenter: () => ({ lng: 0, lat: 0 }),
    project: (c: { lng: number; lat: number }) => ({
      x: c.lng * pixelsPerDegree,
      y: c.lat * pixelsPerDegree,
    }),
    unproject: (p: [number, number]) => ({
      lng: p[0] / pixelsPerDegree,
      lat: p[1] / pixelsPerDegree,
    }),
    setPixelsPerDegree: (value: number) => {
      pixelsPerDegree = value;
    },
  };
  return { map: map as unknown as MapLibreMap, control: map };
}

describe('TrailDrawController', () => {
  let controller: TrailDrawController;
  let trailCreatorService: TrailCreatorService;
  let routeSegment: ReturnType<typeof vi.fn>;
  let showToast: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    routeSegment = vi
      .fn()
      .mockImplementation(async (from: [number, number], to: [number, number]) => ({
        coordinates: [from, to],
        distanceMeters: 1,
      }));
    showToast = vi.fn();
    mockStart.mockReset();
    mockStop.mockReset();
    mockSetMode.mockReset();
    mockOn.mockReset();
    mockOff.mockReset();
    mockGetSnapshot.mockReset();
    mockGetSnapshot.mockReturnValue([]);
    mockUndo.mockReset();
    mockClear.mockReset();
    mockAddFeatures.mockReset();
    mockSelectFeature.mockReset();
    mockUpdateFeatureGeometry.mockReset();
    mockLineStringOnKeyUp.mockReset();
    mockLineStringOptions.pointerDistance = undefined;
    mockLineStringOptions.keyEvents = undefined;
    terraDrawConfigs.length = 0;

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
        { provide: RoutingService, useValue: { routeSegment } },
        { provide: ToastService, useValue: { show: showToast } },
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
      expect(mockOn).toHaveBeenCalledWith('history', expect.any(Function));

      // Calling again with the same map is a no-op (no re-registration of listeners).
      await controller.init(map);
      expect(mockOn).toHaveBeenCalledTimes(3);
    });

    it('enables mode-level undo so the controller can pop the last waypoint', async () => {
      await controller.init(makeMockMap());

      const config = terraDrawConfigs[0] as { undoRedo?: { modeLevel?: unknown } };
      expect(config.undoRedo).toBeDefined();
      expect(config.undoRedo!.modeLevel).toBeDefined();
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

    it('wires Enter as the LineString finish key while leaving Escape to the host', async () => {
      await controller.init(makeMockMap());

      // The host owns the keyboard (the map canvas never has focus, so Terra Draw's canvas-bound key
      // events never fire). The controller must recognise Enter so finish() can close the current
      // line, and must NOT claim Escape — MapPage handles cancel-the-creator itself.
      expect(mockLineStringOptions.keyEvents).toEqual({ finish: 'Enter', cancel: null });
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

    it('merges multiple LineString segments into one continuous route in draw order', async () => {
      await controller.init(makeMockMap());
      const first: [number, number][] = [
        [0, 0],
        [1, 1],
      ];
      const second: [number, number][] = [
        [2, 2],
        [3, 3],
      ];
      mockGetSnapshot.mockReturnValue([lineStringFeature(first), lineStringFeature(second)]);

      const changeCb = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      changeCb();

      // Every drawn segment becomes part of the single route — not just the last one.
      expect(trailCreatorService.coordinates()).toEqual([...first, ...second]);
    });

    it('strips the live cursor point only from the in-progress segment, keeping finished segments intact', async () => {
      await controller.init(makeMockMap());
      const finished: [number, number][] = [
        [0, 0],
        [1, 1],
      ];
      const inProgress: [number, number][] = [
        [2, 2],
        [3, 3],
        [4, 4], // trailing "live" cursor point while this segment is being drawn
      ];
      mockGetSnapshot.mockReturnValue([
        lineStringFeature(finished),
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: inProgress },
          properties: { currentlyDrawing: true },
        },
      ]);

      const changeCb = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      changeCb();

      // Finished segment keeps all its points; only the in-progress segment drops its live point.
      expect(trailCreatorService.coordinates()).toEqual([...finished, [2, 2], [3, 3]]);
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

    it('routes each committed segment into a separate MapLibre preview without mutating Terra Draw', async () => {
      const map = makeMockMap();
      const setData = vi.fn();
      (map.getSource as ReturnType<typeof vi.fn>).mockReturnValue({ setData });
      routeSegment.mockResolvedValue({
        coordinates: [
          [0, 0],
          [0.5, 0.25],
          [1, 1],
        ],
        elevations: [100, 110, 120],
        distanceMeters: 2,
      });
      await controller.init(map);
      mockGetSnapshot.mockReturnValue([
        {
          ...lineStringFeature([
            [0, 0],
            [1, 1],
            [2, 2],
          ]),
          properties: { currentlyDrawing: true },
        },
      ]);

      const changeCb = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      changeCb();
      await Promise.resolve();
      await Promise.resolve();

      expect(routeSegment).toHaveBeenCalledWith([0, 0], [1, 1], 'trekking', expect.any(Object));
      expect(mockUpdateFeatureGeometry).not.toHaveBeenCalled();
      expect(trailCreatorService.coordinates()).toEqual([
        [0, 0],
        [0.5, 0.25],
        [1, 1],
      ]);
      expect(trailCreatorService.waypoints()).toEqual([
        [0, 0],
        [1, 1],
      ]);
      expect(setData).toHaveBeenCalledWith(expect.objectContaining({ type: 'FeatureCollection' }));
    });

    it('extends the last snapped point without straightening the route when switching modes', async () => {
      await controller.init(makeMockMap());
      const change = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      const path: [number, number][] = [[0, 0], [1, 2], [2, 1]];
      routeSegment.mockResolvedValueOnce({coordinates: path});
      const clicks: [number, number][] = [[0, 0], [2, 0.9]];
      mockGetSnapshot.mockReturnValue([lineStringFeature(clicks)]);
      change();
      await Promise.resolve();
      controller.setRoutingEnabled(false);
      expect(trailCreatorService.coordinates()).toEqual(path);
      mockGetSnapshot.mockReturnValue([lineStringFeature([...clicks, [1, 1]])]);
      change();
      expect(trailCreatorService.coordinates()).toEqual([...path, [1, 1]]);
      expect(trailCreatorService.routePoints()).toEqual([[0, 0], [2, 1], [1, 1]]);
      expect(trailCreatorService.hasFallback()).toBe(false);
      expect(routeSegment).toHaveBeenCalledTimes(1);

      controller.setRoutingEnabled(true);
      mockGetSnapshot.mockReturnValue([lineStringFeature([...clicks, [1, 1], [1, 3]])]);
      change();
      await Promise.resolve();
      expect(routeSegment).toHaveBeenCalledTimes(2);
      expect(trailCreatorService.coordinates()).toEqual([...path, [1, 1], [1, 3]]);
    });

    it('keeps prior segments pending across rapid clicks and cancels only undone segments', async () => {
      await controller.init(makeMockMap());
      const change = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      routeSegment.mockResolvedValueOnce({coordinates: [[0, 0], [0.2, 0.3], [1, 1]]});
      mockGetSnapshot.mockReturnValue([lineStringFeature([[0, 0], [1, 1]])]);
      change();
      mockGetSnapshot.mockReturnValue([lineStringFeature([[0, 0], [1, 1], [2, 2]])]);
      change();
      expect(trailCreatorService.routingPendingSegments()).toBe(2);
      mockGetSnapshot.mockReturnValue([lineStringFeature([[0, 0], [1, 1]])]);
      change();
      expect(trailCreatorService.routingPendingSegments()).toBe(1);
      expect(routeSegment.mock.calls[0][3].signal.aborted).toBe(false);
      expect(routeSegment.mock.calls[1][3].signal.aborted).toBe(true);
      await Promise.resolve();
      expect(trailCreatorService.coordinates()).toEqual([[0, 0], [0.2, 0.3], [1, 1]]);
      expect(trailCreatorService.routingPendingSegments()).toBe(0);
    });

    it('keeps a straight fallback and notifies the user when routing fails', async () => {
      routeSegment.mockRejectedValue(new Error('offline'));
      await controller.init(makeMockMap());
      mockGetSnapshot.mockReturnValue([
        {
          ...lineStringFeature([
            [0, 0],
            [1, 1],
            [2, 2],
          ]),
          properties: { currentlyDrawing: true },
        },
      ]);

      const changeCb = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      changeCb();
      await Promise.resolve();
      await Promise.resolve();

      expect(trailCreatorService.coordinates()).toEqual([
        [0, 0],
        [1, 1],
      ]);
      expect(trailCreatorService.waypoints()).toEqual([]);
      expect(trailCreatorService.routePoints()).toEqual([
        [0, 0],
        [1, 1],
      ]);
      expect(showToast).toHaveBeenCalledWith(
        expect.stringContaining('Points kept with a straight line'), 6000,
      );
    });

    it('rebuilds the preview from cached segments after undo replays Terra Draw straight geometry', async () => {
      const map = makeMockMap();
      const setData = vi.fn();
      (map.getSource as ReturnType<typeof vi.fn>).mockReturnValue({ setData });
      await controller.init(map);
      const changeCb = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      mockGetSnapshot.mockReturnValue([
        {
          ...lineStringFeature([
            [0, 0],
            [1, 1],
            [2, 2],
          ]),
          properties: { currentlyDrawing: true },
        },
      ]);
      changeCb();
      await Promise.resolve();
      await Promise.resolve();

      mockGetSnapshot.mockReturnValue([
        {
          ...lineStringFeature([
            [0, 0],
            [1, 1],
          ]),
          properties: { currentlyDrawing: true },
        },
      ]);
      changeCb();

      expect(trailCreatorService.coordinates()).toEqual([[0, 0]]);
      expect(setData).toHaveBeenLastCalledWith(expect.objectContaining({ features: [] }));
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

  describe('undo()', () => {
    it('delegates to Terra Draw while a line is being drawn (last waypoint)', async () => {
      await controller.init(makeMockMap());
      mockGetSnapshot.mockReturnValue([
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [0, 0],
              [1, 1],
            ],
          },
          properties: { currentlyDrawing: true },
        },
      ]);

      controller.undo();
      expect(mockUndo).toHaveBeenCalledTimes(1);
      expect(mockUpdateFeatureGeometry).not.toHaveBeenCalled();
    });

    it('drops the last coordinate of a finished line so undo works after drawing ends', async () => {
      await controller.init(makeMockMap());
      mockGetSnapshot.mockReturnValue([
        {
          id: 'line-1',
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [0, 0],
              [1, 1],
              [2, 2],
            ],
          },
          properties: {},
        },
      ]);

      controller.undo();
      expect(mockUpdateFeatureGeometry).toHaveBeenCalledWith('line-1', {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [1, 1],
        ],
      });
      expect(mockUndo).not.toHaveBeenCalled();
    });

    it('clears the line when undoing a finished line down to a single point', async () => {
      await controller.init(makeMockMap());
      mockGetSnapshot.mockReturnValue([
        {
          id: 'line-1',
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [0, 0],
              [1, 1],
            ],
          },
          properties: {},
        },
      ]);

      controller.undo();
      expect(mockClear).toHaveBeenCalledTimes(1);
      expect(mockUpdateFeatureGeometry).not.toHaveBeenCalled();
    });

    it('is a safe no-op when not initialised', () => {
      expect(() => controller.undo()).not.toThrow();
      expect(mockUndo).not.toHaveBeenCalled();
      expect(mockUpdateFeatureGeometry).not.toHaveBeenCalled();
    });
  });

  describe('clear()', () => {
    it('clears the Terra Draw store and returns to linestring drawing mode', async () => {
      await controller.init(makeMockMap());

      controller.clear();
      expect(mockClear).toHaveBeenCalledTimes(1);
      expect(mockSetMode).toHaveBeenCalledWith('linestring');
    });

    it('is a safe no-op when not initialised', () => {
      expect(() => controller.clear()).not.toThrow();
      expect(mockClear).not.toHaveBeenCalled();
    });
  });

  describe('finish()', () => {
    it('finishes the in-progress LineString when one is being drawn', async () => {
      await controller.init(makeMockMap());

      // A LineString still being drawn carries properties.currentlyDrawing === true.
      mockGetSnapshot.mockReturnValue([
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [1, 1],
              [2, 2],
            ],
          },
          properties: { currentlyDrawing: true },
        },
      ]);

      const finished = controller.finish();
      expect(finished).toBe(true);
      // The mode is driven through Terra Draw's own Enter-key path so it closes the line and fires
      // the 'finish'/'change' events that sync the route.
      expect(mockLineStringOnKeyUp).toHaveBeenCalledWith(expect.objectContaining({ key: 'Enter' }));
    });

    it('is a safe no-op when no line is being drawn', async () => {
      await controller.init(makeMockMap());
      // A closed/completed LineString is no longer marked currentlyDrawing.
      mockGetSnapshot.mockReturnValue([
        {
          type: 'Feature',
          geometry: {
            type: 'LineString',
            coordinates: [
              [1, 1],
              [2, 2],
            ],
          },
          properties: {},
        },
      ]);

      expect(controller.finish()).toBe(false);
      expect(mockLineStringOnKeyUp).not.toHaveBeenCalled();
    });

    it('is a safe no-op when not initialised', () => {
      expect(controller.finish()).toBe(false);
      expect(mockLineStringOnKeyUp).not.toHaveBeenCalled();
    });
  });

  describe('edit()', () => {
    function snapshotLineString(id: string, coordinates: [number, number][]) {
      return [
        {
          id,
          type: 'Feature' as const,
          geometry: { type: 'LineString' as const, coordinates },
          properties: { mode: 'linestring' },
        },
      ];
    }

    it('loads the route into Select mode and selects it so its nodes are visible', async () => {
      await controller.init(makeMockMap());
      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [1, 1],
        ]),
      );

      controller.startEdit([
        [0, 0],
        [1, 1],
      ]);

      expect(mockClear).toHaveBeenCalled();
      expect(mockAddFeatures).toHaveBeenCalledWith([
        expect.objectContaining({
          type: 'Feature',
          geometry: expect.objectContaining({ type: 'LineString' }),
        }),
      ]);
      expect(mockSetMode).toHaveBeenCalledWith('select');
      expect(mockSelectFeature).toHaveBeenCalledWith('feat-1');
    });

    it('uses persisted routed waypoint indices as edit anchors', async () => {
      await controller.init(makeMockMap());
      const coords: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
        [4, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));

      controller.startEdit(coords, [0, 2, 4]);

      const [features] = mockAddFeatures.mock.calls[0] as [
        { geometry: { coordinates: [number, number][] } }[],
      ];
      expect(features[0].geometry.coordinates).toEqual([
        [0, 0],
        [2, 0],
        [4, 0],
      ]);
    });

    it('returns the coordinates of the LineString being edited', async () => {
      await controller.init(makeMockMap());
      const coords: [number, number][] = [
        [0, 0],
        [1, 1],
        [2, 2],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));

      controller.startEdit(coords);
      expect(controller.getEditedCoordinates()).toEqual(coords);
    });

    it('splits the clicked straight leg and ignores a chord across a routed bend', async () => {
      const map = makeMockMap();
      Object.assign(map, {
        project: ([x, y]: [number, number]) => ({
          x, y, dist: (p: { x: number; y: number }) => Math.hypot(x - p.x, y - p.y),
        }),
        unproject: ([lng, lat]: [number, number]) => ({ lng, lat }),
      });
      await controller.init(map);
      const full: [number, number][] = [[0, 0], [25, 30], [50, 0], [100, 0]];
      const anchors = [full[0], full[2], full[3]];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', anchors));
      controller.startEdit(full, [0, 2, 3]);
      const click = (map.on as ReturnType<typeof vi.fn>).mock.calls.find(([type]) => type === 'click')![1];
      click({ point: { x: 25, y: 0 } });
      click({ point: { x: 75, y: 12 } });
      click({ point: { x: 51, y: 0 } });
      expect(mockUpdateFeatureGeometry).not.toHaveBeenCalled();

      click({ point: { x: 75, y: 3 } });
      const split: [number, number][] = [[0, 0], [50, 0], [75, 0], [100, 0]];
      expect(mockUpdateFeatureGeometry).toHaveBeenCalledWith('feat-1', {
        type: 'LineString', coordinates: split,
      });
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', split));
      const change = mockOn.mock.calls.find(([event]) => event === 'change')![1] as () => void;
      change();
      await vi.waitFor(() => expect(trailCreatorService.routingPendingSegments()).toBe(0));
      expect(routeSegment.mock.calls.map((call) => call.slice(0, 2))).toEqual([
        [split[1], split[2]], [split[2], split[3]],
      ]);
      expect(trailCreatorService.coordinates()).toEqual([...full.slice(0, 3), [75, 0], [100, 0]]);
    });

    it('appends a new finish when double-clicking near an earlier segment', async () => {
      await controller.init(makeMockMap());
      const coords: [number, number][] = [
        [0, 0],
        [10, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));
      controller.startEdit(coords);

      controller.insertNodeAt(5, 1);

      expect(mockUpdateFeatureGeometry).toHaveBeenCalledWith('feat-1', {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [10, 0],
          [5, 1],
        ],
      });
    });

    it('rounds the inserted node so Terra Draw validation accepts it (no excessive precision)', async () => {
      await controller.init(makeMockMap());
      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [10, 0],
        ]),
      );
      controller.startEdit([
        [0, 0],
        [10, 0],
      ]);

      // MapLibre's dblclick lng/lat carries far more precision than Terra Draw accepts.
      controller.insertNodeAt(5.123456789, 1.987654321);

      expect(mockUpdateFeatureGeometry).toHaveBeenCalledWith('feat-1', {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [10, 0],
          [5.123457, 1.987654],
        ],
      });
    });

    it('continues adding points until toggled off', async () => {
      const map = makeMockMap();
      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [10, 0],
        ]),
      );
      await controller.init(map);
      controller.startEdit([
        [0, 0],
        [10, 0],
      ]);
      controller.toggleAddingRoutePoints();

      const click = (map.on as ReturnType<typeof vi.fn>).mock.calls.find((call) => call[0] === 'click')![1] as (
        event: { lngLat: { lng: number; lat: number } },
      ) => void;
      click({ lngLat: { lng: 5, lat: 1 } });

      expect(mockUpdateFeatureGeometry).toHaveBeenCalledWith('feat-1', {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [10, 0],
          [5, 1],
        ],
      });
      expect(trailCreatorService.addingRoutePoint()).toBe(true);
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', [[0, 0], [10, 0], [5, 1]]));
      click({ lngLat: { lng: 6, lat: 2 } });
      expect(mockUpdateFeatureGeometry).toHaveBeenLastCalledWith('feat-1', {
        type: 'LineString', coordinates: [[0, 0], [10, 0], [5, 1], [6, 2]],
      });
      controller.toggleAddingRoutePoints();
      expect(trailCreatorService.addingRoutePoint()).toBe(false);
      click({ lngLat: { lng: 7, lat: 3 } });
      expect(mockUpdateFeatureGeometry).toHaveBeenCalledTimes(2);
    });

    it('removes an intermediate point and protects the remaining two points', async () => {
      await controller.init(makeMockMap());
      const coords: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));
      controller.startEdit(coords, [0, 1, 2]);

      controller.removeEditWaypoint(1);
      expect(mockUpdateFeatureGeometry).toHaveBeenCalledWith('feat-1', {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [2, 0],
        ],
      });

      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', [coords[0], coords[2]]));
      mockUpdateFeatureGeometry.mockClear();
      controller.removeEditWaypoint(0);
      controller.removeEditWaypoint(1);
      expect(mockUpdateFeatureGeometry).not.toHaveBeenCalled();
    });

    it('routes only the new final leg on successive additions near the start', async () => {
      await controller.init(makeMockMap());
      const full: [number, number][] = [[0, 0], [1, 1], [2, 0], [3, 0]];
      let points = [full[0], full[2], full[3]];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', points));
      controller.startEdit(full, [0, 2, 3]);
      const change = mockOn.mock.calls.find(([event]) => event === 'change')![1] as () => void;
      const additions: [number, number][] = [[0, 1], [0, 2]];
      controller.toggleAddingRoutePoints();
      for (const point of additions) {
        controller.insertNodeAt(...point);
        const previousFinish = points[points.length - 1];
        points = [...points, point];
        expect(mockUpdateFeatureGeometry).toHaveBeenLastCalledWith('feat-1', {
          type: 'LineString', coordinates: points,
        });
        mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', points));
        change();
        await vi.waitFor(() => expect(trailCreatorService.routingPendingSegments()).toBe(0));
        expect(routeSegment).toHaveBeenLastCalledWith(
          previousFinish, point, expect.any(String), expect.any(Object),
        );
      }
      expect(routeSegment).toHaveBeenCalledTimes(2);
      expect(trailCreatorService.coordinates()).toEqual([...full, ...additions]);
    });

    it('keeps the original path when another point arrives before routing completes', async () => {
      await controller.init(makeMockMap());
      const full: [number, number][] = [[0, 0], [1, 1], [2, 0], [3, 0]];
      const anchors = [full[0], full[2], full[3]];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', anchors));
      controller.startEdit(full, [0, 2, 3]);
      controller.toggleAddingRoutePoints();
      const change = mockOn.mock.calls.find(([event]) => event === 'change')![1] as () => void;
      const additions: [number, number][] = [[4, 0], [5, 0]];
      for (const point of additions) {
        anchors.push(point);
        mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', anchors.slice()));
        change();
      }
      await vi.waitFor(() => expect(trailCreatorService.routingPendingSegments()).toBe(0));
      expect(trailCreatorService.coordinates()).toEqual([...full, ...additions]);
      expect(trailCreatorService.routePoints()).toEqual(anchors);
      expect(routeSegment).toHaveBeenCalledTimes(2);
      expect(trailCreatorService.addingRoutePoint()).toBe(true);
    });

    it('keeps new points, dense neighboring legs and the fallback warning across undo and redo', async () => {
      await controller.init(makeMockMap());
      const full: [number, number][] = [[0, 0], [1, 1], [2, 0]];
      const anchors = [full[0], full[2]];
      trailCreatorService.setCoordinates(full);
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', anchors));
      controller.startEdit(full, [0, 2]);
      const change = mockOn.mock.calls.find(([event]) => event === 'change')![1] as () => void;
      const points: [number, number][] = [...anchors, [3, 0], [4, 0]];
      routeSegment.mockRejectedValueOnce(new RoutingError('busy')).mockResolvedValueOnce({
        coordinates: [[3, 0], [3.5, 1], [4, 0]], distanceMeters: 100,
      });
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', points));
      change();
      await vi.waitFor(() => expect(trailCreatorService.routingPendingSegments()).toBe(0));
      expect(trailCreatorService.routePoints()).toEqual(points);
      expect(trailCreatorService.coordinates()).toEqual([...full, [3, 0], [3.5, 1], [4, 0]]);
      expect(trailCreatorService.hasFallback()).toBe(true);
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('still busy'), 6000);

      controller.undo();
      expect(trailCreatorService.hasFallback()).toBe(false);
      expect(trailCreatorService.coordinates()).toEqual(full);
      controller.redo();
      expect(trailCreatorService.hasFallback()).toBe(true);
      expect(trailCreatorService.waypoints()).toEqual(points);

      controller.removeEditWaypoint(3);
      expect(trailCreatorService.hasFallback()).toBe(true);
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', points.slice(0, 3)));
      controller.removeEditWaypoint(2);
      expect(trailCreatorService.hasFallback()).toBe(false);
    });

    it('trims both ends in sequence, preserving the remaining path, elevations and history', async () => {
      await controller.init(makeMockMap());
      const full: [number, number][] = Array.from({ length: 7 }, (_, i) => [i, 0]);
      const points = [full[0], full[2], full[4], full[6]];
      const elevations = [10, 20, 30, 40, 50, 60, 70];
      trailCreatorService.setCoordinates(full, elevations);
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', points));
      controller.startEdit(full, [0, 2, 4, 6]);

      controller.removeRouteWaypoint(0);
      expect(trailCreatorService.routePoints()).toEqual(points.slice(1));
      expect(trailCreatorService.coordinates()).toEqual(full.slice(2));
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', points.slice(1)));
      controller.removeRouteWaypoint(2);
      expect(trailCreatorService.routePoints()).toEqual(points.slice(1, 3));
      expect(trailCreatorService.waypoints()).toEqual(points.slice(1, 3));
      expect(trailCreatorService.coordinates()).toEqual(full.slice(2, 5));
      expect(trailCreatorService.elevations()).toEqual([30, 40, 50]);
      expect(routeSegment).not.toHaveBeenCalled();

      controller.undo();
      expect(trailCreatorService.coordinates()).toEqual(full.slice(2));
      controller.redo();
      expect(trailCreatorService.coordinates()).toEqual(full.slice(2, 5));
    });

    it('updates the route-point list for each consecutive intermediate deletion', async () => {
      await controller.init(makeMockMap());
      const original: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', original));
      controller.startEdit(original, [0, 1, 2, 3]);

      controller.removeEditWaypoint(1);
      expect(trailCreatorService.editRoutePoints()).toEqual([
        [0, 0],
        [2, 0],
        [3, 0],
      ]);

      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [2, 0],
          [3, 0],
        ]),
      );
      controller.removeEditWaypoint(1);

      expect(trailCreatorService.editRoutePoints()).toEqual([
        [0, 0],
        [3, 0],
      ]);
      expect(mockUpdateFeatureGeometry).toHaveBeenLastCalledWith('feat-1', {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [3, 0],
        ],
      });
    });

    it('restores the previous snapped route when its joined segment cannot be routed', async () => {
      routeSegment.mockRejectedValue(new Error('offline'));
      await controller.init(makeMockMap());
      const original: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', original));
      controller.startEdit(original, [0, 1, 2]);
      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [2, 0],
        ]),
      );

      const change = mockOn.mock.calls.find((call) => call[0] === 'change')![1] as () => void;
      change();
      await Promise.resolve();
      await Promise.resolve();

      expect(trailCreatorService.coordinates()).toEqual([
        [0, 0],
        [1, 0],
        [2, 0],
      ]);
      expect(trailCreatorService.editRoutePoints()).toEqual([
        [0, 0],
        [1, 0],
        [2, 0],
      ]);
      expect(trailCreatorService.waypoints()).toEqual(original);
      expect(mockUpdateFeatureGeometry).toHaveBeenCalledWith('feat-1', {
        type: 'LineString',
        coordinates: original,
      });
      expect(showToast).toHaveBeenCalledWith(
        "Couldn't follow trails for the edited segment — keeping the previous route.",
      );
    });

    it('promotes an in-progress routed draft to node-edit mode before removing an intermediate point', async () => {
      const coords: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
      ];
      mockGetSnapshot.mockReturnValue([
        {
          ...snapshotLineString('feat-1', coords)[0],
          properties: { mode: 'linestring', currentlyDrawing: true },
        },
      ]);
      await controller.init(makeMockMap());
      (controller as unknown as { routedWaypoints: [number, number][] }).routedWaypoints = coords;

      controller.removeRouteWaypoint(1);

      expect(mockLineStringOnKeyUp).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'Enter' }),
      );
      expect(trailCreatorService.isRoutePointEditing()).toBe(true);
      expect(mockAddFeatures).toHaveBeenCalledWith([
        expect.objectContaining({
          geometry: expect.objectContaining({ coordinates: coords }),
        }),
      ]);
      expect(mockUpdateFeatureGeometry).toHaveBeenCalledWith('feat-1', {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [2, 0],
        ],
      });
    });

    it('stopEdit clears the loaded feature', async () => {
      await controller.init(makeMockMap());
      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [1, 1],
        ]),
      );
      controller.startEdit([
        [0, 0],
        [1, 1],
      ]);
      mockClear.mockClear();

      controller.stopEdit();
      expect(mockClear).toHaveBeenCalled();
    });

    it('exposes only zoom-appropriate anchors, not every vertex, of the edited route', async () => {
      // L-shaped route, 10 m spacing: at 100 px/degree (~1113 m per 100 px → ~11 m/px) the
      // 6 px tolerance (~67 m) keeps only start, corner and end.
      const { map } = makeProjectedMockMap();
      const coords: [number, number][] = [];
      for (let i = 0; i <= 100; i++) {
        coords.push([i / 71_600, 0]);
      }
      for (let j = 1; j <= 100; j++) {
        coords.push([100 / 71_600, j / 110_540]);
      }
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));

      await controller.init(map as MapLibreMap);
      controller.startEdit(coords);

      const added = mockAddFeatures.mock.calls[0][0] as Array<{
        geometry: { coordinates: [number, number][] };
      }>;
      expect(added[0].geometry.coordinates).toEqual([
        [0, 0],
        [100 / 71_600, 0],
        [100 / 71_600, 100 / 110_540],
      ]);
    });

    it('shows every vertex when the map projection is unavailable (graceful fallback)', async () => {
      const map = makeMockMap(); // no project/unproject/getCenter
      const coords: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));

      await controller.init(map);
      controller.startEdit(coords);

      const added = mockAddFeatures.mock.calls[0][0] as Array<{
        geometry: { coordinates: [number, number][] };
      }>;
      expect(added[0].geometry.coordinates).toEqual(coords);
    });

    it('re-anchors the display feature on zoomend (more anchors when zoomed in)', async () => {
      const { map, control } = makeProjectedMockMap();
      // Winding route (~50 m amplitude): at the initial, zoomed-out scale only endpoints survive;
      // after "zooming in" (more px per degree) the tolerance shrinks and more anchors appear.
      const coords: [number, number][] = Array.from({ length: 200 }, (_, i) => [
        i / 71_600,
        (Math.sin(i / 10) * 50) / 110_540,
      ]);
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));

      await controller.init(map as MapLibreMap);
      control.setPixelsPerDegree(100); // ~1112 m/px → tolerance ~13 km
      controller.startEdit(coords);
      const initialAnchors = (
        mockAddFeatures.mock.calls[0][0] as Array<{
          geometry: { coordinates: unknown[] };
        }>
      )[0].geometry.coordinates;
      expect(initialAnchors.length).toBe(2);

      const zoomEnd = control.on.mock.calls.find((c) => c[0] === 'zoomend')![1] as () => void;
      control.setPixelsPerDegree(1_000_000); // ~0.11 m/px → tolerance ~1.3 m
      mockUpdateFeatureGeometry.mockClear();
      zoomEnd();

      expect(mockUpdateFeatureGeometry).toHaveBeenCalledTimes(1);
      const [id, geometry] = mockUpdateFeatureGeometry.mock.calls[0] as [
        string,
        { type: string; coordinates: [number, number][] },
      ];
      expect(id).toBe('feat-1');
      expect(geometry.type).toBe('LineString');
      expect(geometry.coordinates.length).toBeGreaterThan(2);
      expect(geometry.coordinates[0]).toEqual(coords[0]);
      expect(geometry.coordinates[geometry.coordinates.length - 1]).toEqual(coords[199]);
    });

    it('merges anchor edits back into the full geometry before syncing the service', async () => {
      const map = makeMockMap(); // fallback → all vertices are anchors
      const coords: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));
      await controller.init(map);
      controller.startEdit(coords);

      // One anchor dragged: [1, 0] → [1, 1].
      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [1, 1],
          [2, 0],
          [3, 0],
        ]),
      );
      const change = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      change();

      expect(trailCreatorService.coordinates()).toEqual([
        [0, 0],
        [1, 1],
        [2, 0],
        [3, 0],
      ]);
    });

    it('routes an edited legacy route after Follow trails is enabled', async () => {
      await controller.init(makeMockMap());
      const coords: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));
      controller.startEdit(coords);
      controller.setRoutingEnabled(true);

      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [1, 1],
          [2, 0],
          [3, 0],
        ]),
      );
      const change = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      change();

      expect(routeSegment).toHaveBeenCalledTimes(2);
      expect(routeSegment).toHaveBeenCalledWith(
        [0, 0],
        [1, 1],
        'trekking',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(routeSegment).toHaveBeenCalledWith(
        [1, 1],
        [2, 0],
        'trekking',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      await vi.waitFor(() =>
        expect(trailCreatorService.waypoints()).toEqual([
          [0, 0],
          [1, 1],
          [2, 0],
          [3, 0],
        ]),
      );
    });

    it('re-routes the current edited route when its profile changes', async () => {
      await controller.init(makeMockMap());
      const coords: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));
      controller.startEdit(coords, [0, 1, 2]);

      controller.setRoutingProfile('fastbike');

      await vi.waitFor(() => expect(routeSegment).toHaveBeenCalledTimes(2));
      expect(routeSegment).toHaveBeenCalledWith(
        [0, 0],
        [1, 0],
        'fastbike',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
      expect(routeSegment).toHaveBeenCalledWith(
        [1, 0],
        [2, 0],
        'fastbike',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });

    it('previews an endpoint move on a four-waypoint route and cancels superseded requests', async () => {
      const map = makeMockMap();
      const setData = vi.fn();
      (map.getSource as ReturnType<typeof vi.fn>).mockReturnValue({ setData });
      await controller.init(map);
      const points: [number, number][] = [
        [13, 52],
        [13.05, 52],
        [13.1, 52],
        [13.15, 52],
      ];
      trailCreatorService.setCoordinates(points);
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', points));
      controller.startEdit(points, [0, 1, 2, 3]);
      routeSegment.mockImplementation(() => new Promise(() => {}));
      const change = mockOn.mock.calls.find((call) => call[0] === 'change')![1] as () => void;
      const move = (end: [number, number]) => {
        mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', [...points.slice(0, 3), end]));
        change();
      };

      move([13.16, 52]);
      expect(trailCreatorService.routePoints()[3]).toEqual([13.16, 52]);
      expect(trailCreatorService.coordinates()).toEqual(points);
      expect(setData.mock.lastCall![0].features[0].geometry.coordinates).toEqual(
        points.slice(0, 3),
      );
      expect(routeSegment).toHaveBeenCalledTimes(1);
      expect(routeSegment.mock.calls[0][0]).toEqual(points[2]);

      move([13.17, 52]);
      expect(routeSegment.mock.calls[0][3].signal.aborted).toBe(true);
      expect(trailCreatorService.routePoints()[3]).toEqual([13.17, 52]);
      move(points[3]);
      expect(routeSegment).toHaveBeenCalledTimes(2);
      expect(routeSegment.mock.calls[1][3].signal.aborted).toBe(true);
      expect(trailCreatorService.routingPendingSegments()).toBe(0);
      expect(setData.mock.lastCall![0].features[0].geometry.coordinates).toEqual(points);
    });

    it('ignores a stale edit-routing response after a newer waypoint drag', async () => {
      await controller.init(makeMockMap());
      const pending: Array<{
        resolve: (segment: { coordinates: [number, number][]; distanceMeters: number }) => void;
      }> = [];
      routeSegment.mockImplementation(
        () =>
          new Promise((resolve) => {
            pending.push({ resolve });
          }),
      );
      const coords: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));
      controller.startEdit(coords, [0, 1, 2]);
      const change = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;

      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [1, 1],
          [2, 0],
        ]),
      );
      change();
      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [1, 2],
          [2, 0],
        ]),
      );
      change();

      expect(routeSegment).toHaveBeenCalledTimes(4);
      pending[2].resolve({
        coordinates: [
          [0, 0],
          [1, 2],
        ],
        distanceMeters: 1,
      });
      pending[3].resolve({
        coordinates: [
          [1, 2],
          [2, 0],
        ],
        distanceMeters: 1,
      });
      await vi.waitFor(() =>
        expect(trailCreatorService.waypoints()).toEqual([
          [0, 0],
          [1, 2],
          [2, 0],
        ]),
      );

      pending[0].resolve({
        coordinates: [
          [0, 0],
          [1, 1],
        ],
        distanceMeters: 1,
      });
      pending[1].resolve({
        coordinates: [
          [1, 1],
          [2, 0],
        ],
        distanceMeters: 1,
      });
      await Promise.resolve();

      expect(trailCreatorService.waypoints()).toEqual([
        [0, 0],
        [1, 2],
        [2, 0],
      ]);
    });

    it('appends point 31 after point 30 on a retraced route in direct edit mode', async () => {
      const map = makeMockMap();
      await controller.init(map);
      const points: [number, number][] = Array.from({length: 27}, (_, i) => [i, 0]);
      points.push([29, 0], [28, 0], [27, 0]);
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', points));
      controller.startEdit(points, points.map((_, i) => i));
      controller.setRoutingEnabled(false);
      controller.toggleAddingRoutePoints();
      const click = (map.on as ReturnType<typeof vi.fn>).mock.calls.find(([event]) => event === 'click')![1];
      click({lngLat: {lng: 26.1, lat: 0.1}});
      expect(mockUpdateFeatureGeometry).toHaveBeenCalledWith('feat-1', {
        type: 'LineString', coordinates: [...points, [26.1, 0.1]],
      });
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', [...points, [26.1, 0.1]]));
      const change = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      change();
      expect(trailCreatorService.coordinates().slice(-2)).toEqual([[27, 0], [26.1, 0.1]]);
      expect(routeSegment).not.toHaveBeenCalled();
    });

    it('keeps edits direct after Follow trails is disabled', async () => {
      await controller.init(makeMockMap());
      const coords: [number, number][] = [
        [0, 0],
        [1, 0],
        [2, 0],
      ];
      mockGetSnapshot.mockReturnValue(snapshotLineString('feat-1', coords));
      controller.startEdit(coords, [0, 1, 2]);
      controller.setRoutingEnabled(false);

      mockGetSnapshot.mockReturnValue(
        snapshotLineString('feat-1', [
          [0, 0],
          [1, 1],
          [2, 0],
        ]),
      );
      const change = mockOn.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
      change();

      expect(routeSegment).not.toHaveBeenCalled();
      expect(trailCreatorService.coordinates()).toEqual([
        [0, 0],
        [1, 1],
        [2, 0],
      ]);
      expect(trailCreatorService.waypoints()).toEqual([]);
    });
  });

  describe('mergeAnchorCoordinates', () => {
    const full: [number, number][] = [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
    ];
    const anchors = [0, 2, 4];

    it('updates anchor positions and preserves hidden vertices (drag)', () => {
      const display: [number, number][] = [
        [0, 0],
        [2, 5],
        [4, 0],
      ];
      const merged = mergeAnchorCoordinates(full, anchors, display)!;
      expect(merged.full).toEqual([
        [0, 0],
        [1, 0],
        [2, 5],
        [3, 0],
        [4, 0],
      ]);
      expect(merged.anchorIndices).toEqual([0, 2, 4]);
    });

    it('splices a midpoint into the full geometry', () => {
      const display: [number, number][] = [
        [0, 0],
        [1.5, 1],
        [2, 0],
        [4, 0],
      ];
      const merged = mergeAnchorCoordinates(full, anchors, display)!;
      // The new point lands directly after the previous anchor (index-only alignment cannot know
      // its position among the hidden vertices between anchors).
      expect(merged.full).toEqual([
        [0, 0],
        [1.5, 1],
        [1, 0],
        [2, 0],
        [3, 0],
        [4, 0],
      ]);
      expect(merged.anchorIndices).toEqual([0, 1, 3, 5]);
    });

    it('removes the deleted anchor from the full geometry', () => {
      const display: [number, number][] = [
        [0, 0],
        [4, 0],
      ];
      const merged = mergeAnchorCoordinates(full, anchors, display)!;
      expect(merged.full).toEqual([
        [0, 0],
        [1, 0],
        [3, 0],
        [4, 0],
      ]);
      expect(merged.anchorIndices).toEqual([0, 3]);
    });

    it('returns null for a count delta the alignment cannot map', () => {
      const display: [number, number][] = [
        [0, 0],
        [1, 1],
        [2, 2],
        [4, 0],
        [5, 5],
      ];
      expect(mergeAnchorCoordinates(full, anchors, display)).toBeNull();
    });
  });

  describe('enforceAnchorScreenSpacing', () => {
    // Projection: 1 degree = 10 px on screen, so 1.2° of longitude = 12 px.
    const project = (c: [number, number]) => ({ x: c[0] * 10, y: c[1] * 10 });

    it('drops anchors closer than the spacing floor to the last kept anchor', () => {
      const coords: [number, number][] = [
        [0, 0],
        [0.05, 0], // 0.5 px from start — dropped
        [0.1, 0], // 1 px from start — dropped
        [1.2, 0], // 12 px from start — kept
        [1.25, 0], // 0.5 px from kept — dropped
        [2.4, 0], // 12 px from kept — kept
      ];
      expect(enforceAnchorScreenSpacing(coords, [0, 1, 2, 3, 4, 5], project, 12)).toEqual([
        0, 3, 5,
      ]);
    });

    it('always keeps the final anchor even when it violates the floor', () => {
      const coords: [number, number][] = [
        [0, 0],
        [0.01, 0],
        [0.02, 0],
      ];
      expect(enforceAnchorScreenSpacing(coords, [0, 1, 2], project, 12)).toEqual([0, 2]);
    });

    it('returns short anchor lists unchanged', () => {
      expect(
        enforceAnchorScreenSpacing(
          [
            [0, 0],
            [1, 1],
          ],
          [0, 1],
          project,
          12,
        ),
      ).toEqual([0, 1]);
      expect(enforceAnchorScreenSpacing([], [], project, 12)).toEqual([]);
    });
  });

  describe('history → canUndo propagation', () => {
    it('sets canUndo true when Terra Draw reports a non-empty undo stack', async () => {
      await controller.init(makeMockMap());
      expect(trailCreatorService.canUndo()).toBe(false);

      const historyCb = mockOn.mock.calls.find((c) => c[0] === 'history')![1] as (event: {
        undoSize: number;
        redoSize: number;
      }) => void;
      historyCb({ undoSize: 1, redoSize: 0 });

      expect(trailCreatorService.canUndo()).toBe(true);
    });

    it('sets canUndo false when the undo stack empties (e.g. after undoing back to nothing)', async () => {
      await controller.init(makeMockMap());
      const historyCb = mockOn.mock.calls.find((c) => c[0] === 'history')![1] as (event: {
        undoSize: number;
        redoSize: number;
      }) => void;
      historyCb({ undoSize: 2, redoSize: 0 });
      expect(trailCreatorService.canUndo()).toBe(true);

      historyCb({ undoSize: 0, redoSize: 2 });
      expect(trailCreatorService.canUndo()).toBe(false);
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
      expect(mockOff).toHaveBeenCalledWith('history', expect.any(Function));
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
