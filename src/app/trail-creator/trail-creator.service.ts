import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import type { PlannedRouteRecord, RouteBounds } from '../storage/storage.models';
import { generateId } from '../shared/uuid';
import { logger } from '../shared/logger';
import { DataRefreshService } from '../shared/data-refresh.service';
import { mapSportTypeToCategory } from '../shared/activity-category';
import { calculateBounds } from '../strava/route-coordinate-utils';
import {
  computeCumulativeDistancesMeters,
  computeRouteDistanceMeters,
} from '../shared/formatters/route-distance';
import { ElevationService } from '../shared/elevation.service';
import type { RoutingProfileId } from './routing/routing.models';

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
 * Derives the indices of {@link waypoints} within {@link coordinates}, matching at 6-decimal
 * precision (~0.1 m) so float noise and adapter rounding cannot break the lookup. Waypoints are
 * the positions the routed geometry actually passes through (the routing provider snaps clicks
 * onto the trail network, so joints carry the snapped coordinates, not the raw clicks). Returns
 * `null` when fewer than two waypoints are given or they cannot be found in order anchored to
 * the route's start and end — callers then omit `waypointIndices` from the saved record.
 */
export function deriveWaypointIndices(
  coordinates: [number, number][],
  waypoints: [number, number][],
): number[] | null {
  if (waypoints.length < 2 || coordinates.length < waypoints.length) {
    return null;
  }
  const key = (coord: [number, number]): string => `${coord[0].toFixed(6)},${coord[1].toFixed(6)}`;
  const indices: number[] = [];
  let cursor = 0;
  for (const waypoint of waypoints) {
    const wanted = key(waypoint);
    let at = -1;
    for (let i = cursor; i < coordinates.length; i++) {
      if (key(coordinates[i]) === wanted) {
        at = i;
        break;
      }
    }
    if (at === -1) {
      return null;
    }
    indices.push(at);
    cursor = at + 1;
  }
  if (indices[0] !== 0 || indices[indices.length - 1] !== coordinates.length - 1) {
    return null;
  }
  return indices;
}

/**
 * Extracts a route's waypoint positions from its stored {@link PlannedRouteRecord.waypointIndices},
 * for seeding edit sessions. Returns `[]` when the record has no valid index list (legacy or
 * straight-line routes).
 */
