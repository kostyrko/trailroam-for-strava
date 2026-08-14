import { Injectable, computed, inject, signal } from '@angular/core';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import type { PlannedRouteRecord, RouteBounds } from '../storage/storage.models';
import { generateId } from '../shared/uuid';
import { logger } from '../shared/logger';
import { DataRefreshService } from '../shared/data-refresh.service';
import { mapSportTypeToCategory } from '../shared/activity-category';
import { calculateBounds } from '../strava/route-coordinate-utils';
import { computeRouteDistanceMeters } from '../shared/formatters/route-distance';
import { ElevationService } from '../shared/elevation.service';

/** Total positive elevation gain (metres) across a per-waypoint elevation profile. */
function computeElevationGainMeters(elevations: number[]): number {
  let gain = 0;
  for (let i = 1; i < elevations.length; i++) {
    const delta = elevations[i] - elevations[i - 1];
    if (delta > 0) {
      gain += delta;
    }
  }
  return Math.round(gain);
}

/**
 * Drawing mode the user is currently in within the Trail Creator.
 * - `'idle'`       — creator mode off, no in-progress geometry.
 * - `'linestring'` — user clicks to add waypoints; segments connect them.
 */
export type TrailCreatorMode = 'idle' | 'linestring';

/**
 * Input for {@link TrailCreatorService.save}. The chosen sport determines the stored
 * `activityCategory` (derived via {@link mapSportTypeToCategory}).
 */
export interface SavePlannedRouteInput {
  name: string;
  sportType: string;
  /** ISO 8601 date the user has planned the route for. */
  date: string;
}

/**
 * Orchestrates Trail Creator session state and persistence. Holds the in-progress drawing
 * (mode + coordinates) in signals, computes derived stats (distance, point count, canSave),
 * and persists a finished route as a {@link PlannedRouteRecord} through the repository.
 *
 * The service owns no map or DOM concerns — a sibling {@code TrailDrawController} (T-208) reads
 * Terra Draw snapshot changes and pushes them here via {@link setCoordinates}. UI components read
 * the readonly signals.
 */
@Injectable({ providedIn: 'root' })
export class TrailCreatorService {
  private readonly repositories = inject(TRAILROAM_REPOSITORIES);
  private readonly dataRefresh = inject(DataRefreshService);
  private readonly elevationService = inject(ElevationService);

  private readonly _mode = signal<TrailCreatorMode>('idle');
  private readonly _coordinates = signal<[number, number][]>([]);
  private readonly _canUndo = signal<boolean>(false);
  /** The planned route currently being edited, or `null` when creating a new route. */
  private readonly _editingRoute = signal<PlannedRouteRecord | null>(null);

  /** Current drawing mode. `'idle'` when the creator is not active. */
  readonly mode = this._mode.asReadonly();
  /** In-progress polyline as `[lng, lat]` pairs. Empty when idle or after a reset. */
  readonly coordinates = this._coordinates.asReadonly();

  /** True while the creator is editing an existing planned route (vs. creating a new one). */
  readonly isEditing = computed(() => this._editingRoute() !== null);
  /** The planned route currently being edited, or `null`. */
  readonly editingRoute = this._editingRoute.asReadonly();

  /** Total in-progress length in metres. 0 when fewer than two points have been drawn. */
  readonly distanceMeters = computed(() => computeRouteDistanceMeters(this._coordinates()));

  /** Number of points currently in {@link coordinates}. */
  readonly pointCount = computed(() => this._coordinates().length);

  /** True when the in-progress geometry has at least two points (the minimum for a route). */
  readonly canSave = computed(() => this._coordinates().length >= 2);

  /** True when the user has drawn anything that would be lost on cancel/reset. */
  readonly isDirty = computed(() => this._coordinates().length > 0);

