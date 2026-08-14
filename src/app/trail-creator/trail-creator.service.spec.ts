
import { TestBed } from '@angular/core/testing';
import { TrailCreatorService } from './trail-creator.service';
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

  describe('save()', () => {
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
  });
});
