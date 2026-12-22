import { TestBed } from '@angular/core/testing';
import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { TrailroamDatabase } from '../storage/db';
import { createRepositories } from '../storage/repositories';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { LocalDataService, BACKUP_SCHEMA_VERSION } from '../storage/local-data.service';
import { DataRefreshService } from '../shared/data-refresh.service';
import { TrailCreatorService } from './trail-creator.service';
import type { PlannedRouteRecord } from '../storage/storage.models';

/**
 * Integration test for the Trail Creator's draw → save → persist → backup/restore path.
 *
 * Uses real Dexie storage (via fake-indexeddb) and the real {@link TrailCreatorService}; the
 * {@link TrailDrawController} is replaced by direct calls to {@link TrailCreatorService.setCoordinates},
 * which is exactly the contract the controller fulfils on each Terra Draw snapshot change. No map,
 * no Terra Draw, no network.
 */
describe('Trail Creator integration: draw → save → persist → backup/restore', () => {
  let db: TrailroamDatabase;
  let emitRefresh: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    Dexie.dependencies.indexedDB = indexedDB;
    Dexie.dependencies.IDBKeyRange = IDBKeyRange;
    db = new TrailroamDatabase(`trailroam_creator_int_${Date.now()}_${Math.random()}`);
    await db.open();

    emitRefresh = vi.fn();
    const repos = createRepositories(db);
    TestBed.configureTestingModule({
      providers: [
        TrailCreatorService,
        LocalDataService,
        { provide: TRAILROAM_REPOSITORIES, useValue: repos },
        { provide: DataRefreshService, useValue: { emitRefresh } },
      ],
    });
  });

  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('persists a drawn route, emits a data refresh, and survives backup/restore', async () => {
    const service = TestBed.inject(TrailCreatorService);
    const repos = TestBed.inject(TRAILROAM_REPOSITORIES);

    // 1. begin linestring mode (clears prior geometry, as when the creator opens).
    service.begin('linestring');
    expect(service.mode()).toBe('linestring');
    expect(service.canSave()).toBe(false);

    // 2. Simulate the draw controller forwarding snapshot coordinates as the user clicks waypoints.
    const coords: [number, number][] = [
      [19.94, 50.06],
      [19.95, 50.07],
      [19.96, 50.08],
    ];
    service.setCoordinates(coords);

    expect(service.pointCount()).toBe(3);
    expect(service.canSave()).toBe(true);
    expect(service.distanceMeters()).toBeGreaterThan(0);

    // 3. Save → repository holds the record, dataRefresh fires, session resets to idle.
    const saved = await service.save({
      name: 'Morning Loop',
      sportType: 'Ride',
      date: '2026-08-12',
    });
    expect(saved).not.toBeNull();
    expect(saved!.name).toBe('Morning Loop');
    expect(saved!.coordinates).toEqual(coords);
    expect(saved!.sportType).toBe('Ride');
    expect(saved!.activityCategory).toBe('ride');
    expect(saved!.pointCount).toBe(3);
    expect(saved!.id).toMatch(/^planned:/);

    expect(emitRefresh).toHaveBeenCalledTimes(1);
    expect(service.mode()).toBe('idle');
    expect(service.coordinates()).toEqual([]);

    // 4. PlannedRoutesRepository.list() returns the saved record (newest-first).
    const list = await repos.plannedRoutes.list();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(saved!.id);
    expect(list[0].name).toBe('Morning Loop');
    expect(list[0].coordinates).toEqual(coords);

    // 5. Backup → restore round-trip preserves the record.
    const localData = TestBed.inject(LocalDataService);
    const backup = await localData.backup();
    expect(backup.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(backup.plannedRoutes).toHaveLength(1);
    const backedUp = (backup.plannedRoutes as PlannedRouteRecord[])[0];
    expect(backedUp.id).toBe(saved!.id);
    expect(backedUp.coordinates).toEqual(coords);

    // Wipe the table, then restore from the backup — the record must reappear intact.
    await repos.plannedRoutes.clear();
    expect(await repos.plannedRoutes.count()).toBe(0);

    const result = await localData.restore(backup);
    expect(result.plannedRoutesCount).toBe(1);

    const restored = await repos.plannedRoutes.list();
    expect(restored).toHaveLength(1);
    expect(restored[0].id).toBe(saved!.id);
    expect(restored[0].name).toBe('Morning Loop');
    expect(restored[0].coordinates).toEqual(coords);
    expect(restored[0].sportType).toBe('Ride');
    expect(restored[0].pointCount).toBe(3);
    expect(restored[0].distanceMeters).toBeCloseTo(saved!.distanceMeters, 6);
  });

  it('does not persist and does not emit a refresh when saving fewer than two points', async () => {
    const service = TestBed.inject(TrailCreatorService);
    const repos = TestBed.inject(TRAILROAM_REPOSITORIES);

    service.begin('linestring');
    service.setCoordinates([[19.94, 50.06]]); // only one waypoint
    expect(service.canSave()).toBe(false);

    const result = await service.save({ name: 'Too Short', sportType: 'Ride', date: '2026-08-12' });
    expect(result).toBeNull();
    expect(emitRefresh).not.toHaveBeenCalled();
    expect(await repos.plannedRoutes.count()).toBe(0);
  });

  it('preserves routed geometry, waypoint indices, and provider elevations through backup/restore', async () => {
    const service = TestBed.inject(TrailCreatorService);
    const repos = TestBed.inject(TRAILROAM_REPOSITORIES);
    const coordinates: [number, number][] = [
      [19.94, 50.06],
      [19.945, 50.065],
      [19.95, 50.07],
    ];
    const waypoints: [number, number][] = [
      [19.94, 50.06],
      [19.95, 50.07],
    ];
    const elevations = [220, 228, 235];

    service.begin('linestring');
    service.setCoordinates(coordinates, elevations);
    service.setWaypoints(waypoints);
    const saved = await service.save({
      name: 'Routed Loop',
      sportType: 'Hike',
      date: '2026-08-12',
    });

    expect(saved?.waypointIndices).toEqual([0, 2]);
    expect(saved?.elevations).toEqual(elevations);
    expect(emitRefresh).toHaveBeenCalledTimes(1);

    const backup = await TestBed.inject(LocalDataService).backup();
    await repos.plannedRoutes.clear();
    await TestBed.inject(LocalDataService).restore(backup);
    const [restored] = await repos.plannedRoutes.list();
    expect(restored.coordinates).toEqual(coordinates);
    expect(restored.waypointIndices).toEqual([0, 2]);
    expect(restored.elevations).toEqual(elevations);
  });

  it('saves a straight fallback without waypoint indices when routing did not complete', async () => {
    const service = TestBed.inject(TrailCreatorService);
    service.begin('linestring');
    service.setCoordinates([
      [19.94, 50.06],
      [19.95, 50.07],
    ]);
    service.setWaypoints([]);

    const saved = await service.save({ name: 'Fallback', sportType: 'Hike', date: '2026-08-12' });
    expect(saved).not.toBeNull();
    expect(saved?.waypointIndices).toBeUndefined();
    expect(emitRefresh).toHaveBeenCalledTimes(1);
  });
});
