import { TestBed } from '@angular/core/testing';
import { LocalDataService, type TrailroamBackupFile } from './local-data.service';
import { TRAILROAM_REPOSITORIES } from './repositories/repositories.token';
import { TrailroamRepositories } from './repositories';
import { BACKUP_SCHEMA_VERSION } from './local-data.service';

describe('LocalDataService', () => {
  it('should clear synced local data while leaving settings and access state untouched', async () => {
    const settingsClear = vi.fn();
    const accessStateClear = vi.fn();
    const syncHistoryClear = vi.fn().mockResolvedValue(undefined);
    const repositories = {
      activities: { clear: vi.fn().mockResolvedValue(undefined) },
      activityRoutes: { clear: vi.fn().mockResolvedValue(undefined) },
      syncState: { clear: vi.fn().mockResolvedValue(undefined) },
      syncHistory: { clear: syncHistoryClear },
      settings: { clear: settingsClear },
      accessState: { clear: accessStateClear },
      routeGeometry: { clear: vi.fn().mockResolvedValue(undefined) },
    } as unknown as TrailroamRepositories;

    TestBed.configureTestingModule({
      providers: [
        LocalDataService,
        {
          provide: TRAILROAM_REPOSITORIES,
          useValue: repositories,
        },
      ],
    });

    await TestBed.inject(LocalDataService).clearSyncedLocalData();

    expect(repositories.activities.clear).toHaveBeenCalledOnce();
    expect(repositories.activityRoutes.clear).toHaveBeenCalledOnce();
    expect(repositories.syncState.clear).toHaveBeenCalledOnce();
    expect(syncHistoryClear).toHaveBeenCalledOnce();
    expect(settingsClear).not.toHaveBeenCalled();
    expect(accessStateClear).not.toHaveBeenCalled();
  });

  it('should create a backup with all data tables', async () => {
    const repositories = {
      settings: {
        list: vi.fn().mockResolvedValue([{ id: 'default', mapProvider: 'openfreemap' }]),
      },
      accessState: {
        list: vi.fn().mockResolvedValue([{ id: 'default', status: 'beta_unrestricted' }]),
      },
      syncState: {
        list: vi.fn().mockResolvedValue([{ id: 'default', status: 'completed', importedCount: 5 }]),
      },
      syncHistory: { list: vi.fn().mockResolvedValue([]) },
      activities: { list: vi.fn().mockResolvedValue([{ id: 'strava:1', name: 'Morning Ride' }]) },
      activityRoutes: {
        list: vi.fn().mockResolvedValue([{ activityId: 'strava:1', coordinates: [] }]),
      },
      routeGeometry: { list: vi.fn().mockResolvedValue([]) },
      savedPlaces: { list: vi.fn().mockResolvedValue([]) },
      trails: { list: vi.fn().mockResolvedValue([]) },
      plannedRoutes: { list: vi.fn().mockResolvedValue([]) },
    } as unknown as TrailroamRepositories;

    TestBed.configureTestingModule({
      providers: [
        LocalDataService,
        {
          provide: TRAILROAM_REPOSITORIES,
          useValue: repositories,
        },
      ],
    });

    const backup = await TestBed.inject(LocalDataService).backup();

    expect(backup.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(backup.exportedAt).toBeTruthy();
    expect(backup.settings).toHaveLength(1);
    expect(backup.accessState).toHaveLength(1);
    expect(backup.syncState).toHaveLength(1);
    expect(backup.activities).toHaveLength(1);
    expect(backup.activityRoutes).toHaveLength(1);
  });

  describe('validateBackup', () => {
    it('should reject null', () => {
      const service = TestBed.inject(LocalDataService);
      expect(() => service.validateBackup(null)).toThrow('Invalid backup file: not an object.');
    });

    it('should reject object without schemaVersion', () => {
      const service = TestBed.inject(LocalDataService);
      expect(() => service.validateBackup({} as any)).toThrow('missing or invalid schemaVersion');
    });

    it('should reject unsupported future schema version', () => {
      const service = TestBed.inject(LocalDataService);
      expect(() =>
        service.validateBackup({
          schemaVersion: 999,
          settings: [],
          accessState: [],
          syncState: [],
          activities: [],
          activityRoutes: [],
        } as any),
      ).toThrow('Unsupported backup schema version');
    });

    it('should reject object without settings array', () => {
      const service = TestBed.inject(LocalDataService);
      expect(() => service.validateBackup({ schemaVersion: 1 } as any)).toThrow(
        'missing or invalid settings',
      );
    });

    it('should reject invalid top-level shape (string instead of object)', () => {
      const service = TestBed.inject(LocalDataService);
      expect(() => service.validateBackup('not-an-object')).toThrow('not an object');
    });

    it('should reject invalid record shape in settings (missing createdAt)', () => {
      const service = TestBed.inject(LocalDataService);
      expect(() =>
        service.validateBackup({
          schemaVersion: 1,
          settings: [{ id: 'default' }],
          accessState: [],
          syncState: [],
          activities: [],
          activityRoutes: [],
        } as any),
      ).not.toThrow();
    });

    it('should accept valid backup', () => {
      const service = TestBed.inject(LocalDataService);
      const backup = service.validateBackup({
        schemaVersion: 1,
        settings: [],
        accessState: [],
        syncState: [],
        activities: [],
        activityRoutes: [],
      });
      expect(backup.schemaVersion).toBe(1);
    });
  });

  describe('restore', () => {
    it('should clear all tables and restore data from backup', async () => {
      const settingsClear = vi.fn().mockResolvedValue(undefined);
      const accessStateClear = vi.fn().mockResolvedValue(undefined);
      const syncStateClear = vi.fn().mockResolvedValue(undefined);
      const activitiesClear = vi.fn().mockResolvedValue(undefined);
      const activityRoutesClear = vi.fn().mockResolvedValue(undefined);
      const routeGeometryClear = vi.fn().mockResolvedValue(undefined);

      const settingsPut = vi.fn().mockResolvedValue('default');
      const accessStatePut = vi.fn().mockResolvedValue('default');
      const syncStatePut = vi.fn().mockResolvedValue('default');
      const activitiesPut = vi.fn().mockResolvedValue('strava:1');
      const activityRoutesPut = vi.fn().mockResolvedValue('strava:1');

      const syncHistoryClear = vi.fn().mockResolvedValue(undefined);
      const savedPlacesClear = vi.fn().mockResolvedValue(undefined);
      const savedPlacesPut = vi.fn().mockResolvedValue('place:1');
      const plannedRoutesClear = vi.fn().mockResolvedValue(undefined);
      const plannedRoutesPut = vi.fn().mockResolvedValue('planned:1');
      const repositories = {
        settings: { clear: settingsClear, put: settingsPut },
        accessState: { clear: accessStateClear, put: accessStatePut },
        syncState: { clear: syncStateClear, put: syncStatePut },
        syncHistory: { clear: syncHistoryClear },
        activities: { clear: activitiesClear, put: activitiesPut },
        activityRoutes: { clear: activityRoutesClear, put: activityRoutesPut },
        routeGeometry: { clear: routeGeometryClear },
        savedPlaces: { clear: savedPlacesClear, put: savedPlacesPut },
        trails: {
          clear: vi.fn().mockResolvedValue(undefined),
          put: vi.fn().mockResolvedValue('trail:1'),
        },
        plannedRoutes: {
          clear: plannedRoutesClear,
          put: plannedRoutesPut,
        },
        atomically: (work: () => Promise<unknown>) => work(),
      } as unknown as TrailroamRepositories;

      TestBed.configureTestingModule({
        providers: [
          LocalDataService,
          {
            provide: TRAILROAM_REPOSITORIES,
            useValue: repositories,
          },
        ],
      });

      const now = '2025-01-01T00:00:00Z';
      const backup: TrailroamBackupFile = {
        schemaVersion: 1,
        exportedAt: now,
        settings: [{ id: 'default', mapProvider: 'openfreemap', createdAt: now, updatedAt: now }],
        accessState: [{ id: 'default', status: 'beta_unrestricted', updatedAt: now }],
        syncState: [{ id: 'default', status: 'completed' }],
        activities: [
          {
            id: 'strava:1',
            provider: 'strava',
            providerActivityId: '1',
            name: 'Morning Ride',
            sportType: 'Ride',
            activityCategory: 'ride',
            startDate: now,
            hasRoute: true,
            routeSyncStatus: 'route_synced',
            importedAt: now,
            updatedAt: now,
          },
        ],
        activityRoutes: [
          {
            activityId: 'strava:1',
            providerActivityId: '1',
            simplifiedCoordinates: [[19.9, 50.05]],
            simplifiedPointCount: 1,
            pointCount: 1,
            syncedAt: '2025-01-01T00:00:00Z',
            updatedAt: '2025-01-01T00:00:00Z',
          },
        ],
        savedPlaces: [
          {
            id: 'place:1',
            name: 'Kraków',
            latitude: 50.0614,
            longitude: 19.9372,
            createdAt: now,
            updatedAt: now,
          },
        ],
        plannedRoutes: [
          {
            id: 'planned:1',
            name: 'Drawn Loop',
            coordinates: [
              [19.9, 50.05],
              [19.91, 50.06],
            ],
            sportType: 'Ride',
            activityCategory: 'ride',
            distanceMeters: 1234.5,
            pointCount: 2,
            createdAt: now,
            updatedAt: now,
          },
        ],
      };

      const result = await TestBed.inject(LocalDataService).restore(backup);

      expect(settingsClear).toHaveBeenCalledOnce();
      expect(accessStateClear).toHaveBeenCalledOnce();
      expect(syncStateClear).toHaveBeenCalledOnce();
      expect(activitiesClear).toHaveBeenCalledOnce();
      expect(activityRoutesClear).toHaveBeenCalledOnce();
      expect(routeGeometryClear).toHaveBeenCalledOnce();
      expect(savedPlacesClear).toHaveBeenCalledOnce();
      expect(plannedRoutesClear).toHaveBeenCalledOnce();

      expect(settingsPut).toHaveBeenCalledOnce();
      expect(accessStatePut).toHaveBeenCalledOnce();
      expect(syncStatePut).toHaveBeenCalledOnce();
      expect(activitiesPut).toHaveBeenCalledOnce();
      expect(activityRoutesPut).toHaveBeenCalledOnce();
      expect(savedPlacesPut).toHaveBeenCalledOnce();
      expect(plannedRoutesPut).toHaveBeenCalledOnce();

      expect(result.settingsCount).toBe(1);
      expect(result.accessStateCount).toBe(1);
      expect(result.syncStateCount).toBe(1);
      expect(result.activitiesCount).toBe(1);
      expect(result.activityRoutesCount).toBe(1);
      expect(result.routeGeometryCount).toBe(0);
      expect(result.savedPlacesCount).toBe(1);
      expect(result.plannedRoutesCount).toBe(1);
    });

    /** Minimal repository double for restore(): every table needs clear+put, all resolving. */
    function restoreRepositories() {
      const repo = () => ({ clear: vi.fn().mockResolvedValue(undefined), put: vi.fn().mockResolvedValue('id') });
      const repositories = {
        settings: repo(),
        accessState: repo(),
        syncState: repo(),
        syncHistory: { clear: vi.fn().mockResolvedValue(undefined) },
        activities: repo(),
        activityRoutes: repo(),
        routeGeometry: repo(),
        savedPlaces: repo(),
        trails: repo(),
        plannedRoutes: repo(),
        atomically: (work: () => Promise<unknown>) => work(),
      } as unknown as TrailroamRepositories;
      TestBed.configureTestingModule({
        providers: [
          LocalDataService,
          { provide: TRAILROAM_REPOSITORIES, useValue: repositories },
        ],
      });
      return { repositories };
    }

    it('preserves waypointIndices on a restored routed planned route', async () => {
      const { repositories } = restoreRepositories();
      const now = '2025-01-01T00:00:00Z';
      const routedRoute = {
        id: 'planned:routed',
        name: 'Routed Loop',
        coordinates: [
          [19.9, 50.05],
          [19.905, 50.055],
          [19.91, 50.06],
          [19.915, 50.065],
          [19.92, 50.04],
        ],
        sportType: 'Ride',
        activityCategory: 'ride',
        distanceMeters: 4321,
        pointCount: 5,
        elevations: [100, 102, 101, 103, 99],
        waypointIndices: [0, 2, 4],
        createdAt: now,
        updatedAt: now,
      };

      const result = await TestBed.inject(LocalDataService).restore({
        schemaVersion: 1,
        exportedAt: now,
        settings: [],
        accessState: [],
        syncState: [],
        activities: [],
        activityRoutes: [],
        savedPlaces: [],
        plannedRoutes: [routedRoute],
      });

      expect(result.plannedRoutesCount).toBe(1);
      expect(repositories.plannedRoutes.put).toHaveBeenCalledOnce();
      expect(repositories.plannedRoutes.put).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'planned:routed', waypointIndices: [0, 2, 4] }),
      );
    });

    it('drops planned routes with malformed waypointIndices', async () => {
      const { repositories } = restoreRepositories();
      const now = '2025-01-01T00:00:00Z';
      const base = {
        name: 'Broken',
        sportType: 'Ride',
        activityCategory: 'ride',
        distanceMeters: 100,
        createdAt: now,
        updatedAt: now,
      };
      const threeCoords = [
        [19.9, 50.05],
        [19.905, 50.055],
        [19.91, 50.06],
      ];

      const result = await TestBed.inject(LocalDataService).restore({
        schemaVersion: 1,
        exportedAt: now,
        settings: [],
        accessState: [],
        syncState: [],
        activities: [],
        activityRoutes: [],
        savedPlaces: [],
        plannedRoutes: [
          // Not anchored to the first coordinate.
          { ...base, id: 'planned:not-anchored', coordinates: threeCoords, pointCount: 3, waypointIndices: [1, 2] },
          // Out-of-range index.
          {
            ...base,
            id: 'planned:out-of-range',
            coordinates: threeCoords.slice(0, 2),
            pointCount: 2,
            waypointIndices: [0, 5],
          },
          // Non-integer / not strictly ascending.
          {
            ...base,
            id: 'planned:non-integer',
            coordinates: threeCoords,
            pointCount: 3,
            waypointIndices: [0, 1.5, 2],
          },
          // Not an array at all.
          { ...base, id: 'planned:not-array', coordinates: threeCoords, pointCount: 3, waypointIndices: '0,2' },
        ],
      });

      expect(result.plannedRoutesCount).toBe(0);
      expect(repositories.plannedRoutes.put).not.toHaveBeenCalled();
    });
  });
});
