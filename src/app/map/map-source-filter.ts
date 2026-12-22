import type { MapRouteFeature } from './mock-routes';

export type MapSource = 'strava' | 'imported' | 'planned' | 'trail';

export function matchesMapSource(
  route: MapRouteFeature,
  sources: ReadonlySet<MapSource>,
  inTrail: boolean,
): boolean {
  if (!sources.size) return true;
  if (inTrail) return sources.has('trail');

  const isStrava = route.activity.provider === 'strava';
  const isPlanned = route.activity.activityStatus === 'planned';
  return (
    (sources.has('strava') && isStrava) ||
    (sources.has('imported') && !isStrava && !isPlanned) ||
    (sources.has('planned') && isPlanned)
  );
}
