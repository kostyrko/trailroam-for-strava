import type { MapRouteFeature } from './mock-routes';
import { recordedRoutes } from './recorded-routes';
import { findVisits } from './visits';

function route(id: string, coordinates: [number, number][], activity = {}): MapRouteFeature {
  return {
    activityId: id,
    coordinates,
    activity: { id, startDate: '2026-01-01T00:00:00Z', sportType: 'Ride', ...activity },
  } as MapRouteFeature;
}

const search = { longitude: 19, latitude: 50, radiusMeters: 50 };
const ids = (routes: MapRouteFeature[]) => routes.map((r) => r.activityId);

describe('findVisits', () => {
  it('finds tracks that pass within the radius, newest first', () => {
    const near: [number, number][] = [[19.0003, 50], [19.1, 50]];
    const routes = [
      route('old', near, { startDate: '2024-01-01T00:00:00Z' }),
      route('far', [[19.002, 50], [19.003, 50]]),
      route('new', near, { startDate: '2025-01-01T00:00:00Z' }),
    ];
    expect(ids(findVisits(routes, search))).toEqual(['new', 'old']);
  });

  it('counts a track that passes between two recorded points', () => {
    expect(findVisits([route('a', [[18.997, 50.0002], [19.003, 50.0002]])], search)).toHaveLength(1);
  });

  it('does not count a long gap in the recording', () => {
    expect(findVisits([route('a', [[18.9, 50], [19.1, 50]])], search)).toHaveLength(0);
  });
});

describe('recordedRoutes', () => {
  it('leaves out planned and virtual activities', () => {
    const routes = [
      route('done', [], { activityStatus: 'completed' }),
      route('synced', []),
      route('planned', [], { activityStatus: 'planned' }),
      route('zwift', [], { sportType: 'VirtualRide' }),
    ];
    expect(ids(recordedRoutes(routes))).toEqual(['done', 'synced']);
  });
});
