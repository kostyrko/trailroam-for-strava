import type { SidebarTrailItem } from '../map/map-activity-panel.component';
import type { MapRouteFeature } from '../map/mock-routes';
import type { ActivityRecord, TrailRecord } from '../storage/storage.models';

/**
 * Adapts Logbook records to the route-rich item consumed by the shared trail detail panel.
 * Aggregate values include every known trail member; the mini-map receives only members with
 * route metadata, so missing geometry never becomes a fabricated route.
 */
export function toLogbookSidebarTrailItem(
  trail: TrailRecord,
  activities: ActivityRecord[],
  routeFeatures: MapRouteFeature[],
): SidebarTrailItem {
  const byId = new Map(activities.map((activity) => [activity.id, activity]));
  const members = trail.activityIds
    .map((id) => byId.get(id))
    .filter((activity): activity is ActivityRecord => activity !== undefined)
    .sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());
  const routesById = new Map(routeFeatures.map((route) => [route.activityId, route]));
  const memberActivities = members.flatMap((member) => {
    const route = routesById.get(member.id);
    return route ? [route] : [];
  });
  const dates = members.map((member) => member.startDate);

  return {
    trail,
    memberActivities,
    totalDistanceMeters: members.reduce((sum, member) => sum + (member.distanceMeters ?? 0), 0),
    totalMovingSeconds: members.reduce((sum, member) => sum + (member.movingTimeSeconds ?? 0), 0),
    firstDate: dates[0] ?? trail.createdAt,
    lastDate: dates[dates.length - 1] ?? trail.createdAt,
  };
}
