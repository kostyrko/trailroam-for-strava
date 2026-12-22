
import { TestBed } from '@angular/core/testing';
import { TrailCreatorService, deriveWaypointIndices } from './trail-creator.service';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { DataRefreshService } from '../shared/data-refresh.service';
import { ElevationService } from '../shared/elevation.service';
import type { PlannedRouteRecord } from '../storage/storage.models';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createMockPlannedRoutesApi() {
  const stored = new Map<string, PlannedRouteRecord>();
  return {
    put: vi.fn().mockImplementation((r: PlannedRouteRecord) => {
      stored.set(r.id, r);
      return Promise.resolve(r.id);
    }),
    get: vi.fn().mockImplementation((id: string) => Promise.resolve(stored.get(id))),
    list: vi.fn().mockResolvedValue(Array.from(stored.values())),
    delete: vi.fn().mockImplementation((id: string) => {
      stored.delete(id);
      return Promise.resolve(undefined);
    }),
    count: vi.fn().mockResolvedValue(stored.size),
    clear: vi.fn().mockResolvedValue(undefined),
  };
}

describe('TrailCreatorService', () => {
  let service: TrailCreatorService;
  let plannedRoutesApi: ReturnType<typeof createMockPlannedRoutesApi>;
  let emitRefresh: ReturnType<typeof vi.fn>;
  let getElevations: ReturnType<typeof vi.fn>;

  function setup(): void {
    plannedRoutesApi = createMockPlannedRoutesApi();
    emitRefresh = vi.fn();
    getElevations = vi.fn().mockResolvedValue([]);
    TestBed.configureTestingModule({
      providers: [
        TrailCreatorService,
        { provide: ElevationService, useValue: { getElevations } },
        {
          provide: TRAILROAM_REPOSITORIES,
          useValue: {
            plannedRoutes: plannedRoutesApi,
            // Other repos are unused by TrailCreatorService; typed as any to satisfy the token.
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
        { provide: DataRefreshService, useValue: { emitRefresh } },
      ],
    });
    service = TestBed.inject(TrailCreatorService);
  }

  describe('initial state', () => {
    beforeEach(setup);

    it('starts in idle mode with no coordinates', () => {
      expect(service.mode()).toBe('idle');
      expect(service.coordinates()).toEqual([]);
    });

    it('reports distanceMeters = 0, pointCount = 0, canSave = false, isDirty = false', () => {
      expect(service.distanceMeters()).toBe(0);
      expect(service.pointCount()).toBe(0);
      expect(service.canSave()).toBe(false);
      expect(service.isDirty()).toBe(false);
    });
  });

  describe('begin()', () => {
    beforeEach(setup);

    it('sets the requested mode and clears any prior coordinates', () => {
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);
      expect(service.coordinates()).toHaveLength(2);

      service.begin('linestring');

      expect(service.mode()).toBe('linestring');
      expect(service.coordinates()).toEqual([]);
    });

    it('can enter linestring mode', () => {
      service.begin('linestring');
      expect(service.mode()).toBe('linestring');
    });
  });

  describe('setCoordinates()', () => {
    beforeEach(setup);

    it('replaces the in-progress geometry', () => {
      service.setCoordinates([
        [0, 0],
        [1, 1],
      ]);
      expect(service.coordinates()).toHaveLength(2);

      service.setCoordinates([
        [2, 2],
        [3, 3],
        [4, 4],
      ]);
      expect(service.coordinates()).toHaveLength(3);
    });
  });

  describe('clear()', () => {
    beforeEach(setup);

    it('drops coordinates but keeps the current drawing mode active', () => {
      service.begin('linestring');
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);

      service.clear();

      expect(service.coordinates()).toEqual([]);
      expect(service.mode()).toBe('linestring');
    });

    it('disables undo when clearing, since the in-progress history is discarded', () => {
      service.begin('linestring');
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);
      service.setCanUndo(true);
      expect(service.canUndo()).toBe(true);

      service.clear();

      expect(service.canUndo()).toBe(false);
    });
  });

  describe('reset()', () => {
    beforeEach(setup);

    it('returns to idle and drops coordinates', () => {
      service.begin('linestring');
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);

      service.reset();

      expect(service.mode()).toBe('idle');
      expect(service.coordinates()).toEqual([]);
    });
  });

  describe('canSave boundary', () => {
    beforeEach(setup);

    it('is false for 0 points, false for 1 point, true for 2 points, true for many', () => {
      expect(service.canSave()).toBe(false); // 0
      service.setCoordinates([[19.9, 50.05]]);
      expect(service.canSave()).toBe(false); // 1
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);
      expect(service.canSave()).toBe(true); // 2
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
        [19.92, 50.04],
      ]);
      expect(service.canSave()).toBe(true); // 3
    });
  });

  describe('isDirty', () => {
    beforeEach(setup);

    it('is false at 0 points and true once any point exists', () => {
      expect(service.isDirty()).toBe(false);
      service.setCoordinates([[19.9, 50.05]]);
      expect(service.isDirty()).toBe(true);
    });
  });

  describe('distanceMeters', () => {
    beforeEach(setup);

    it('reports a positive distance once two distinct points are set', () => {
      service.setCoordinates([
        [19.9372, 50.0614],
        [19.9366, 50.0622],
      ]);
      // Kraków main square ~115m
      expect(service.distanceMeters()).toBeGreaterThan(80);
      expect(service.distanceMeters()).toBeLessThan(130);
    });
  });

  describe('routing state (T-222)', () => {
    beforeEach(setup);

    it('defaults to routing enabled with the trekking profile and no waypoints', () => {
      expect(service.routingEnabled()).toBe(true);
      expect(service.routingProfileId()).toBe('trekking');
      expect(service.waypoints()).toEqual([]);
    });

    it('exposes setters for the toggle and the profile', () => {
      service.setRoutingEnabled(false);
      service.setRoutingProfile('fastbike');
      expect(service.routingEnabled()).toBe(false);
      expect(service.routingProfileId()).toBe('fastbike');
    });

    it('keeps routing preferences across begin/clear/reset (session-scoped)', () => {
      service.setRoutingEnabled(false);
      service.setRoutingProfile('fastbike');

      service.begin('linestring');
      expect(service.routingEnabled()).toBe(false);
      service.clear();
      expect(service.routingEnabled()).toBe(false);
      service.reset();
      expect(service.routingEnabled()).toBe(false);
      expect(service.routingProfileId()).toBe('fastbike');
    });

    it('setWaypoints replaces the list; begin/clear/reset drop it', () => {
      const waypoints: [number, number][] = [
        [1, 2],
        [3, 4],
      ];
      service.setWaypoints(waypoints);
      expect(service.waypoints()).toEqual(waypoints);

      service.clear();
      expect(service.waypoints()).toEqual([]);

      service.setWaypoints(waypoints);
      service.begin('linestring');
      expect(service.waypoints()).toEqual([]);
    });

    it('keeps live drawing points visible independently from persisted waypoint metadata', () => {
      const drawingPoints: [number, number][] = [
        [1, 2],
        [3, 4],
      ];
      const editPoints: [number, number][] = [
        [1, 2],
        [2, 3],
        [3, 4],
      ];
      service.setDrawingRoutePoints(drawingPoints);
      service.setEditRoutePoints(editPoints);

      expect(service.isRoutePointEditing()).toBe(false);
      expect(service.routePoints()).toEqual(drawingPoints);

      service.setRoutePointEditing(true);
      expect(service.routePoints()).toEqual(editPoints);

      service.clear();
      expect(service.isRoutePointEditing()).toBe(false);
      expect(service.routePoints()).toEqual([]);
    });

    it('hides other routes only for the active creator session', () => {
      service.setHideOtherRoutes(true);
      expect(service.hideOtherRoutes()).toBe(true);

      service.clear();
      expect(service.hideOtherRoutes()).toBe(false);

      service.setHideOtherRoutes(true);
      service.reset();
      expect(service.hideOtherRoutes()).toBe(false);
    });
  });

  describe('live elevation', () => {
    beforeEach(() => {
      setup();
      vi.useFakeTimers();
      service.begin('linestring');
    });

    afterEach(() => {
      service.reset();
      vi.useRealTimers();
    });

    it('coalesces edits, waits for routing and reuses the visible profile on save', async () => {
      getElevations.mockResolvedValue([50, 80, 60]);
      service.setRoutingPendingSegments(1);
      service.setCoordinates([[0, 0], [1, 0]]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(getElevations).not.toHaveBeenCalled();
      service.setRoutingPendingSegments(0);
      await vi.advanceTimersByTimeAsync(250);
      service.setCoordinates([[0, 0], [1, 0], [2, 0]]);
      await vi.advanceTimersByTimeAsync(500);
      expect(service.ascent()).toBe(30);
      const route = await service.save({ name: 'Preview', sportType: 'Ride', date: '' });
      expect(route?.elevations).toEqual([50, 80, 60]);
      expect(getElevations).toHaveBeenCalledTimes(1);
    });

    it('cancels stale work and ignores late replies after opting out', async () => {
      let resolve!: (heights: number[]) => void;
      getElevations.mockImplementation(() => new Promise<number[]>(r => resolve = r));
      service.setCoordinates([[0, 0], [1, 0]]);
      await vi.advanceTimersByTimeAsync(500);
      service.setCoordinates([[0, 0], [2, 0]]);
      expect(getElevations.mock.calls[0][1].aborted).toBe(true);
      resolve([1, 2]);
      await vi.advanceTimersByTimeAsync(500);
      expect(service.elevations()).toBeNull();
      service.setFetchElevationData(false);
      expect(getElevations.mock.calls[1][1].aborted).toBe(true);
      resolve([10, 20]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(service.elevations()).toBeNull();
      expect(service.elevationStatus()).toBe('idle');
      getElevations.mockResolvedValue([5, 6]);
      service.setFetchElevationData(true);
      await vi.advanceTimersByTimeAsync(500);
      expect(service.elevations()).toEqual([5, 6]);
    });

    it('saves promptly if the preview request stalls, without starting a second one', async () => {
      getElevations.mockReturnValue(new Promise(() => {}));
      service.setCoordinates([[0, 0], [1, 0]]);
      await vi.advanceTimersByTimeAsync(500);
      const saved = service.save({ name: 'Slow preview', sportType: 'Ride', date: '' });
      await vi.advanceTimersByTimeAsync(1000);
      expect((await saved)?.name).toBe('Slow preview');
      expect(getElevations).toHaveBeenCalledTimes(1);
      expect(getElevations.mock.calls[0][1].aborted).toBe(true);
    });
  });

  describe('setCoordinates() provider elevations (T-223)', () => {
    beforeEach(setup);

    it('saves without requesting missing elevation data when the lookup is off', async () => {
      service.setFetchElevationData(false);
      service.setCoordinates([[0, 0], [0.001, 0]]);
      const result = await service.save({ name: 'Flat', sportType: 'Ride', date: '' });
      expect(getElevations).not.toHaveBeenCalled();
      expect(result).not.toBeNull();
      expect(result!.elevations).toBeUndefined();
      expect(result!.elevationGainMeters).toBeUndefined();
    });

    it('retains existing heights with the external lookup off', async () => {
      service.setFetchElevationData(false);
      service.setCoordinates([[0, 0], [0.001, 0]], [10, 12]);
      const result = await service.save({ name: 'Hill', sportType: 'Ride', date: '' });
      expect(result!.elevations).toEqual([10, 12]);
      expect(getElevations).not.toHaveBeenCalled();
    });

    it('uses provider elevations at save time when they are 1:1 with the geometry', async () => {
      service.setCoordinates(
        [
          [0, 0],
          [0.001, 0],
        ],
        [10, 12],
      );

      const result = await service.save({ name: 'R', sportType: 'Ride', date: '2026-01-01' });

      expect(getElevations).not.toHaveBeenCalled();
      expect(result!.elevations).toEqual([10, 12]);
      expect(result!.elevationGainMeters).toBe(2);
    });

    it('drops mismatched elevations and falls back to the Open-Meteo lookup', async () => {
      getElevations.mockResolvedValue([5, 6]);
      service.setCoordinates(
        [
          [0, 0],
          [0.001, 0],
        ],
        [10],
      );

      const result = await service.save({ name: 'R', sportType: 'Ride', date: '2026-01-01' });

      expect(getElevations).toHaveBeenCalledTimes(1);
      expect(result!.elevations).toEqual([5, 6]);
    });

    it('invalidates provider elevations when the geometry changes without fresh ones', async () => {
      getElevations.mockResolvedValue([7]);
      service.setCoordinates(
        [
          [0, 0],
          [0.001, 0],
        ],
        [10, 12],
      );
      // A controller re-sync (e.g. a new click) arrives without elevations.
      service.setCoordinates([
        [0, 0],
        [0.001, 0],
        [0.002, 0],
      ]);

      await service.save({ name: 'R', sportType: 'Ride', date: '2026-01-01' });

      expect(getElevations).toHaveBeenCalledTimes(1);
    });
  });

  describe('deriveWaypointIndices()', () => {
    const coords: [number, number][] = [
      [19.9, 50.05],
      [19.905, 50.055],
      [19.91, 50.06],
      [19.915, 50.065],
    ];

    it('maps in-order waypoints onto the geometry with anchored endpoints', () => {
      expect(deriveWaypointIndices(coords, [coords[0], coords[2], coords[3]])).toEqual([0, 2, 3]);
    });

    it('matches at 6-decimal precision so float noise cannot break the lookup', () => {
      expect(
        deriveWaypointIndices(coords, [
          [19.9, 50.05],
          [19.9100004, 50.06],
          [19.915, 50.065],
        ]),
      ).toEqual([0, 2, 3]);
    });

    it('returns null when a waypoint is missing from the geometry', () => {
      expect(deriveWaypointIndices(coords, [coords[0], [0, 0], coords[3]])).toBeNull();
    });

    it('returns null when waypoints appear out of order', () => {
      expect(deriveWaypointIndices(coords, [coords[2], coords[0], coords[3]])).toBeNull();
    });

    it('returns null when the first/last waypoints are not the geometry endpoints', () => {
      expect(deriveWaypointIndices(coords, [coords[0], coords[2]])).toBeNull();
    });

    it('returns null for fewer than two waypoints', () => {
      expect(deriveWaypointIndices(coords, [coords[0]])).toBeNull();
      expect(deriveWaypointIndices(coords, [])).toBeNull();
    });
  });

  describe('save()', () => {
    it('blocks pending routing and concurrent saves and persists the chosen date', async () => {
      service.begin('linestring');
      service.setCoordinates([[10, 20], [11, 21]]);
      const input = { name: 'Loop', sportType: 'Ride', date: '2031-04-15' };
      service.setRoutingPendingSegments(1);
      expect(await service.save(input)).toBeNull();
      service.setRoutingPendingSegments(0);
      const first = service.save(input);
      expect(service.saving()).toBe(true);
      expect(await service.save(input)).toBeNull();
      expect((await first)?.plannedDate).toBe(input.date);
      expect(plannedRoutesApi.put).toHaveBeenCalledTimes(1);
      expect(service.saving()).toBe(false);
    });


    beforeEach(setup);

    it('returns null and does not persist when name is empty', async () => {
      service.begin('linestring');
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);

      const result = await service.save({ name: '   ', sportType: 'Ride', date: '2026-01-01' });

      expect(result).toBeNull();
      expect(plannedRoutesApi.put).not.toHaveBeenCalled();
      expect(emitRefresh).not.toHaveBeenCalled();
    });

    it('returns null and does not persist when fewer than two points', async () => {
      service.setCoordinates([[19.9, 50.05]]);

      const result = await service.save({ name: 'Loop', sportType: 'Ride', date: '2026-01-01' });

      expect(result).toBeNull();
      expect(plannedRoutesApi.put).not.toHaveBeenCalled();
    });

    it('persists a valid record, emits refresh, and resets to idle', async () => {
      service.begin('linestring');
      const coords: [number, number][] = [
        [19.9, 50.05],
        [19.91, 50.06],
        [19.92, 50.04],
      ];
      service.setCoordinates(coords);

      const result = await service.save({
        name: '  Morning Loop  ',
        sportType: 'Ride',
        date: '2026-01-01',
      });

      expect(result).not.toBeNull();
      expect(result!.id).toMatch(/^planned:/);
      expect(result!.name).toBe('Morning Loop'); // trimmed
      expect(result!.coordinates).toEqual(coords);
      expect(result!.sportType).toBe('Ride');
      expect(result!.activityCategory).toBe('ride');
      expect(result!.pointCount).toBe(3);
      expect(result!.distanceMeters).toBeGreaterThan(0);
      expect(result!.bounds).toBeDefined();
      expect(result!.createdAt).toEqual(result!.updatedAt);

      expect(plannedRoutesApi.put).toHaveBeenCalledOnce();
      expect(plannedRoutesApi.put).toHaveBeenCalledWith(
        expect.objectContaining({ id: result!.id }),
      );
      expect(emitRefresh).toHaveBeenCalledOnce();

      // Session reset
      expect(service.mode()).toBe('idle');
      expect(service.coordinates()).toEqual([]);
    });

    it('rethrows when the repository fails (does not swallow)', async () => {
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);
      plannedRoutesApi.put.mockRejectedValueOnce(new Error('IDB write failed'));

      await expect(
        service.save({ name: 'Loop', sportType: 'Ride', date: '2026-01-01' }),
      ).rejects.toThrow('IDB write failed');
      expect(emitRefresh).not.toHaveBeenCalled();
    });

    it('stores elevations and the elevation gain when the lookup succeeds', async () => {
      getElevations.mockResolvedValue([100, 120, 110, 130]);
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
        [19.92, 50.04],
        [19.93, 50.07],
      ]);

      const result = await service.save({
        name: 'Hill Loop',
        sportType: 'Ride',
        date: '2026-01-01',
      });

      expect(getElevations).toHaveBeenCalledTimes(1);
      expect(result!.elevations).toEqual([100, 120, 110, 130]);
      // Gain: +20 (120-100), 110-120 is a loss, +20 (130-110) = 40.
      expect(result!.elevationGainMeters).toBe(40);
    });

    it('saves without elevations when the lookup returns an incomplete result', async () => {
      getElevations.mockResolvedValue([100]); // wrong length for 3 coordinates
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
        [19.92, 50.04],
      ]);

      const result = await service.save({
        name: 'Loop',
        sportType: 'Ride',
        date: '2026-01-01',
      });

      expect(result!.elevations).toBeUndefined();
      expect(result!.elevationGainMeters).toBeUndefined();
    });

    it('derives and stores waypointIndices when waypoints map onto the geometry', async () => {
      const coords: [number, number][] = [
        [19.9, 50.05],
        [19.905, 50.055],
        [19.91, 50.06],
        [19.915, 50.065],
        [19.92, 50.04],
      ];
      service.setCoordinates(coords);
      service.setWaypoints([coords[0], coords[2], coords[4]]);

      const result = await service.save({ name: 'Routed', sportType: 'Ride', date: '2026-01-01' });

      expect(result!.waypointIndices).toEqual([0, 2, 4]);
    });

    it('omits waypointIndices when waypoints do not map onto the geometry', async () => {
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);
      service.setWaypoints([
        [1, 1],
        [2, 2],
      ]);

      const result = await service.save({ name: 'Mixed', sportType: 'Ride', date: '2026-01-01' });

      expect(result!.waypointIndices).toBeUndefined();
    });

    it('omits waypointIndices for plain straight-line saves (no waypoints set)', async () => {
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);

      const result = await service.save({ name: 'Plain', sportType: 'Ride', date: '2026-01-01' });

      expect(result!.waypointIndices).toBeUndefined();
    });
  });

  describe('edit mode', () => {
    beforeEach(setup);

    function makeRoute(): PlannedRouteRecord {
      return {
        id: 'planned:1',
        name: 'Loop',
        coordinates: [
          [19.9, 50.05],
          [19.91, 50.06],
        ],
        sportType: 'Ride',
        activityCategory: 'ride',
        distanceMeters: 100,
        pointCount: 2,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };
    }

    it('does not carry imported activity deletion over to the next edit', async () => {
      const first = makeRoute();
      service.beginEdit(first, 'local:import');
      service.beginEdit({ ...first, id: 'planned:other' });
      expect(service.geometryChanged()).toBe(false);
      const saved = await service.save({ name: 'Other', sportType: 'Ride', date: '2031-04-15' });
      expect(saved?.id).toBe('planned:other');
      expect(plannedRoutesApi.put).toHaveBeenCalledOnce();
    });

    it('beginEdit seeds the coordinates and marks the session as editing', () => {
      const route = makeRoute();
      service.beginEdit(route);

      expect(service.isEditing()).toBe(true);
      expect(service.editingRoute()).toEqual(route);
      expect(service.coordinates()).toEqual(route.coordinates);
    });

    it('save updates the existing record, keeping its id and creation date', async () => {
      getElevations.mockResolvedValue([100, 120, 110]);
      service.beginEdit(makeRoute());
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
        [19.92, 50.04],
      ]);

      const result = await service.save({
        name: 'Loop v2',
        sportType: 'Run',
        date: '2026-01-02',
      });

      expect(result!.id).toBe('planned:1');
      expect(result!.createdAt).toBe('2026-01-01T00:00:00.000Z');
      expect(result!.name).toBe('Loop v2');
      expect(result!.sportType).toBe('Run');
      expect(result!.coordinates).toHaveLength(3);
      expect(result!.updatedAt).not.toBe('2026-01-01T00:00:00.000Z');
      // The record is persisted via the same put() and the session resets (edit state cleared).
      expect(plannedRoutesApi.put).toHaveBeenCalledOnce();
      expect(service.isEditing()).toBe(false);
      expect(service.mode()).toBe('idle');
    });

    it('reset clears the editing state', () => {
      service.beginEdit(makeRoute());
      service.reset();
      expect(service.isEditing()).toBe(false);
    });

    it('beginEdit seeds waypoints from the record waypointIndices', () => {
      const route = makeRoute();
      route.coordinates = [
        [19.9, 50.05],
        [19.905, 50.055],
        [19.91, 50.06],
      ];
      route.pointCount = 3;
      route.waypointIndices = [0, 2];

      service.beginEdit(route);

      expect(service.waypoints()).toEqual([
        [19.9, 50.05],
        [19.91, 50.06],
      ]);
    });

    it('a pristine re-save preserves waypointIndices and stored elevations without re-fetching', async () => {
      const route = makeRoute();
      route.elevations = [100, 110];
      route.waypointIndices = [0, 1];
      service.beginEdit(route);

      const result = await service.save({ name: 'Renamed', sportType: 'Ride', date: '2026-01-02' });

      expect(getElevations).not.toHaveBeenCalled();
      expect(result!.waypointIndices).toEqual([0, 1]);
      expect(result!.elevations).toEqual([100, 110]);
    });

    it('an extended route requests only the missing heights', async () => {
      getElevations.mockResolvedValue([120]);
      const route = makeRoute();
      route.elevations = [100, 110];
      service.beginEdit(route);
      service.setCoordinates([
        [19.9, 50.05],
        [19.91, 50.06],
        [19.92, 50.04],
      ]);

      const result = await service.save({ name: 'Extended', sportType: 'Ride', date: '2026-01-02' });

      expect(getElevations).toHaveBeenCalledTimes(1);
      expect(getElevations.mock.calls[0][0]).toEqual([[19.92, 50.04]]);
      expect(result!.elevations).toEqual([100, 110, 120]);
    });
  });
});
