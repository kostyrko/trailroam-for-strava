import type { MapRouteFeature } from './mock-routes';

/**
 * Routes that show where the user has really been: completed activities, without planned routes.
 * Virtual rides and runs are left out, because their GPS tracks lie in places visited on a screen.
 */
export function recordedRoutes(routes: MapRouteFeature[]): MapRouteFeature[] {
  return routes.filter(
    ({ activity }) =>
      (activity.activityStatus ?? 'completed') === 'completed' &&
      !activity.sportType.startsWith('Virtual'),
  );
}

/**
 * Longest gap between two recorded points that is treated as a line. Beyond it the recording was
 * most likely paused, for example during a train ride.
 */
export const MAX_GAP_METERS = 1000;