  /**
   * Whether the draw controller can undo the last action (e.g. remove the last waypoint). Driven
   * by Terra Draw's history stack via {@link setCanUndo}; the toolbar uses it to enable/disable
   * the Undo button honestly — when false, undo is genuinely unavailable, not just hidden.
   */
  readonly canUndo = this._canUndo.asReadonly();

  /**
   * Enters a drawing mode. Clears any prior in-progress geometry so the user starts fresh.
   */
  begin(mode: Exclude<TrailCreatorMode, 'idle'>): void {
    this._coordinates.set([]);
    this._canUndo.set(false);
    this._mode.set(mode);
    this._editingRoute.set(null);
  }

  /**
   * Starts editing an existing planned route: seeds the session with the route's coordinates and
   * marks the session as an edit so {@link save} updates the existing record (keeping its id and
   * creation date) instead of creating a new one.
   */
  beginEdit(route: PlannedRouteRecord): void {
    this._coordinates.set(route.coordinates);
    this._canUndo.set(false);
    this._mode.set('linestring');
    this._editingRoute.set(route);
  }

  /**
   * Replaces the in-progress coordinates. Called by the draw controller whenever Terra Draw's
   * snapshot changes. Coordinates must be `[lng, lat]` pairs.
   */
  setCoordinates(coordinates: [number, number][]): void {
    this._coordinates.set(coordinates);
  }

  /**
   * Updates whether undo is available. Called by the draw controller from Terra Draw's history
   * listener whenever the undo stack changes.
   */
  setCanUndo(canUndo: boolean): void {
    this._canUndo.set(canUndo);
  }

  /**
   * Drops all in-progress geometry but keeps the current drawing mode active, so the user can
   * start drawing again without re-entering the mode. Undo is disabled because the in-progress
   * history is discarded along with the geometry.
   */
  clear(): void {
    this._coordinates.set([]);
    this._canUndo.set(false);
  }

  /**
   * Returns to idle: drops mode and any in-progress geometry. Used when the user exits the
   * creator entirely (cancel/dismiss), in contrast to {@link clear} which keeps the mode active.
   */
  reset(): void {
    this._mode.set('idle');
    this._coordinates.set([]);
    this._canUndo.set(false);
    this._editingRoute.set(null);
  }

  /**
   * Persists the in-progress geometry as a planned route and returns the created record.
   * Returns `null` if the route cannot be saved (name empty, or fewer than two points).
   * On success, emits a data-refresh and resets the session to idle.
   */
  async save(input: SavePlannedRouteInput): Promise<PlannedRouteRecord | null> {
    const trimmedName = input.name.trim();
    if (!trimmedName || !this.canSave()) {
      return null;
    }

    const coordinates = this._coordinates();
    const now = new Date().toISOString();
    // When editing an existing route, keep its id and creation date so the update overwrites the
    // same record; otherwise create a brand-new one.
    const editing = this._editingRoute();
    // Elevation is best-effort: if the lookup fails (offline / provider down) the route still
    // saves without an elevation profile rather than blocking the user's save.
    const elevations = await this.elevationService.getElevations(coordinates);
    const hasElevations = elevations.length === coordinates.length && coordinates.length > 0;
    const record: PlannedRouteRecord = {
      id: editing?.id ?? `planned:${generateId()}`,
      name: trimmedName,
      coordinates,
      sportType: input.sportType,
      activityCategory: mapSportTypeToCategory(input.sportType),
      distanceMeters: this.distanceMeters(),
      pointCount: coordinates.length,
      elevations: hasElevations ? elevations : undefined,
      elevationGainMeters: hasElevations ? computeElevationGainMeters(elevations) : undefined,
      bounds: calculateBounds(coordinates) as RouteBounds | undefined,
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
    };

    try {
      await this.repositories.plannedRoutes.put(record);
      this.dataRefresh.emitRefresh();
      this.reset();
      return record;
    } catch (err) {
      logger.error('Failed to save planned route:', err);
      throw err;
    }
  }
}
