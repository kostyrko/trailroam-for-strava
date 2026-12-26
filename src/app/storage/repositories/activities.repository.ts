import { TrailroamDatabase } from '../db';
import { ActivityRecord, type ActivityStatus, type RouteSyncStatus } from '../storage.models';

export interface UpsertActivityResult {
  inserted: boolean;
  activity: ActivityRecord;
}

export class ActivitiesRepository {
  constructor(private readonly db: TrailroamDatabase) {}

  async put(activity: ActivityRecord): Promise<string> {
    return this.db.activities.put(activity);
  }

  async get(id: string): Promise<ActivityRecord | undefined> {
    return this.db.activities.get(id);
  }

  async upsert(activity: ActivityRecord): Promise<UpsertActivityResult> {
    const existing = await this.get(activity.id);
    const inserted = existing === undefined;

    const merged: ActivityRecord = existing
      ? {
          ...activity,
          hasRoute: existing.hasRoute,
          routeSyncStatus: existing.routeSyncStatus,
          importedAt: existing.importedAt,
          updatedAt: new Date().toISOString(),
        }
      : activity;

    await this.put(merged);
    return { inserted, activity: merged };
  }

  async updateRouteSyncStatus(id: string, hasRoute: boolean, routeSyncStatus: RouteSyncStatus): Promise<void> {
    await this.db.activities.update(id, { hasRoute, routeSyncStatus, updatedAt: new Date().toISOString() });
  }

  /**
   * Merges performance-stream aggregates (HR avg/max/min, max speed, avg temperature)
   * onto an activity. Only provided keys are written, so absent sensor data never erases
   * a previously-stored value.
   */
  async updateStreamStats(
    id: string,
    stats: Partial<Pick<ActivityRecord, 'averageHeartrateBpm' | 'maxHeartrateBpm' | 'minHeartrateBpm' | 'maxSpeedMetersPerSecond' | 'averageTemperatureCelsius'>>,
  ): Promise<void> {
    const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    for (const [k, v] of Object.entries(stats)) {
      if (v !== undefined) patch[k] = v;
    }
    await this.db.activities.update(id, patch);
  }

  async updateName(id: string, name: string): Promise<void> {
    await this.db.activities.update(id, { name, updatedAt: new Date().toISOString() });
  }

  async updateMetadata(
    id: string,
    data: { name: string; sportType: string; activityStatus?: ActivityStatus },
  ): Promise<void> {
    await this.db.activities.update(id, {
      name: data.name,
      sportType: data.sportType,
      activityStatus: data.activityStatus,
      updatedAt: new Date().toISOString(),
    });
  }

  async delete(id: string): Promise<void> {
    await this.db.activities.delete(id);
  }

  /** Deletes activities together with their map routes and full GPS tracks, all or nothing. */
  async deleteWithTracks(ids: string[]): Promise<void> {
    const { activities, activity_routes, route_geometry } = this.db;
    await this.db.transaction('rw', activities, activity_routes, route_geometry, async () => {
      await activities.bulkDelete(ids);
      await activity_routes.bulkDelete(ids);
      await route_geometry.bulkDelete(ids);
    });
  }

  /**
   * Deletes routes and GPS tracks whose activity no longer exists. Versions before 2.0.1 left
   * tracks behind when an activity was deleted.
   */
  async deleteOrphanedTracks(): Promise<void> {
    const { activities, activity_routes, route_geometry } = this.db;
    await this.db.transaction('rw', activities, activity_routes, route_geometry, async () => {
      const kept = new Set(await activities.toCollection().primaryKeys());
      for (const table of [activity_routes, route_geometry]) {
        const ids = await table.toCollection().primaryKeys();
        await table.bulkDelete(ids.filter((id) => !kept.has(id)));
      }
    });
  }

  async list(): Promise<ActivityRecord[]> {
    return this.db.activities.orderBy('startDate').reverse().toArray();
  }

  async listPage(page: number, pageSize: number): Promise<ActivityRecord[]> {
    return this.db.activities
      .orderBy('startDate')
      .reverse()
      .offset((page - 1) * pageSize)
      .limit(pageSize)
      .toArray();
  }

  async count(): Promise<number> {
    return this.db.activities.count();
  }

  async countWithRouteSyncStatus(status: RouteSyncStatus): Promise<number> {
    return this.db.activities.where('routeSyncStatus').equals(status).count();
  }

  async clear(): Promise<void> {
    await this.db.activities.clear();
  }
}
