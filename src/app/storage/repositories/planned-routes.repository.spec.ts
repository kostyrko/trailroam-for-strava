import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { TrailroamDatabase } from '../db';
import { PlannedRoutesRepository } from './planned-routes.repository';
import type { PlannedRouteRecord } from '../storage.models';

function makeRoute(overrides: Partial<PlannedRouteRecord> = {}): PlannedRouteRecord {
  const now = new Date().toISOString();
  return {
    id: 'planned:1',
    name: 'Morning Loop',
    coordinates: [
      [10, 20],
      [11, 21],
    ],
    sportType: 'Ride',
    activityCategory: 'ride',
    distanceMeters: 1234.5,
    pointCount: 2,
    bounds: { west: 10, south: 20, east: 11, north: 21 },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('PlannedRoutesRepository', () => {
  let db: TrailroamDatabase;
  let repo: PlannedRoutesRepository;

  beforeEach(async () => {
    Dexie.dependencies.indexedDB = indexedDB;
    Dexie.dependencies.IDBKeyRange = IDBKeyRange;
    db = new TrailroamDatabase(`trailroam_test_planned_${Date.now()}_${Math.random()}`);
    await db.open();
    repo = new PlannedRoutesRepository(db);
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('replaces only an imported plan and rolls back if the new id is already used', async () => {
    const route = makeRoute({ plannedDate: '2031-04-15' });
    const id = 'local:1';
    await db.activities.put({
      id,
      provider: 'local',
      providerActivityId: id,
      name: 'Import',
      activityStatus: 'planned',
      startDate: route.createdAt,
      importedAt: route.createdAt,
      updatedAt: route.createdAt,
      sportType: 'Ride',
      activityCategory: 'ride',
      hasRoute: true,
      routeSyncStatus: 'route_synced',
    });
    const data = {
      activityId: id,
      providerActivityId: id,
      syncedAt: route.createdAt,
      updatedAt: route.createdAt,
    };
    await db.activity_routes.put({
      ...data,
      simplifiedCoordinates: route.coordinates,
      pointCount: 2,
      simplifiedPointCount: 2,
    });
    await db.route_geometry.put({ ...data, coordinates: route.coordinates });
    await repo.put(route);
    await expect(repo.removeImportedPlan(id, route)).rejects.toThrow();
    expect(await db.activities.get(id)).toBeDefined();
    await repo.removeImportedPlan(id, { ...route, id: 'planned:2' });
    expect((await repo.get('planned:2'))?.plannedDate).toBe('2031-04-15');
    expect(await db.activities.get(id)).toBeUndefined();
    expect(await db.activity_routes.get(id)).toBeUndefined();
    expect(await db.route_geometry.get(id)).toBeUndefined();
    await expect(repo.removeImportedPlan(id)).rejects.toThrow();
  });

  describe('put() & get()', () => {
    it('inserts a route and retrieves it by id', async () => {
      await repo.put(makeRoute());

      const stored = await repo.get('planned:1');
      expect(stored).toBeDefined();
      expect(stored!.name).toBe('Morning Loop');
      expect(stored!.coordinates).toEqual([
        [10, 20],
        [11, 21],
      ]);
      expect(stored!.distanceMeters).toBe(1234.5);
    });

    it('overwrites a route on put with the same id', async () => {
      await repo.put(makeRoute({ name: 'Original' }));
      await repo.put(makeRoute({ name: 'Renamed' }));

      const stored = await repo.get('planned:1');
      expect(stored!.name).toBe('Renamed');
    });

    it('returns undefined for a missing id', async () => {
      await expect(repo.get('planned:ghost')).resolves.toBeUndefined();
    });
  });

  describe('list()', () => {
    it('returns routes newest-first by createdAt', async () => {
      await repo.put(
        makeRoute({
          id: 'planned:old',
          name: 'Old',
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-01T00:00:00.000Z',
        }),
      );
      await repo.put(
        makeRoute({
          id: 'planned:new',
          name: 'New',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      );

      const list = await repo.list();
      expect(list.map((r) => r.id)).toEqual(['planned:new', 'planned:old']);
    });

    it('returns an empty array when no routes exist', async () => {
      expect(await repo.list()).toEqual([]);
    });
  });

  describe('delete()', () => {
    it('removes a route by id', async () => {
      await repo.put(makeRoute());

      await repo.delete('planned:1');

      expect(await repo.get('planned:1')).toBeUndefined();
    });
  });

  describe('count() & clear()', () => {
    it('counts stored routes and clears them', async () => {
      await repo.put(makeRoute({ id: 'planned:1' }));
      await repo.put(makeRoute({ id: 'planned:2' }));

      expect(await repo.count()).toBe(2);

      await repo.clear();
      expect(await repo.count()).toBe(0);
    });
  });
});
