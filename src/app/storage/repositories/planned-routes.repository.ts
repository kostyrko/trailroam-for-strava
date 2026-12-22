import { TrailroamDatabase } from '../db';
import type { PlannedRouteRecord } from '../storage.models';

/**
 * Repository for {@link PlannedRouteRecord} — planned routes drawn in the Trail Creator.
 * Mirrors the surface of {@link TrailsRepository}: direct table access stays inside the storage
 * layer, and feature services consume these methods rather than touching Dexie.
 */
export class PlannedRoutesRepository {
  constructor(private readonly db: TrailroamDatabase) {}

  async put(route: PlannedRouteRecord): Promise<string> {
    return this.db.planned_routes.put(route);
  }

  /** Delete an imported plan, optionally replacing it with a new creator route atomically. */
  async removeImportedPlan(id: string, replacement?: PlannedRouteRecord): Promise<void> {
    const db = this.db;
    await db.transaction(
      'rw',
      [db.activities, db.activity_routes, db.route_geometry, db.planned_routes],
      async () => {
        const activity = await db.activities.get(id);
        if (activity?.provider !== 'local' || activity.activityStatus !== 'planned') {
          throw new Error('Imported planned activity no longer available');
        }
        if (replacement) await db.planned_routes.add(replacement);
        await db.activity_routes.delete(id);
        await db.route_geometry.delete(id);
        await db.activities.delete(id);
      },
    );
  }

  async get(id: string): Promise<PlannedRouteRecord | undefined> {
    return this.db.planned_routes.get(id);
  }

  async delete(id: string): Promise<void> {
    await this.db.planned_routes.delete(id);
  }

  /** Newest first (ordered by `createdAt` descending). */
  async list(): Promise<PlannedRouteRecord[]> {
    return this.db.planned_routes.orderBy('createdAt').reverse().toArray();
  }

  async count(): Promise<number> {
    return this.db.planned_routes.count();
  }

  async clear(): Promise<void> {
    await this.db.planned_routes.clear();
  }
}
