import { plannedRouteToActivityRecord } from './planned-route.adapter';
import type { PlannedRouteRecord } from '../storage/storage.models';

function plannedRoute(): PlannedRouteRecord {
  return {
    id: 'planned:abc',
    name: 'Morning Loop',
    coordinates: [
      [19.9, 50.05],
      [19.91, 50.06],
    ],
    sportType: 'Ride',
    activityCategory: 'ride',
    distanceMeters: 1234,
    pointCount: 2,
    createdAt: '2026-01-15T10:00:00.000Z',
    updatedAt: '2026-01-15T10:00:00.000Z',
  };
}

describe('plannedRouteToActivityRecord', () => {
  it('keeps the planned calendar day separate from the creation timestamp', () => {
    const route = plannedRoute();
    const activity = plannedRouteToActivityRecord({ ...route, plannedDate: '2031-04-15' });
    expect(new Date(activity.startDate)).toEqual(new Date(2031, 3, 15, 12));
    expect(activity.importedAt).toBe(route.createdAt);
  });

  it('shapes a planned route into a planned ActivityRecord with the same id', () => {
    const record = plannedRouteToActivityRecord(plannedRoute());

    expect(record.id).toBe('planned:abc');
    expect(record.name).toBe('Morning Loop');
    expect(record.activityStatus).toBe('planned');
    expect(record.provider).toBe('local');
    expect(record.providerActivityId).toBe('planned:abc');
    expect(record.sportType).toBe('Ride');
    expect(record.activityCategory).toBe('ride');
    expect(record.startDate).toBe('2026-01-15T10:00:00.000Z');
    expect(record.distanceMeters).toBe(1234);
    expect(record.hasRoute).toBe(true);
    expect(record.routeSyncStatus).toBe('route_synced');
  });
});
