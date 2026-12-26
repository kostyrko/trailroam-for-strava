export const DATABASE_SCHEMA_VERSION = 7;
export const DEFAULT_RECORD_ID = 'default';

export type ActivityCategory =
  | 'ride'
  | 'run'
  | 'walk'
  | 'hike'
  | 'water'
  | 'paddling'
  | 'winter'
  | 'winter_sport'
  | 'mountaineering'
  | 'other';

export type RouteSyncStatus =
  | 'not_attempted'
  | 'fetching'
  | 'route_synced'
  | 'no_route'
  | 'empty_route'
  | 'route_failed'
  | 'invalid_coordinates'
  | 'skipped'
  | 'rate_limited';

export type ActivityProvider = 'strava' | 'local';
export type ActivityStatus = 'completed' | 'planned';

export interface ActivityRecord {
  id: string;
  provider: ActivityProvider;
  providerActivityId: string;
  name: string;
  sportType: string;
  activityCategory: ActivityCategory;
  startDate: string;
  startDateLocal?: string;
  distanceMeters?: number;
  movingTimeSeconds?: number;
  elapsedTimeSeconds?: number;
  totalElevationGainMeters?: number;
  averageSpeedMetersPerSecond?: number;
  maxSpeedMetersPerSecond?: number;
  activityStatus?: ActivityStatus;
  averageHeartrateBpm?: number;
  maxHeartrateBpm?: number;
  minHeartrateBpm?: number;
  averageTemperatureCelsius?: number;
  hasRoute: boolean;
  routeSyncStatus: RouteSyncStatus;
  sourceUrl?: string;
  importedAt: string;
  updatedAt: string;
}

export interface RouteBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface ActivityRouteRecord {
  activityId: string;
  providerActivityId: string;
  simplifiedCoordinates: [number, number][];
  simplifiedPointCount: number;
  pointCount: number;
  bounds?: RouteBounds;
  syncedAt: string;
  updatedAt: string;
}

export interface RouteGeometryRecord {
  activityId: string;
  providerActivityId: string;
  coordinates: [number, number][];
  elevations?: number[];
  cumulativeDistances?: number[];
  syncedAt: string;
  updatedAt: string;
}

export type SyncStatus =
  | 'idle'
  | 'checking_session'
  | 'fetching_activities'
  | 'fetching_routes'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface SyncStateRecord {
  id: typeof DEFAULT_RECORD_ID;
  status: SyncStatus;
  startedAt?: string;
  completedAt?: string;
  lastSuccessfulSyncAt?: string;
  lastActivityFetchAt?: string;
  totalActivitiesSeen?: number;
  importedCount?: number;
  updatedCount?: number;
  routesSyncedCount?: number;
  skippedCount?: number;
  failedCount?: number;
  rateLimitedCount?: number;
  currentActivityId?: string;
  lastErrorCode?: string;
  lastErrorMessage?: string;
}

export interface BackupReminder {
  everyDays: number;
  /** Local time of day, HH:mm. */
  time: string;
  /** ISO 8601 UTC timestamp of the next reminder. */
  nextAt: string;
}

export interface SettingsRecord {
  id: typeof DEFAULT_RECORD_ID;
  mapProvider: 'openfreemap';
  preferredDefaultRoute?: 'map' | 'activities';
  dismissedSyncAt?: string;
  dismissedLocalDataNoticeAt?: string;
  autoFilterHintCount?: number;
  mapExplorerPanelExpanded?: boolean;
  /** Explicit routing-profile choices, remembered separately for each selected sport type. */
  routingProfileBySportType?: Record<string, string>;
  fetchElevationData?: boolean;
  lastSeenVersion?: string;
  /** When the user last saved a backup file. ISO 8601 UTC timestamp. */
  lastBackupAt?: string;
  /** Set only while the user wants to be reminded to back up. */
  backupReminder?: BackupReminder;
  createdAt: string;
  updatedAt: string;
}

export interface SyncHistoryRecord {
  id: string;
  trigger:
    | 'sync_new_activities'
    | 'sync_missing_routes'
    | 'import_strava_archive'
    | 'clear_and_resync'
    | 'clear_synced_local_data'
    | 'backup_local_data'
    | 'restore_local_data';
  startedAt: string;
  completedAt: string;
  status: 'completed' | 'failed' | 'cancelled';
  importedCount: number;
  updatedCount: number;
  routesSyncedCount: number;
  skippedCount: number;
  failedCount: number;
  rateLimitedCount: number;
  totalActivitiesAfter: number;
  activitiesWithRoutesAfter: number;
  activitiesWithoutRoutesAfter: number;
  errorMessage?: string;
}

