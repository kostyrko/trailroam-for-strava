import { MAX_GAP_METERS } from './recorded-routes';
import type { MapRouteFeature } from './mock-routes';

const METERS_PER_DEGREE = 111_320;

export interface VisitSearch {
  longitude: number;
  latitude: number;
  radiusMeters: number;
  /** Name of the saved place the search started from. */
  placeName?: string;
}

/** Activities that passed within the radius of a point, newest first. */
export function findVisits(routes: MapRouteFeature[], search: VisitSearch): MapRouteFeature[] {
  return routes
    .filter((route) => passesNear(route.coordinates, search))
    .sort((a, b) => b.activity.startDate.localeCompare(a.activity.startDate));
}

function passesNear(coordinates: [number, number][], search: VisitSearch): boolean {
  const scaleX = METERS_PER_DEGREE * Math.cos((search.latitude * Math.PI) / 180);
  const radius = search.radiusMeters;
  let previous: [number, number] | null = null;
  for (const [lng, lat] of coordinates) {
    // Metres east and north of the searched point, which is therefore at 0, 0.
    const x = (lng - search.longitude) * scaleX;
    const y = (lat - search.latitude) * METERS_PER_DEGREE;
    if (Math.hypot(x, y) <= radius) return true;
    if (previous) {
      const [px, py] = previous;
      const dx = x - px;
      const dy = y - py;
      const lengthSquared = dx * dx + dy * dy;
      if (lengthSquared > 0 && lengthSquared <= MAX_GAP_METERS ** 2) {
        const t = Math.min(1, Math.max(0, -(px * dx + py * dy) / lengthSquared));
        if (Math.hypot(px + t * dx, py + t * dy) <= radius) return true;
      }
    }
    previous = [x, y];
  }
  return false;
}