function waypointsFromRecord(route: PlannedRouteRecord): [number, number][] {
  const indices = route.waypointIndices;
  if (!indices || indices.length < 2 || indices.length > route.coordinates.length) {
    return [];
  }
  const waypoints: [number, number][] = [];
  for (let i = 0; i < indices.length; i++) {
    const index = indices[i];
    if (!Number.isInteger(index) || index < 0 || index >= route.coordinates.length) {
      return [];
    }
    if (i > 0 && index <= indices[i - 1]) {
      return [];
    }
    waypoints.push(route.coordinates[index]);
  }
  if (indices[0] !== 0 || indices[indices.length - 1] !== route.coordinates.length - 1) {
    return [];
  }
  return waypoints;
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

  private readonly _saving = signal(false);
  readonly saving = this._saving.asReadonly();
  private importedId: string | null = null;
  private readonly _mode = signal<TrailCreatorMode>('idle');
  private readonly _coordinates = signal<[number, number][]>([]);
  private readonly _canUndo = signal<boolean>(false);
  /** The planned route currently being edited, or `null` when creating a new route. */
  private readonly _editingRoute = signal<PlannedRouteRecord | null>(null);
  /**
   * The user's waypoints. With routing on these are the positions the routed geometry passes
   * through (provider-snapped joints — see {@link deriveWaypointIndices}); with routing off the
   * controller retains these for mixed routes and omits them for all-direct drawings.
   */
  private readonly _waypoints = signal<[number, number][]>([]);
  /** Live click positions shown while a route segment is still being resolved. Never persisted alone. */
  private readonly _drawingRoutePoints = signal<[number, number][]>([]);
  /**
   * Whether the draw controller should route segments over the trail network. Session-scoped:
   * survives `begin`/`clear`/`reset` so the user's toggle sticks across routes in one creator
   * session (T-225 wires the UI).
   */
  private readonly _routingEnabled = signal<boolean>(true);
  /** Controls Open-Meteo lookups independently of routing. */
  private readonly _fetchElevationData = signal(true);
  /** Routing profile for the session; T-225 syncs it from the chosen sport type. */
  private readonly _routingProfileId = signal<RoutingProfileId>('trekking');
  /** Number of provider segments currently being resolved for draw or edit mode. */
  private readonly _routingPendingSegments = signal<number>(0);
  /** Whether the editor is waiting for one map click to insert a routing waypoint. */
  private readonly _addingRoutePoint = signal<boolean>(false);
  /** Visible routing/edit anchors for the route-point editor; never persisted on their own. */
  private readonly _editRoutePoints = signal<[number, number][]>([]);
  /** Whether the active draft is currently using the node editor, rather than click-to-draw mode. */
  private readonly _routePointEditing = signal<boolean>(false);
  /** Temporarily hides existing rendered routes while the user plans the active route. */
  private readonly _hideOtherRoutes = signal<boolean>(false);
  /**
   * Elevation profile attached 1:1 to the in-progress geometry by the routing provider, or
   * `null`. Invalidated by any geometry update that arrives without fresh elevations.
   */
  private readonly _routeElevations = signal<number[] | null>(null);
  // Keep only the last complete profile for this draft. Extending it needs just the new points.
  private previousProfile?: { points: [number, number][]; heights: number[] };
  private elevationTimer?: ReturnType<typeof setTimeout>;
  private lookup?: { controller: AbortController; result: Promise<number[]> };
  private readonly _elevationStatus = signal<'idle' | 'loading' | 'unavailable'>('idle');
  readonly elevationStatus = this._elevationStatus.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancelElevationLookup());
  }

  private cancelElevationLookup(): void {
    clearTimeout(this.elevationTimer);
    this.lookup?.controller.abort();
    this.lookup = undefined;
    this._elevationStatus.set('idle');
  }

  private scheduleElevationLookup(): void {
    this.cancelElevationLookup();
    if (this.mode() === 'idle' || !this.fetchElevationData() || this.routingPendingSegments() ||
        this.pointCount() < 2 || this.elevations()) return;

    // Coalesce clicks and pointer moves. BRouter may supply heights before the draft settles.
    this._elevationStatus.set('loading');
    this.elevationTimer = setTimeout(() => void this.loadElevations(), 450);
  }

  private loadElevations(): Promise<number[]> {
    clearTimeout(this.elevationTimer);
    if (this.lookup) return this.lookup.result;
    const coordinates = this.coordinates();
    const controller = new AbortController();
    const previous = this.previousProfile;
    let shared = 0;
    while (previous && shared < coordinates.length && shared < previous.points.length &&
        coordinates[shared][0] === previous.points[shared][0] &&
        coordinates[shared][1] === previous.points[shared][1]) {
      shared++;
    }
    const missing = coordinates.slice(shared);
    const request = missing.length
      ? this.elevationService.getElevations(missing, controller.signal)
      : Promise.resolve<number[]>([]);
    const result = request.then(fetched => {
      if (controller.signal.aborted || this.coordinates() !== coordinates) return [];
      if (fetched.length !== missing.length) {
        this._elevationStatus.set('unavailable');
        return [];
      }
      const heights = shared && previous ? previous.heights.slice(0, shared).concat(fetched) : fetched;
      this._routeElevations.set(heights);
      this._elevationStatus.set('idle');
      return heights;
    });
    this.lookup = { controller, result };
    return result;
  }

  private async elevationsForSave(): Promise<number[]> {
    const available = this.elevations();
    if (available) return available;
    if (!this.fetchElevationData()) return [];
    // Reuse a pending preview. Slow terrain requests must not hold up the route save.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.loadElevations(),
        new Promise<number[]>(resolve => { timeout = setTimeout(() => resolve([]), 1000); }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }

  readonly canRedo = signal(false);
  readonly hasFallback = signal(false);
  readonly elevations = this._routeElevations.asReadonly();
  readonly ascent = computed(() => {
    const heights = this.elevations();
    return heights ? computeElevationGainMeters(heights) : undefined;
  });
  readonly elevationDistances = computed(() =>
    this.elevations() ? computeCumulativeDistancesMeters(this.coordinates()) : undefined,
  );

  /** Current drawing mode. `'idle'` when the creator is not active. */
  readonly mode = this._mode.asReadonly();
  /** In-progress polyline as `[lng, lat]` pairs. Empty when idle or after a reset. */
  readonly coordinates = this._coordinates.asReadonly();
  /** In-progress waypoints as `[lng, lat]` pairs (see {@link _waypoints}). */
  readonly waypoints = this._waypoints.asReadonly();
  /** Live route points for the drawing UI, including a segment awaiting routing. */
  readonly drawingRoutePoints = this._drawingRoutePoints.asReadonly();
  /** Whether snap-to-road routing is enabled for the current creator session. */
  readonly routingEnabled = this._routingEnabled.asReadonly();
  readonly fetchElevationData = this._fetchElevationData.asReadonly();
  /** Routing profile used while the creator session routes segments. */
  readonly routingProfileId = this._routingProfileId.asReadonly();
  /** Number of route segments currently waiting for the routing provider. */
  readonly routingPendingSegments = this._routingPendingSegments.asReadonly();
  /** True while map clicks append points in edit mode. */
  readonly addingRoutePoint = this._addingRoutePoint.asReadonly();
  /** Points exposed by the route editor, separate from persisted routed-waypoint metadata. */
  readonly editRoutePoints = this._editRoutePoints.asReadonly();
  /** Routing points shown in the panel: live draw waypoints or edit anchors as appropriate. */
  readonly routePoints = computed(() =>
    this._routePointEditing() ? this._editRoutePoints() : this._drawingRoutePoints(),
  );
  /** Whether route points can be moved, inserted, and removed in the node editor. */
  readonly isRoutePointEditing = this._routePointEditing.asReadonly();
  /** Whether existing map routes are temporarily hidden for a distraction-free planning view. */
  readonly hideOtherRoutes = this._hideOtherRoutes.asReadonly();

  /** True while the creator is editing an existing planned route (vs. creating a new one). */
  readonly isEditing = computed(() => this._editingRoute() !== null);
  /** The planned route currently being edited, or `null`. */
  readonly editingRoute = this._editingRoute.asReadonly();
  readonly editedActivityId = computed(() => {
    const route = this.editingRoute();
    return route ? (this.importedId ?? route.id) : null;
  });

  /** Total in-progress length in metres. 0 when fewer than two points have been drawn. */
  readonly distanceMeters = computed(() => computeRouteDistanceMeters(this._coordinates()));

  /** Number of points currently in {@link coordinates}. */
  readonly pointCount = computed(() => this._coordinates().length);

  /** True when the in-progress geometry has at least two points (the minimum for a route). */
  readonly canSave = computed(() => this._coordinates().length >= 2);

  readonly geometryChanged = computed(() => {
    const original = this._editingRoute()?.coordinates ?? [];
    const current = this._coordinates();
    return (
      original.length !== current.length ||
      original.some(([x, y], i) => x !== current[i][0] || y !== current[i][1])
    );
  });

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
   * Routing state (`routingEnabled`, `routingProfileId`) is session-scoped and kept.
   */
  begin(mode: Exclude<TrailCreatorMode, 'idle'>): void {
    this.importedId = null;
    this._coordinates.set([]);
    this._waypoints.set([]);
    this._drawingRoutePoints.set([]);
    this.cancelElevationLookup();
    this.previousProfile = undefined;
    this._routeElevations.set(null);
    this._routingPendingSegments.set(0);
    this._addingRoutePoint.set(false);
    this._editRoutePoints.set([]);
    this._routePointEditing.set(false);
    this._hideOtherRoutes.set(false);
    this._canUndo.set(false);
    this.canRedo.set(false);
    this.hasFallback.set(false);
    this._mode.set(mode);
    this._editingRoute.set(null);
  }

  /**
   * Starts editing an existing planned route: seeds the session with the route's coordinates
   * (plus its waypoints and elevations, when stored) and marks the session as an edit so
   * {@link save} updates the existing record (keeping its id and creation date) instead of
   * creating a new one. Seeding waypoints keeps a no-geometry-change re-save from stripping
   * `waypointIndices` from the record.
   */
  beginEdit(route: PlannedRouteRecord, importedId: string | null = null): void {
    this.begin('linestring');
    this.importedId = importedId;
    this._coordinates.set(route.coordinates);
    this._waypoints.set(waypointsFromRecord(route));
    this._drawingRoutePoints.set([]);
    this._routeElevations.set(route.elevations?.length === route.coordinates.length ? route.elevations : null);
    this._editRoutePoints.set([]);
    this._routePointEditing.set(true);
    this._canUndo.set(false);
    this.canRedo.set(false);
    this.hasFallback.set(false);
    this._mode.set('linestring');
    this._editingRoute.set(route);
  }

  /**
   * Replaces the in-progress coordinates. Called by the draw controller whenever Terra Draw's
   * snapshot changes. Coordinates must be `[lng, lat]` pairs. `elevations` may carry the routing
   * provider's per-point heights; they are kept only while strictly 1:1 with the geometry — any
   * geometry update without fresh elevations schedules a background lookup when enabled.
   */
  setCoordinates(coordinates: [number, number][], elevations?: number[]): void {
    const heights = this.elevations();
    if (heights) this.previousProfile = { points: this.coordinates(), heights };
    this._coordinates.set(coordinates);
    this._routeElevations.set(
      elevations !== undefined && elevations.length === coordinates.length ? elevations : null,
    );
    this.scheduleElevationLookup();
  }

  /**
   * Replaces the in-progress waypoints (the draw controller's committed click positions, snapped
   * to the routed geometry, including the direct legs of a mixed route).
   */
  setWaypoints(waypoints: [number, number][]): void {
    this._waypoints.set(waypoints);
  }

  /** Updates drawing-only route points without changing persisted waypoint metadata. */
  setDrawingRoutePoints(points: [number, number][]): void {
    this._drawingRoutePoints.set(points);
  }

  /** Toggles snap-to-road routing for the creator session (session-scoped, survives resets). */
  setRoutingEnabled(enabled: boolean): void {
    this._routingEnabled.set(enabled);
  }

  setFetchElevationData(enabled: boolean): void {
    if (enabled === this.fetchElevationData()) return;
    this._fetchElevationData.set(enabled);
    this.scheduleElevationLookup();
  }

  /** Sets the routing profile used for the creator session. */
  setRoutingProfile(profile: RoutingProfileId): void {
    this._routingProfileId.set(profile);
  }

  /** Updates the visible routing-progress state; the controller owns request lifecycles. */
  setRoutingPendingSegments(count: number): void {
    const pending = Math.max(0, Math.floor(count));
    if (pending === this.routingPendingSegments()) return;
    this._routingPendingSegments.set(pending);
    this.scheduleElevationLookup();
  }

  /** Enables or disables continuous point placement in edit mode. */
  setAddingRoutePoint(adding: boolean): void {
    this._addingRoutePoint.set(adding);
  }

  /** Replaces the route editor's visible anchors without affecting saved waypoint metadata. */
  setEditRoutePoints(points: [number, number][]): void {
    this._editRoutePoints.set(points);
  }

  /** Marks whether the active draft is being reshaped through the node editor. */
  setRoutePointEditing(editing: boolean): void {
    this._routePointEditing.set(editing);
  }

  /** Toggles temporary visibility of existing routes while creating or editing a planned route. */
  setHideOtherRoutes(hidden: boolean): void {
    this._hideOtherRoutes.set(hidden);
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
    this._waypoints.set([]);
    this._drawingRoutePoints.set([]);
    this.cancelElevationLookup();
    this.previousProfile = undefined;
    this._routeElevations.set(null);
    this._routingPendingSegments.set(0);
    this._addingRoutePoint.set(false);
    this._editRoutePoints.set([]);
    this._routePointEditing.set(false);
    this._hideOtherRoutes.set(false);
    this._canUndo.set(false);
    this.canRedo.set(false);
    this.hasFallback.set(false);
  }

  /**
   * Returns to idle: drops mode and any in-progress geometry. Used when the user exits the
   * creator entirely (cancel/dismiss), in contrast to {@link clear} which keeps the mode active.
   * Routing preferences are session-scoped and survive this (see {@link _routingEnabled}).
   */
  reset(): void {
    this.importedId = null;
    this._mode.set('idle');
    this._coordinates.set([]);
    this._waypoints.set([]);
    this._drawingRoutePoints.set([]);
    this.cancelElevationLookup();
    this.previousProfile = undefined;
    this._routeElevations.set(null);
    this._routingPendingSegments.set(0);
    this._addingRoutePoint.set(false);
    this._editRoutePoints.set([]);
    this._routePointEditing.set(false);
    this._hideOtherRoutes.set(false);
    this._canUndo.set(false);
    this.canRedo.set(false);
    this.hasFallback.set(false);
    this._editingRoute.set(null);
  }

  /**
   * Persists the in-progress geometry as a planned route and returns the created record.
   * Returns `null` if the route cannot be saved (name empty, or fewer than two points).
   * On success, emits a data-refresh and resets the session to idle.
   */
  async save(input: SavePlannedRouteInput): Promise<PlannedRouteRecord | null> {
    if (this.saving() || this.routingPendingSegments() > 0) return null;
    this._saving.set(true);
    try {
      return await this.persist(input);
    } finally {
      this._saving.set(false);
    }
  }

  private async persist(input: SavePlannedRouteInput): Promise<PlannedRouteRecord | null> {
    const trimmedName = input.name.trim();
    if (!trimmedName || !this.canSave()) {
      return null;
    }

    const coordinates = this._coordinates();
    const waypointIndices = deriveWaypointIndices(coordinates, this._waypoints());
    const now = new Date().toISOString();
    // When editing an existing route, keep its id and creation date so the update overwrites the
    // same record; otherwise create a brand-new one.
    const editing = this._editingRoute();
    const importedId = this.importedId;
    const distanceMeters = this.distanceMeters();
    const elevations = await this.elevationsForSave();
    const hasElevations = elevations.length === coordinates.length && coordinates.length > 0;
    const record: PlannedRouteRecord = {
      id: editing?.id ?? `planned:${generateId()}`,
      name: trimmedName,
      coordinates,
      sportType: input.sportType,
      activityCategory: mapSportTypeToCategory(input.sportType),
      distanceMeters,
      plannedDate: input.date || undefined,
      pointCount: coordinates.length,
      elevations: hasElevations ? elevations : undefined,
      elevationGainMeters: hasElevations ? computeElevationGainMeters(elevations) : undefined,
      waypointIndices: waypointIndices ?? undefined,
      bounds: calculateBounds(coordinates) as RouteBounds | undefined,
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
    };

    try {
      if (importedId) {
        await this.repositories.plannedRoutes.removeImportedPlan(importedId, record);
      } else {
        await this.repositories.plannedRoutes.put(record);
      }
      this.dataRefresh.emitRefresh();
      this.reset();
      return record;
    } catch (err) {
      logger.error('Failed to save planned route:', err);
      throw err;
    }
  }
}
