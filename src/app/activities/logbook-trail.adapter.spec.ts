import { describe, expect, it } from 'vitest';
import { toLogbookSidebarTrailItem } from './logbook-trail.adapter';
import type { ActivityRecord, ActivityRouteRecord, TrailRecord } from '../storage/storage.models';
import type { MapRouteFeature } from '../map/mock-routes';

function activity(id: string, startDate: string, distanceMeters = 1_000): ActivityRecord {
  return {
    id, provider: 'strava', providerActivityId: id, name: id, sportType: 'Ride',
    activityCategory: 'ride', startDate, distanceMeters, movingTimeSeconds: 600,
    hasRoute: true, routeSyncStatus: 'route_synced', importedAt: startDate, updatedAt: startDate,
  };
}

function feature(record: ActivityRecord): MapRouteFeature {
  const route: ActivityRouteRecord = {
    activityId: record.id, providerActivityId: record.providerActivityId,
    simplifiedCoordinates: [[19, 50], [20, 51]], simplifiedPointCount: 2, pointCount: 2,
    syncedAt: record.startDate, updatedAt: record.startDate,
  };
  return { activityId: record.id, activity: record, route, coordinates: route.simplifiedCoordinates, name: record.name };
}

describe('toLogbookSidebarTrailItem', () => {
  it('orders members chronologically, aggregates all members, and omits missing route features', () => {
    const early = activity('early', '2026-05-01T08:00:00Z', 1_000);
    const late = activity('late', '2026-05-03T08:00:00Z', 2_000);
    const trail: TrailRecord = { id: 'trail:1', name: 'Weekend', activityIds: ['late', 'early'], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };

    const result = toLogbookSidebarTrailItem(trail, [late, early], [feature(early)]);

    expect(result.memberActivities.map((route) => route.activityId)).toEqual(['early']);
    expect(result.totalDistanceMeters).toBe(3_000);
    expect(result.totalMovingSeconds).toBe(1_200);
    expect(result.firstDate).toBe(early.startDate);
    expect(result.lastDate).toBe(late.startDate);
  });

  it('preserves a planned route when it has route metadata', () => {
    const planned = activity('planned:1', '2026-06-01T08:00:00Z');
    planned.provider = 'local';
    planned.activityStatus = 'planned';
    const trail: TrailRecord = { id: 'trail:planned', name: 'Plan', activityIds: [planned.id], createdAt: planned.startDate, updatedAt: planned.startDate };

    const result = toLogbookSidebarTrailItem(trail, [planned], [feature(planned)]);

    expect(result.memberActivities[0]?.activity.activityStatus).toBe('planned');
    expect(result.firstDate).toBe(planned.startDate);
  });
});
