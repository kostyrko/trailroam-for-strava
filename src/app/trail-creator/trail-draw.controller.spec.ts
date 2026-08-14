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
    doubleClickZoom: { enable: vi.fn(), disable: vi.fn() },
  } as unknown as MapLibreMap;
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

    it('inserts a node on the nearest segment of the edited route (double-click)', async () => {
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
          [5, 1],
          [10, 0],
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
          [5.123457, 1.987654],
          [10, 0],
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
