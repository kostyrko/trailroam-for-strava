import { plannedStartDate } from '../shared/formatters';
import type { ActivityRecord, PlannedRouteRecord } from '../storage/storage.models';

/**
 * Shapes a {@link PlannedRouteRecord} (drawn in the Trail Creator) into an {@link ActivityRecord}
 * so planned trails can reuse the existing activities rendering/detail/export paths. The planned
 * record id is used as the activity id, which keeps lookups and deletions working against
 * `planned_routes`.
 */
export function plannedRouteToActivityRecord(planned: PlannedRouteRecord): ActivityRecord {
  return {
    id: planned.id,
    provider: 'local',
    providerActivityId: planned.id,
    name: planned.name,
    sportType: planned.sportType,
    activityCategory: planned.activityCategory,
    startDate: plannedStartDate(planned),
    distanceMeters: planned.distanceMeters,
    // Present only when the route was saved with elevation support.
    totalElevationGainMeters: planned.elevationGainMeters,
    activityStatus: 'planned',
    hasRoute: true,
    routeSyncStatus: 'route_synced',
    importedAt: planned.createdAt,
    updatedAt: planned.updatedAt,
  };
}
