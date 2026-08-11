import Dexie, { type Table } from 'dexie';
import {
  type AccessStateRecord,
  type ActivityRecord,
  type ActivityRouteRecord,
  type PlannedRouteRecord,
  type RouteGeometryRecord,
  type SavedPlaceRecord,
  DATABASE_SCHEMA_VERSION,
  type SettingsRecord,
  type SyncHistoryRecord,
  type SyncStateRecord,
  type TrailRecord,
} from './storage.models';

export const DATABASE_NAME = 'trailroam_for_strava';

export class TrailroamDatabase extends Dexie {
  activities!: Table<ActivityRecord, string>;
  activity_routes!: Table<ActivityRouteRecord, string>;
  route_geometry!: Table<RouteGeometryRecord, string>;
  sync_state!: Table<SyncStateRecord, string>;
  settings!: Table<SettingsRecord, string>;
  access_state!: Table<AccessStateRecord, string>;
  sync_history!: Table<SyncHistoryRecord, string>;
  saved_places!: Table<SavedPlaceRecord, string>;
  trails!: Table<TrailRecord, string>;
  planned_routes!: Table<PlannedRouteRecord, string>;

  constructor(databaseName = DATABASE_NAME) {
    super(databaseName);

    const activityRoutesSchema =
      'activityId, providerActivityId, syncedAt, pointCount, simplifiedPointCount';

    this.version(1).stores({
      activities:
        'id, providerActivityId, startDate, sportType, activityCategory, hasRoute, routeSyncStatus',
      activity_routes: activityRoutesSchema,
      sync_state: 'id, status, lastSuccessfulSyncAt',
      settings: 'id, mapProvider, updatedAt',
      access_state: 'id, status, updatedAt',
    });

    this.version(2).stores({
      activities:
        'id, providerActivityId, startDate, sportType, activityCategory, hasRoute, routeSyncStatus',
      activity_routes: activityRoutesSchema,
      sync_state: 'id, status, lastSuccessfulSyncAt',
      settings: 'id, mapProvider, updatedAt',
      access_state: 'id, status, updatedAt',
      sync_history: 'id, trigger, completedAt',
    });

    this.version(3).stores({
      activities:
        'id, providerActivityId, startDate, sportType, activityCategory, hasRoute, routeSyncStatus',
      activity_routes: activityRoutesSchema,
      sync_state: 'id, status, lastSuccessfulSyncAt',
      settings: 'id, mapProvider, updatedAt',
      access_state: 'id, status, updatedAt',
      sync_history: 'id, trigger, completedAt',
    });

    // Versions must be declared contiguously — Dexie runs each upgrade step in order when an
    // existing database is opened, and gaps cause silent migration failures. v4 adds the
    // route_geometry store; v5 adds saved_places; v6 adds trails.
    this.version(4).stores({
      activities:
        'id, providerActivityId, startDate, sportType, activityCategory, hasRoute, routeSyncStatus',
      activity_routes: activityRoutesSchema,
      route_geometry: 'activityId, providerActivityId, syncedAt',
      sync_state: 'id, status, lastSuccessfulSyncAt',
      settings: 'id, mapProvider, updatedAt',
      access_state: 'id, status, updatedAt',
      sync_history: 'id, trigger, completedAt',
    });

    // v5 adds the saved_places store.
    this.version(5).stores({
      activities:
        'id, providerActivityId, startDate, sportType, activityCategory, hasRoute, routeSyncStatus',
      activity_routes: activityRoutesSchema,
      route_geometry: 'activityId, providerActivityId, syncedAt',
      sync_state: 'id, status, lastSuccessfulSyncAt',
      settings: 'id, mapProvider, updatedAt',
      access_state: 'id, status, updatedAt',
      sync_history: 'id, trigger, completedAt',
      saved_places: 'id, providerId, createdAt',
    });

    // v6 adds the trails store.
    this.version(6).stores({
      activities:
        'id, providerActivityId, startDate, sportType, activityCategory, hasRoute, routeSyncStatus',
      activity_routes: activityRoutesSchema,
      route_geometry: 'activityId, providerActivityId, syncedAt',
      sync_state: 'id, status, lastSuccessfulSyncAt',
      settings: 'id, mapProvider, updatedAt',
      access_state: 'id, status, updatedAt',
      sync_history: 'id, trigger, completedAt',
      saved_places: 'id, providerId, createdAt',
      trails: 'id, createdAt',
    });

    // v7 adds the planned_routes store for the Trail Creator feature.
    this.version(DATABASE_SCHEMA_VERSION).stores({
      activities:
        'id, providerActivityId, startDate, sportType, activityCategory, hasRoute, routeSyncStatus',
      activity_routes: activityRoutesSchema,
      route_geometry: 'activityId, providerActivityId, syncedAt',
      sync_state: 'id, status, lastSuccessfulSyncAt',
      settings: 'id, mapProvider, updatedAt',
      access_state: 'id, status, updatedAt',
      sync_history: 'id, trigger, completedAt',
      saved_places: 'id, providerId, createdAt',
      trails: 'id, createdAt',
      planned_routes: 'id, sportType, createdAt',
    });
  }
}