export interface AccessStateRecord {
  id: typeof DEFAULT_RECORD_ID;
  status: 'beta_unrestricted' | 'free_limited' | 'unlocked' | 'expired';
  maxVisibleActivities: number | null;
  accessCodeHash?: string;
  unlockedUntil?: string;
  updatedAt: string;
}

/**
 * A place the user saved from the Map Explorer (search result or map click). Stored locally
 * only; never uploaded. Coordinates are `[latitude, longitude]` in decimal degrees.
 */
export interface SavedPlaceRecord {
  id: string;
  /** Confirmed or custom user-facing name. */
  name: string;
  /** Optional free-text notes the user attached to the place. */
  notes?: string;
  /** Original search-provider result name, when the place came from a search. */
  providerName?: string;
  latitude: number;
  longitude: number;
  /** Secondary location text (city/region/country) shown under the name. */
  secondaryLabel?: string;
  /** Stable provider id (e.g. Photon `osm_type`+`osm_id`); used for duplicate detection. */
  providerId?: string;
  /** How the place was created: 'search' (search panel) or 'map-context-menu' (right-click). */
  source?: 'search' | 'map-context-menu';
  /** ISO 8601 UTC timestamp. */
  createdAt: string;
  /** ISO 8601 UTC timestamp. */
  updatedAt: string;
}

/**
 * A user-defined collection of existing activities that together represent a single adventure
 * (for example, a multi-day hike or bikepacking trip). Stored locally only; never uploaded.
 * Activities remain unchanged and independent — deleting a Trail never deletes activities.
 */
export interface TrailRecord {
  id: string;
  /** User-facing name for the trail (e.g. "Tatra Traverse"). */
  name: string;
  /** Optional free-text description. */
  description?: string;
  /** Ordered list of activity IDs that belong to this trail. Preserved in chronological order. */
  activityIds: string[];
  /** ISO 8601 UTC timestamp. */
  createdAt: string;
  /** ISO 8601 UTC timestamp. */
  updatedAt: string;
}

/**
 * A planned route drawn point-to-point by the user in the Trail Creator. Stored
 * locally only; never uploaded. Distinct from {@link ActivityRecord} (which represents a real
 * recorded or imported activity) and from {@link TrailRecord} (which groups existing activities).
 *
 * Coordinates are `[longitude, latitude]` pairs in decimal degrees, matching the convention used
 * by {@link ActivityRouteRecord.simplifiedCoordinates} and {@link RouteGeometryRecord.coordinates}.
 */
export interface PlannedRouteRecord {
  id: string;
  /** User-facing name for the planned route. */
  name: string;
  /** Ordered polyline as `[lng, lat]` pairs. */
  coordinates: [number, number][];
  /** Strava sport-type label (e.g. "Ride", "Run", "Hike"). Used for icon/category mapping. */
  sportType: string;
  /** Derived category matching {@link ActivityRecord.activityCategory}. */
  activityCategory: ActivityCategory;
  /** Great-circle length in metres, computed from coordinates on save. */
  distanceMeters: number;
  /** Number of points in {@link coordinates}. Stored to avoid recomputation. */
  pointCount: number;
  /** Optional bounding box of {@link coordinates}. */
  bounds?: RouteBounds;
  /**
   * Optional terrain elevation in metres for each point in {@link coordinates} (1:1 with the array).
   * Fetched once from a DEM provider at save time; absent when the fetch failed or the route was
   * saved before elevation support. Mirrors {@link RouteGeometryRecord.elevations}.
   */
  elevations?: number[];
  /** Optional total positive elevation gain in metres, derived from {@link elevations}. */
  elevationGainMeters?: number;
  /**
   * Optional indices into {@link coordinates} marking the user's waypoints (clicks): strictly
   * ascending, anchored to the first (0) and last (`coordinates.length - 1`) coordinate. Present
   * only on routes drawn or edited with snap-to-road routing; consumed by edit mode to re-route
   * between the true anchors instead of guessing them from geometry. Optional like
   * {@link elevations} — no schema version bump required.
   */
  waypointIndices?: number[];
  /** Local calendar date chosen in Trail Creator (yyyy-MM-dd). Legacy routes use createdAt. */
  plannedDate?: string;
  /** ISO 8601 UTC timestamp. */
  createdAt: string;
  /** ISO 8601 UTC timestamp. */
  updatedAt: string;
}
