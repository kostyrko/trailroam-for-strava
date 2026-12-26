import { TrailroamDatabase } from '../db';
import { AccessStateRepository } from './access-state.repository';
import { ActivitiesRepository } from './activities.repository';
import { ActivityRoutesRepository } from './activity-routes.repository';
import { PlannedRoutesRepository } from './planned-routes.repository';
import { RouteGeometryRepository } from './route-geometry.repository';
import { SavedPlacesRepository } from './saved-places.repository';
import { SettingsRepository } from './settings.repository';
import { SyncHistoryRepository } from './sync-history.repository';
import { SyncStateRepository } from './sync-state.repository';
import { TrailsRepository } from './trails.repository';

export interface TrailroamRepositories {
  activities: ActivitiesRepository;
  activityRoutes: ActivityRoutesRepository;
  routeGeometry: RouteGeometryRepository;
  syncState: SyncStateRepository;
  syncHistory: SyncHistoryRepository;
  settings: SettingsRepository;
  accessState: AccessStateRepository;
  savedPlaces: SavedPlacesRepository;
  trails: TrailsRepository;
  plannedRoutes: PlannedRoutesRepository;
  /** Runs repository calls in one transaction: if any of them fails, nothing is changed. */
  atomically<T>(work: () => Promise<T>): Promise<T>;
}

export function createRepositories(db: TrailroamDatabase): TrailroamRepositories {
  return {
    activities: new ActivitiesRepository(db),
    activityRoutes: new ActivityRoutesRepository(db),
    routeGeometry: new RouteGeometryRepository(db),
    syncState: new SyncStateRepository(db),
    syncHistory: new SyncHistoryRepository(db),
    settings: new SettingsRepository(db),
    accessState: new AccessStateRepository(db),
    savedPlaces: new SavedPlacesRepository(db),
    trails: new TrailsRepository(db),
    plannedRoutes: new PlannedRoutesRepository(db),
    atomically: (work) => db.transaction('rw', db.tables, work),
  };
}
