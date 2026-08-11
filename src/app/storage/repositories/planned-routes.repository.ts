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
