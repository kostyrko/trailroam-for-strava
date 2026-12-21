import { Injectable, inject } from '@angular/core';
import type { TerraDrawMouseEvent } from 'terra-draw';
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent } from 'maplibre-gl';
import { logger } from '../shared/logger';
import { ToastService } from '../shared/toast.service';
import { haversineMeters } from '../shared/formatters/geo-distance';
import { selectAnchorIndices } from '../strava/route-coordinate-utils';
import { RoutingError, type RoutedSegment, type RoutingProfileId } from './routing/routing.models';
import { RoutingService } from './routing/routing.service';
import { TrailCreatorService, type TrailCreatorMode } from './trail-creator.service';

/**
 * Click-to-finish radius for the point-to-point (LineString) mode, in pixels.
 *
 * Terra Draw renders a "closing point" on the last committed waypoint and finishes the line when
 * the user clicks within `pointerDistance` px of it. The library default (40 px) made it impossible
 * to place dense waypoints (e.g. one every 5 m): clicking close to the previous point ended the
 * drawing. A small radius keeps the click-to-finish gesture (click the last point, press Enter, or
 * just Save) while allowing waypoints to be placed very close together.
 */
const LINE_STRING_FINISH_RADIUS_PX = 6;

/**
 * Click/pointer distance (px) for picking features and nodes in Select mode. Generous enough to
 * make small nodes easy to grab when editing a route.
 */
const SELECT_POINTER_DISTANCE_PX = 12;
const STRAIGHT_LEG_HIT_RADIUS_PX = 6;

/** MapLibre ids owned by the draw-time routed-geometry preview. */
const ROUTED_PREVIEW_SOURCE_ID = 'trailroam-routed-preview';
const ROUTED_PREVIEW_LAYER_ID = 'trailroam-routed-preview-line';

interface EditSnapshot {
  coordinates: [number, number][];
  anchors: number[];
  routed: boolean;
  fallbackLegs: ReadonlySet<number>;
  elevations?: number[];
}

type RoutedPreview = {
  coordinates: [number, number][];
  elevations?: number[];
  waypoints: [number, number][];
};

function sameCoordinate(a: [number, number], b: [number, number]): boolean {
  return (
    roundToPrecision(a[0]) === roundToPrecision(b[0]) &&
    roundToPrecision(a[1]) === roundToPrecision(b[1])
  );
}

function sameCoordinates(a: [number, number][], b: [number, number][]): boolean {
  return (
    a.length === b.length && a.every((coordinate, index) => sameCoordinate(coordinate, b[index]))
  );
}

/**
 * Minimum on-screen spacing (px) between anchor handles while editing a route, used twice:
 * as the Douglas–Peucker tolerance (in metres at the current zoom) that picks corners, and as
 * a hard spacing floor afterwards. The floor matters because the tolerance only bounds each
 * point's deviation from the chord — without it, a deep zoom-in drives the tolerance below GPS
 * jitter and every recorded point becomes an anchor again. The displayed anchors are recomputed
 * from the full geometry on zoom: zooming in reveals more anchors (progressive disclosure, as
 * gpx.studio does), zooming out reduces the line to its major corners.
 */
const EDIT_ANCHOR_MIN_SPACING_PX = 6;

/** Rounds a coordinate to the given number of decimal places (defaults to 6, ~0.1 m). */
function roundToPrecision(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Drawing modes exposed to the user. These map 1:1 to the Terra Draw modes the controller
 * initialises; `'idle'` means the controller is not currently drawing.
 */
export type DrawMode = Exclude<TrailCreatorMode, 'idle'>;

/** Outcome of merging the anchor-only display line back into the full edited geometry. */
export interface AnchorMergeResult {
  /** Updated full geometry (hidden points preserved between anchors). */
  full: [number, number][];
  /** Updated anchor indices into {@link full}. */
  anchorIndices: number[];
}

/** Points closer than this (degrees) count as unchanged when aligning display anchors. */
const ANCHOR_SAME_POINT_EPSILON = 1e-7;

/**
 * Merges the display line Terra Draw edited (only anchor vertices are in the feature) back into
 * the full geometry. Same length means pure position updates (drags); one extra display point is
 * an insert (midpoint handle or double-click) spliced in after the previous anchor; one fewer is
 * a deleted anchor removed from the full geometry. Any other count delta returns `null` — the
 * caller then adopts the display line as the new full geometry.
 */
export function mergeAnchorCoordinates(
  full: [number, number][],
  anchorIndices: number[],
  display: [number, number][],
): AnchorMergeResult | null {
  const samePoint = (a: [number, number], b: [number, number]): boolean =>
    Math.abs(a[0] - b[0]) < ANCHOR_SAME_POINT_EPSILON &&
    Math.abs(a[1] - b[1]) < ANCHOR_SAME_POINT_EPSILON;
  // First index where the display line no longer aligns with the anchor sequence.
  const breakIndex = (): number => {
    const limit = Math.min(display.length, anchorIndices.length);
    for (let j = 0; j < limit; j++) {
      if (!samePoint(display[j], full[anchorIndices[j]])) {
        return j;
      }
    }
    return limit;
  };

  if (display.length === anchorIndices.length) {
    const nextFull = full.slice();
    for (let j = 0; j < anchorIndices.length; j++) {
      nextFull[anchorIndices[j]] = display[j];
    }
    return { full: nextFull, anchorIndices: anchorIndices.slice() };
  }

  if (display.length === anchorIndices.length + 1) {
    const at = breakIndex();
    // The new point sits between anchors at-1 and at; splice it right after the previous anchor
    // (at index 0 when it precedes the first anchor, which in practice never happens).
    const insertAt = at === 0 ? 0 : anchorIndices[at - 1] + 1;
    const nextFull = full.slice();
    nextFull.splice(insertAt, 0, display[at]);
    const nextIndices = anchorIndices.slice(0, at).concat(
      [insertAt],
      anchorIndices.slice(at).map((i) => i + 1),
    );
    return { full: nextFull, anchorIndices: nextIndices };
  }

  if (display.length === anchorIndices.length - 1) {
    const at = breakIndex();
    const nextFull = full.slice();
    nextFull.splice(anchorIndices[at], 1);
    const nextIndices = anchorIndices
      .slice(0, at)
      .concat(anchorIndices.slice(at + 1).map((i) => i - 1));
    return { full: nextFull, anchorIndices: nextIndices };
  }

  return null;
}

/**
 * Greedily drops anchors that sit closer than {@link minSpacingPx} (screen space) to the last
 * kept anchor, sweeping in route order. The first and last anchors are always kept — the endpoint
 * even when it ends up close to its neighbour, because dropping it would detach the route's end.
 * Douglas–Peucker only bounds each point's deviation from the chord, so without this floor a deep
 * zoom-in (tolerance below GPS jitter) would promote every recorded point to an anchor.
 */
export function enforceAnchorScreenSpacing(
  full: [number, number][],
  indices: number[],
  project: (coord: [number, number]) => { x: number; y: number },
  minSpacingPx: number,
): number[] {
  if (indices.length < 3 || minSpacingPx <= 0) {
    return indices.slice();
  }
  const minSpacingSq = minSpacingPx * minSpacingPx;
  const kept: number[] = [indices[0]];
  let last = project(full[indices[0]]);
  for (let j = 1; j < indices.length - 1; j++) {
    const point = project(full[indices[j]]);
    const dx = point.x - last.x;
    const dy = point.y - last.y;
    if (dx * dx + dy * dy >= minSpacingSq) {
      kept.push(indices[j]);
      last = point;
    }
  }
  const finalIndex = indices[indices.length - 1];
  if (kept[kept.length - 1] !== finalIndex) {
    kept.push(finalIndex);
  }
  return kept;
}

/**
 * Bridges Terra Draw against the shared MapLibre map instance and forwards drawn geometry to
 * {@link TrailCreatorService}. Owns the Terra Draw lifecycle only — no persistence, no UI. The
 * host ({@code MapPage}) is responsible for calling {@link init} when the map is ready and
 * entering creator mode, and {@link teardown} when exiting.
 *
 * Terra Draw and its MapLibre adapter are loaded lazily so the ~290 kB library only downloads
 * when the user actually enters the Trail Creator. This mirrors the {@code await import('maplibre-gl')}
 * pattern used in {@code MapLibreService}.
 */
@Injectable({ providedIn: 'root' })
export class TrailDrawController {
  private readonly trailCreatorService = inject(TrailCreatorService);
  private readonly routingService = inject(RoutingService);
  private readonly toastService = inject(ToastService);

  private draw: import('terra-draw').TerraDraw | null = null;
  /** The LineString mode instance, kept so the host can finish the current line programmatically. */
  private lineStringMode: import('terra-draw').TerraDrawLineStringMode | null = null;
  /** The Select mode instance, used to edit an existing planned route's nodes. */
  private selectMode: import('terra-draw').TerraDrawSelectMode | null = null;
  /** Id of the LineString feature loaded for editing, or `null` when not editing. */
  private editingFeatureId: string | number | null = null;
  /**
   * Full geometry of the route being edited — the source of truth the anchor display is derived
   * from and that edits are merged back into. Hidden (non-anchor) points survive between anchors.
   */
  private editFullCoordinates: [number, number][] | null = null;
  /** Indices into {@link editFullCoordinates} currently exposed as draggable anchors. */
  private editAnchorIndices: number[] | null = null;
  /** Stored routed-waypoint indices; when present they take precedence over shape-derived anchors. */
  private editWaypointIndices: number[] | null = null;
  /** Cancels a superseded edit re-route (for example while a waypoint is being dragged). */
  private editRoutingAbortController: AbortController | null = null;
  /** Guards against an older edit-routing response overwriting a more recent edit. */
  private editRoutingGeneration = 0;
  /** MapLibre 'dblclick' listener attached while editing (inserts a node on the route). */
  private editDblClickListener: ((event: unknown) => void) | null = null;
  /** MapLibre 'click' listener used by the Add points mode. */
  private editAddPointClickListener: ((event: unknown) => void) | null = null;
  /** MapLibre 'zoomend' listener attached while editing (recomputes the anchor set). */
  private editZoomListener: (() => void) | null = null;
  private map: MapLibreMap | null = null;
  private onChangeListener: ((ids: unknown[], type: string) => void) | null = null;
  private onFinishListener: ((id: unknown) => void) | null = null;
  private onHistoryListener: ((event: { undoSize: number; redoSize: number }) => void) | null =
    null;
  /** Recreates the preview source/layer after a basemap style switch wipes custom layers. */
  private routedPreviewStyleListener: (() => void) | null = null;
  /** Committed Terra Draw click positions, excluding the live cursor vertex. */
  private routedWaypoints: [number, number][] = [];
  /** One entry per pair in {@link routedWaypoints}; null means straight fallback/pending. */
  private routedSegments: (
    | (Pick<RoutedSegment, 'coordinates' | 'elevations'> & { direct?: boolean })
    | null
  )[] = [];
  /** Undo and edits invalidate only requests beyond the unchanged prefix. */
  private readonly pendingRoutes = new Map<number, AbortController>();
  private initializingEdit = false;
  private readonly undoEdits: EditSnapshot[] = [];
  private readonly redoEdits: EditSnapshot[] = [];
  private draggingHandle = false;
  private fallbackLegs: ReadonlySet<number> = new Set();
  private pendingAppends: Promise<RoutedSegment>[] = [];
  private pendingEditPoints: [number, number][] | null = null;
  private initialised = false;

  /**
   * Lazily constructs the Terra Draw instance against the given map. Safe to call multiple times —
   * returns early if already initialised for the same map. Throws are caught and logged so a Terra
   * Draw failure cannot crash the host map.
   */
  async init(map: MapLibreMap): Promise<void> {
    if (this.initialised && this.map === map) return;

    try {
      const { TerraDraw, TerraDrawLineStringMode, TerraDrawSelectMode, TerraDrawModeUndoRedo } =
        await import('terra-draw');
      const { TerraDrawMapLibreGLAdapter } = await import('terra-draw-maplibre-gl-adapter');

      // If a previous instance exists against a different map, tear it down first.
      if (this.initialised) {
        this.doTeardown();
      }

      const onChange = (ids: unknown[], type: string): void => {
        void ids;
        void type;
        this.syncCoordinatesToService();
      };
      const onFinish = (id: unknown): void => {
        void id;
        this.syncCoordinatesToService();
      };
      const onHistory = (event: { undoSize: number; redoSize: number }): void => {
        if (this.initializingEdit || this.editingFeatureId !== null) return;
        this.trailCreatorService.canRedo.set(event.redoSize > 0);
        // Mode-level history tracks waypoint additions; once one is on the stack, undo is available.
        this.trailCreatorService.setCanUndo(event.undoSize > 0);
      };

      const controller = this;
      class RouteLineMode extends TerraDrawLineStringMode {
        override onClick(event: TerraDrawMouseEvent): void {
          if (event.button === 'left' && controller.splitStraightLeg(event.containerX, event.containerY)) {
            return;
          }
          super.onClick(event);
        }
      }
      const lineStringMode = new RouteLineMode({
        pointerDistance: LINE_STRING_FINISH_RADIUS_PX,
        // MapLibre draws the actual path. Terra Draw owns the interactive handles.
        styles: { lineStringOpacity: 0, lineStringWidth: 0 },
        // Enter is wired as the finish key so {@link finish} can close the current line the same way
        // Terra Draw would on its own keyboard handling. The map canvas never has focus in this app,
        // so Terra Draw's canvas-bound key events never fire — the host owns the keyboard and calls
        // {@link finish} from its window listener. Escape is left null so Terra Draw never swallows
        // it; MapPage owns cancel-the-creator via its own listener.
        keyEvents: { finish: 'Enter', cancel: null },
      });
      this.lineStringMode = lineStringMode;

      // Terra Draw emits geometry changes on every pointer movement. Keep its handles live,
      // but let the native finish event submit just the final position to BRouter.
      class RouteSelectMode extends TerraDrawSelectMode {
        override onDrag(
          ...args: Parameters<InstanceType<typeof TerraDrawSelectMode>['onDrag']>
        ): void {
          controller.draggingHandle = true;
          try {
            super.onDrag(...args);
          } finally {
            controller.draggingHandle = false;
          }
        }
      }
      const selectMode = new RouteSelectMode({
        pointerDistance: SELECT_POINTER_DISTANCE_PX,
        cursors: {
          pointerOverFeature: 'unset',
          pointerOverCoordinate: 'move',
          dragStart: 'move',
          dragEnd: 'unset',
        },
        // Anchors stay draggable even on switchbacks. A midpoint on a straight chord
        // would be misleading when the routed path bends away from that chord.
        flags: {
          linestring: {
            feature: {
              selfIntersectable: true,
              coordinates: {
                draggable: true,
                deletable: true,
              },
            },
          },
        },
        keyEvents: { deselect: null, delete: null, rotate: null, scale: null },
        allowManualDeselection: false,
        styles: { selectedLineStringOpacity: 0, selectedLineStringWidth: 0 },
      });
      this.selectMode = selectMode;

      const draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [lineStringMode, selectMode],
        // Mode-level undo lets us pop the last waypoint of the in-progress line. Keyboard shortcuts
        // are deliberately left disabled — the host owns the keyboard (Esc cancels, Enter finishes)
        // and the toolbar owns the Undo button.
        undoRedo: { modeLevel: new TerraDrawModeUndoRedo() },
      });
      draw.on('change', onChange);
      draw.on('finish', onFinish);
      draw.on('history', onHistory);

      this.draw = draw;
      this.map = map;
      this.routedPreviewStyleListener = () => this.renderRoutedPreview();
      map.on('style.load', this.routedPreviewStyleListener);
      this.onChangeListener = onChange;
      this.onFinishListener = onFinish;
      this.onHistoryListener = onHistory;
      this.initialised = true;
    } catch (err) {
      logger.error('TrailDrawController init failed:', err);
      throw err;
    }
  }

  /**
   * Starts Terra Draw in the requested mode. The controller must be initialised first.
   */
  start(mode: DrawMode): void {
    if (!this.draw) {
      logger.error('TrailDrawController.start called before init');
      return;
    }
    try {
      this.draw.start();
      this.draw.setMode(mode);
    } catch (err) {
      logger.error('TrailDrawController start failed:', err);
      throw err;
    }
  }

  /**
   * Applies a routing-toggle change to the current drawing or edit session. In edit mode,
   * disabling keeps subsequent node edits direct; enabling makes the current edit anchors the
   * waypoints that will be routed on the next node change.
   */
  setRoutingEnabled(enabled: boolean): void {
    this.trailCreatorService.setRoutingEnabled(enabled);
    if (this.editingFeatureId !== null && this.editFullCoordinates && this.editAnchorIndices) {
      if (!enabled) {
        if (this.pendingEditPoints) {
          this.abortEditRouting();
          const anchors = this.editAnchorIndices.map((i) => this.editFullCoordinates![i]);
          this.trailCreatorService.setEditRoutePoints(anchors);
          this.draw?.updateFeatureGeometry(this.editingFeatureId, {
            type: 'LineString',
            coordinates: anchors,
          });
          this.renderRoutedPreview();
        }
        // Do not carry routed-waypoint metadata into a direct edit: its indices would no longer
        // describe the geometry after a node is moved without provider routing.
        this.editWaypointIndices = null;
        this.trailCreatorService.setWaypoints([]);
        this.trailCreatorService.setDrawingRoutePoints([]);
        return;
      }
      // Legacy/direct routes do not have persisted waypoint indices. Their visible edit anchors
      // become the routing waypoints once the user explicitly turns Follow trails on.
      this.editWaypointIndices = this.editAnchorIndices.slice();
      return;
    }
    // Drawing keeps the current snapped endpoint. The next click uses the new mode.
  }

  /** Changes the profile and re-routes the active edit when trail following is enabled. */
  setRoutingProfile(profile: RoutingProfileId): void {
    if (this.trailCreatorService.routingProfileId() === profile) return;
    this.trailCreatorService.setRoutingProfile(profile);
    if (this.routedWaypoints.length > 1 && this.editingFeatureId === null) {
      // A profile change applies only to the legs drawn with Follow trails.
      this.abortRoutingRequests();
      this.routedSegments.forEach((segment, i) => {
        if (segment?.direct) return;
        this.routedSegments[i] = null;
        void this.routeDrawingSegment(i, this.routedWaypoints[i], this.routedWaypoints[i + 1]);
      });
      this.publishRoutedPreview();
      return;
    }
    if (this.trailCreatorService.routingEnabled()) {
      this.rerouteCurrentEdit();
    }
  }

  /**
   * Undoes the last drawing action (removes the last waypoint of the in-progress line). No-op when
   * the undo stack is empty. Terra Draw fires a `change` event afterwards, which
   * {@link syncCoordinatesToService} turns into an updated coordinate list.
   */
  /**
   * Removes the last node (waypoint) of the in-progress route, one node per click.
   *
   * While a line is still being drawn, Terra Draw's mode-level undo handles the in-progress line
   * (its closing point stays consistent). Once the line is finished Terra Draw clears its mode
   * history, so this falls back to dropping the final coordinate directly from the stored feature —
   * which keeps undo working even after the route is ready to save.
   */
  undo(): void {
    if (this.editingFeatureId !== null) {
      this.restoreEdit(this.undoEdits, this.redoEdits);
      return;
    }
    if (!this.draw) return;
    try {
      const snapshot = this.draw.getSnapshot();
      const line = snapshot.find((f) => f.geometry?.type === 'LineString');
      if (!line || line.geometry.type !== 'LineString') return;
      // An in-progress line carries a live cursor coordinate; delegate to Terra Draw's own undo,
      // which removes the last committed waypoint and keeps the drawing state consistent.
      if (line.properties?.['currentlyDrawing']) {
        this.draw.undo();
        return;
      }
      // Finished line: mode-level history is gone, so drop the final node directly.
      if (line.id === undefined) return;
      const coords = line.geometry.coordinates as unknown as [number, number][];
      if (coords.length < 2) return;
      const next = coords.slice(0, -1);
      if (next.length < 2) {
        // A LineString needs at least two points; undoing down to a single point clears the route.
        this.draw.clear();
      } else {
        this.draw.updateFeatureGeometry(line.id, { type: 'LineString', coordinates: next });
      }
    } catch (err) {
      logger.error('TrailDrawController undo failed:', err);
    }
  }

  redo(): void {
    if (this.editingFeatureId !== null) {
      this.restoreEdit(this.redoEdits, this.undoEdits);
    } else if (this.trailCreatorService.canRedo()) {
      this.draw?.redo();
    }
  }

  private setFallbackLegs(legs: ReadonlySet<number>): void {
    this.fallbackLegs = legs;
    this.trailCreatorService.hasFallback.set(legs.size > 0);
  }

  private editSnapshot(): EditSnapshot {
    return {
      coordinates: this.editFullCoordinates!,
      anchors: this.editAnchorIndices!,
      routed: !!this.editWaypointIndices,
      fallbackLegs: this.fallbackLegs,
      elevations: this.trailCreatorService.elevations() ?? undefined,
    };
  }

  private rememberEdit(): void {
    this.undoEdits.push(this.editSnapshot());
    if (this.undoEdits.length > 30) this.undoEdits.shift();
    this.redoEdits.length = 0;
    this.updateHistoryState();
  }

  private updateHistoryState(): void {
    this.trailCreatorService.setCanUndo(this.undoEdits.length > 0);
    this.trailCreatorService.canRedo.set(this.redoEdits.length > 0);
  }

  private restoreEdit(from: EditSnapshot[], to: EditSnapshot[]): void {
    if (this.trailCreatorService.routingPendingSegments() || this.editingFeatureId === null) return;
    const state = from.pop();
    if (!state) return;
    to.push(this.editSnapshot());
    this.applyEditSnapshot(state);
    this.updateHistoryState();
  }

  private applyEditSnapshot(state: EditSnapshot): void {
    if (this.editingFeatureId === null) return;
    this.setFallbackLegs(state.fallbackLegs);
    this.editFullCoordinates = state.coordinates;
    this.editAnchorIndices = state.anchors;
    this.editWaypointIndices = state.routed ? state.anchors : null;
    const anchors = state.anchors.map((index) => state.coordinates[index]);
    this.trailCreatorService.setCoordinates(state.coordinates, state.elevations);
    this.trailCreatorService.setEditRoutePoints(anchors);
    this.trailCreatorService.setWaypoints(state.routed ? anchors : []);
    this.draw?.updateFeatureGeometry(this.editingFeatureId, {
      type: 'LineString',
      coordinates: anchors,
    });
    this.renderRoutedPreview();
  }

  /** Finish a draft before exposing draggable handles, keeping the complete snapped line. */
  editDraft(): void {
    if (
      !this.draw ||
      this.editingFeatureId !== null ||
      !this.trailCreatorService.canSave() ||
      this.trailCreatorService.routingPendingSegments()
    )
      return;
    const coordinates = this.trailCreatorService.coordinates();
    const indices =
      this.routedWaypoints.length > 1
        ? this.routedPreviewWaypointIndices()
        : coordinates.map((_, index) => index);
    // Finishing can emit an intermediate snapshot containing the current cursor position.
    // Keep the committed geometry as the starting point for the first Undo.
    this.initializingEdit = true;
    try {
      this.finish();
    } finally {
      this.initializingEdit = false;
    }
    this.promoteDraft(coordinates, indices);
  }

  /**
   * Removes all drawn geometry from the map (clears the Terra Draw store) and returns to drawing
   * mode so the user can start fresh. Terra Draw fires a 'change' event afterwards, which
   * {@link syncCoordinatesToService} forwards to the service — so the panel stats and point count
   * reset along with the visible track. Also leaves edit mode (detaching the node-insert listener
   * and dropping the edited feature id) so a cleared route can be redrawn cleanly. The host clears
   * the service state separately.
   */
  clear(): void {
    if (!this.draw) {
      logger.error('TrailDrawController.clear called before init');
      return;
    }
    try {
      this.detachEditDoubleClickListener();
      this.detachEditAddPointClickListener();
      this.detachEditZoomListener();
      this.abortEditRouting();
      this.editingFeatureId = null;
      this.editFullCoordinates = null;
      this.editAnchorIndices = null;
      this.editWaypointIndices = null;
      this.trailCreatorService.setAddingRoutePoint(false);
      this.trailCreatorService.setEditRoutePoints([]);
      this.trailCreatorService.setRoutePointEditing(false);
      this.resetRoutingPreview();
      this.draw.clear();
      this.draw.setMode('linestring');
    } catch (err) {
      logger.error('TrailDrawController clear failed:', err);
    }
  }

  /**
   * Finishes the in-progress LineString — the programmatic equivalent of double-click or pressing
   * Enter in Terra Draw — so the route can be saved. Returns `true` when a line was actually
   * finished, `false` when nothing is being drawn (safe to call unconditionally).
   *
   * The host calls this from its own window-level keyboard handling, because Terra Draw's keyboard
   * events are bound to the map canvas, which never has focus in this app.
   */
  finish(): boolean {
    if (!this.draw || !this.lineStringMode) return false;
    try {
      const snapshot = this.draw.getSnapshot();
      const hasInProgressLine = snapshot.some(
        (feature) =>
          feature.geometry?.type === 'LineString' && feature.properties?.['currentlyDrawing'],
      );
      if (!hasInProgressLine) return false;
      // Drive the mode through the same path Terra Draw uses for its Enter shortcut: the finish
      // key closes the current line, which fires the 'finish'/'change' events that sync the route.
      this.lineStringMode.onKeyUp({ key: 'Enter', heldKeys: [], preventDefault: () => {} });
      return true;
    } catch (err) {
      logger.error('TrailDrawController finish failed:', err);
      return false;
    }
  }

  // ── Editing existing routes ──────────────────────────────────────────────────────────────────

  /**
   * Enters edit mode for a planned route: loads its LineString into the store, switches to Select
   * mode and selects the feature so its nodes are visible. Only a zoom-dependent subset of
   * vertices (anchors) is exposed as draggable nodes — zooming in reveals more, zooming out
   * fewer — while {@link editFullCoordinates} keeps the complete geometry. Edits are merged back
   * into the full geometry on every change, so the service (stats, save) always sees the whole
   * route. A double-click on the map inserts a new node.
   */
  startEdit(coordinates: [number, number][], waypointIndices?: number[]): void {
    if (!this.draw || !this.selectMode) {
      logger.error('TrailDrawController.startEdit called before init');
      return;
    }
    try {
      this.initializingEdit = true;
      this.undoEdits.length = this.redoEdits.length = 0;
      this.updateHistoryState();
      this.abortEditRouting();
      this.draw.start();
      this.draw.clear();
      this.setFallbackLegs(new Set());
      this.editFullCoordinates = coordinates.slice();
      this.editWaypointIndices = this.validWaypointIndices(waypointIndices, coordinates.length);
      this.editAnchorIndices = this.editWaypointIndices ?? this.computeAnchorIndices();
      const anchors = this.editAnchorIndices.map((i) => this.editFullCoordinates![i]);
      this.trailCreatorService.setRoutePointEditing(true);
      this.trailCreatorService.setEditRoutePoints(anchors);
      this.draw.addFeatures([
        {
          type: 'Feature',
          properties: { mode: 'linestring' },
          geometry: { type: 'LineString', coordinates: anchors },
        },
      ]);
      const snapshot = this.draw.getSnapshot();
      const line = snapshot.find((f) => f.geometry?.type === 'LineString');
      this.editingFeatureId = line?.id ?? null;
      this.draw.setMode('select');
      if (this.editingFeatureId !== null) {
        this.draw.selectFeature(this.editingFeatureId);
      }
      this.renderRoutedPreview({ coordinates, waypoints: anchors });
      this.attachEditDoubleClickListener();
      this.attachEditAddPointClickListener();
      this.attachEditZoomListener();
    } catch (err) {
      logger.error('TrailDrawController startEdit failed:', err);
      throw err;
    } finally {
      this.initializingEdit = false;
    }
  }

  /** Current coordinates of the LineString being edited, or `null` when not in edit mode. */
  getEditedCoordinates(): [number, number][] | null {
    if (!this.draw) return null;
    const snapshot = this.draw.getSnapshot();
    const line = snapshot.find((f) => f.geometry?.type === 'LineString');
    if (!line || line.geometry.type !== 'LineString') return null;
    return line.geometry.coordinates as unknown as [number, number][];
  }

  /**
   * Anchor indices for the current zoom: Douglas–Peucker with a tolerance of
   * {@link EDIT_ANCHOR_MIN_SPACING_PX} screen pixels converted to metres at the map centre,
   * followed by a hard on-screen spacing floor so a deep zoom-in cannot promote every recorded
   * point to an anchor (the tolerance alone only bounds deviation, not spacing). When the map
   * projection cannot be read (API unavailable or degenerate), every point is shown — the editor
   * degrades to the pre-anchor behaviour rather than hiding geometry.
   */
  private computeAnchorIndices(): number[] {
    const full = this.editFullCoordinates;
    if (!full) {
      return [];
    }
    const tolerance = this.anchorToleranceMeters();
    if (tolerance === null) {
      return full.map((_, i) => i);
    }
    const anchors = selectAnchorIndices(full, tolerance);
    return this.enforceAnchorSpacing(full, anchors);
  }

  /** Validates persisted waypoint indices before exposing them as routed edit anchors. */
  private validWaypointIndices(
    indices: number[] | undefined,
    coordinateCount: number,
  ): number[] | null {
    if (
      !indices ||
      indices.length < 2 ||
      indices[0] !== 0 ||
      indices[indices.length - 1] !== coordinateCount - 1
    ) {
      return null;
    }
    return indices.every(
      (index, position) =>
        Number.isInteger(index) &&
        index >= 0 &&
        index < coordinateCount &&
        (position === 0 || index > indices[position - 1]),
    )
      ? indices.slice()
      : null;
  }

  /** Applies {@link enforceAnchorScreenSpacing} when the map projection is usable. */
  private enforceAnchorSpacing(full: [number, number][], anchors: number[]): number[] {
    const map = this.map;
    if (!map) {
      return anchors;
    }
    try {
      return enforceAnchorScreenSpacing(
        full,
        anchors,
        (coord) => map.project({ lng: coord[0], lat: coord[1] }),
        EDIT_ANCHOR_MIN_SPACING_PX,
      );
    } catch {
      return anchors;
    }
  }

  /** Current metres-per-pixel-derived anchor tolerance at the map centre, or `null`. */
  private anchorToleranceMeters(): number | null {
    const map = this.map;
    if (!map) {
      return null;
    }
    try {
      const center = map.getCenter();
      const p1 = map.project(center);
      const p2 = map.unproject([p1.x + 100, p1.y]);
      const meters = haversineMeters(
        { longitude: center.lng, latitude: center.lat },
        { longitude: p2.lng, latitude: p2.lat },
      );
      if (!Number.isFinite(meters) || meters <= 0) {
        return null;
      }
      return (meters / 100) * EDIT_ANCHOR_MIN_SPACING_PX;
    } catch {
      return null;
    }
  }

  /** Split only visible straight legs. A chord between routed anchors may cross unrelated roads. */
  private splitStraightLeg(x: number, y: number): boolean {
    const map = this.map;
    const points = this.trailCreatorService.routePoints();
    if (!map || points.length < 2 || this.trailCreatorService.routingPendingSegments()) return false;
    const drawing = this.editingFeatureId === null;
    const indices = drawing ? this.routedPreviewWaypointIndices() : this.editAnchorIndices;
    if (!indices || indices.length !== points.length) return false;

    const pixels = points.map((point) => map.project(point));
    let closest: { index: number; x: number; y: number } | undefined;
    let distance = STRAIGHT_LEG_HIT_RADIUS_PX;
    for (let i = 1; i < pixels.length; i++) {
      if (indices[i] !== indices[i - 1] + 1) continue;
      const a = pixels[i - 1];
      const b = pixels[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (length <= 2 * SELECT_POINTER_DISTANCE_PX) continue;
      const along = ((x - a.x) * dx + (y - a.y) * dy) / length;
      if (along <= SELECT_POINTER_DISTANCE_PX || length - along <= SELECT_POINTER_DISTANCE_PX) {
        continue;
      }
      const px = a.x + (dx * along) / length;
      const py = a.y + (dy * along) / length;
      const gap = Math.hypot(x - px, y - py);
      if (gap <= distance) {
        closest = { index: i, x: px, y: py };
        distance = gap;
      }
    }
    if (!closest) return false;
    const point = map.unproject([closest.x, closest.y]);
    if (drawing) {
      this.editDraft();
      if (this.editingFeatureId === null) return false;
      this.trailCreatorService.setAddingRoutePoint(true);
    }
    this.insertNodeAt(point.lng, point.lat, closest.index);
    return true;
  }

  /** Append by default, or insert just before the second endpoint of a clicked leg. */
  insertNodeAt(lng: number, lat: number, index?: number): void {
    if (!this.draw || this.editingFeatureId === null) return;
    try {
      const coords = this.getEditedCoordinates();
      if (!coords || coords.length < 2) return;
      // Round to 6 decimal places (~0.1 m): MapLibre's dblclick lng/lat carries more precision than
      // Terra Draw's feature validation accepts ("coordinates with excessive precision").
      const next = coords.slice();
      next.splice(index ?? next.length, 0, [roundToPrecision(lng), roundToPrecision(lat)]);
      this.draw.updateFeatureGeometry(this.editingFeatureId, {
        type: 'LineString',
        coordinates: next,
      });
    } catch (err) {
      logger.error('TrailDrawController insertNodeAt failed:', err);
    }
  }

  /** Dragging a numbered marker uses the same edit path as dragging a Terra Draw node. */
  moveWaypoint(index: number, point: [number, number]): void {
    if (!this.draw || this.trailCreatorService.saving()) return;
    if (this.editingFeatureId === null) this.editDraft();
    if (this.editingFeatureId === null) return;
    const points = this.getEditedCoordinates()?.slice();
    if (!points?.[index]) return;
    points[index] = [roundToPrecision(point[0]), roundToPrecision(point[1])];
    this.draw.updateFeatureGeometry(this.editingFeatureId, {
      type: 'LineString',
      coordinates: points,
    });
  }

  /** Toggle continuous placement without leaving edit mode. */
  toggleAddingRoutePoints(): void {
    if (!this.draw || this.editingFeatureId === null) {
      return;
    }
    const coordinates = this.getEditedCoordinates();
    if (!coordinates || coordinates.length < 2) return;
    this.trailCreatorService.setAddingRoutePoint(!this.trailCreatorService.addingRoutePoint());
  }

  /**
   * Removes a waypoint. During drawing, this safely finishes the Terra Draw
   * line and promotes the unsaved route into node-edit mode before removing the selected point.
   * The following edit sync re-routes the newly joined edge.
   */
  removeRouteWaypoint(index: number): void {
    if (!this.trailCreatorService.routingEnabled() && this.editingFeatureId === null) {
      this.editDraft();
    }
    if (this.editingFeatureId !== null) {
      this.removeEditWaypoint(index);
      return;
    }
    if (
      !this.draw ||
      this.trailCreatorService.routingPendingSegments() > 0 ||
      this.routedWaypoints.length < 3 ||
      index < 0 ||
      index >= this.routedWaypoints.length
    ) {
      return;
    }
    const preview = this.buildRoutedPreview();
    const waypointIndices = this.routedPreviewWaypointIndices();
    // Terra Draw disowns an in-progress LineString after external geometry changes. Finishing
    // first, then using Select mode, makes deletion safe and keeps the draft
    // editable without saving it first.
    this.finish();
    this.promoteDraft(preview.coordinates, waypointIndices);
    this.removeEditWaypoint(index);
  }

  private promoteDraft(coordinates: [number, number][], indices: number[]): void {
    const failed = this.routedSegments.flatMap((leg, index) => leg ? [] : [index]);
    this.resetRoutingPreview();
    this.startEdit(coordinates, indices);
    this.setFallbackLegs(new Set(failed));
  }

  /** Removes a waypoint while the route is already in node-edit mode. */
  removeEditWaypoint(index: number): void {
    if (!this.draw || this.editingFeatureId === null) return;
    try {
      const coordinates = this.getEditedCoordinates();
      if (!coordinates || coordinates.length < 3 || index < 0 || index >= coordinates.length) return;
      if (index === 0 || index === coordinates.length - 1) {
        if (this.trailCreatorService.routingPendingSegments()) return;
        // Trim the whole leg, including hidden geometry between the two anchors.
        const state = this.editSnapshot();
        const remaining = index === 0 ? state.anchors.slice(1) : state.anchors.slice(0, -1);
        const start = remaining[0];
        const end = remaining[remaining.length - 1] + 1;
        this.rememberEdit();
        this.applyEditSnapshot({
          coordinates: state.coordinates.slice(start, end),
          anchors: remaining.map((anchor) => anchor - start),
          routed: state.routed,
          fallbackLegs: new Set([...state.fallbackLegs]
            .map((leg) => index === 0 ? leg - 1 : leg)
            .filter((leg) => leg >= 0 && leg < remaining.length - 1)),
          elevations: state.elevations?.slice(start, end),
        });
        return;
      }
      const next = coordinates.filter((_, coordinateIndex) => coordinateIndex !== index);
      // Update the list immediately so another point can be removed while the joined segment is
      // re-routing. A failed routing request restores the previous list in rerouteEditedWaypoints.
      this.trailCreatorService.setEditRoutePoints(next);
      this.draw.updateFeatureGeometry(this.editingFeatureId, {
        type: 'LineString',
        coordinates: next,
      });
    } catch (err) {
      logger.error('TrailDrawController removeEditWaypoint failed:', err);
    }
  }

  /** Leaves edit mode: detaches the listeners and drops the loaded feature and edit state. */
  stopEdit(): void {
    this.abortEditRouting();
    this.detachEditDoubleClickListener();
    this.detachEditAddPointClickListener();
    this.detachEditZoomListener();
    this.editingFeatureId = null;
    this.editFullCoordinates = null;
    this.editAnchorIndices = null;
    this.editWaypointIndices = null;
    this.trailCreatorService.setAddingRoutePoint(false);
    this.trailCreatorService.setEditRoutePoints([]);
    this.trailCreatorService.setRoutePointEditing(false);
    if (this.draw) {
      try {
        this.draw.clear();
      } catch (err) {
        logger.error('TrailDrawController stopEdit failed:', err);
      }
    }
  }

  /** Double-clicking the map while editing inserts a node at the cursor (except on zoom control). */
  private attachEditDoubleClickListener(): void {
    if (!this.map || this.editDblClickListener) return;
    // While editing, a double-click means "add a node", not "zoom in".
    this.map.doubleClickZoom?.disable();
    this.editDblClickListener = (event) => {
      if (this.trailCreatorService.addingRoutePoint()) return;
      const e = event as MapMouseEvent;
      if (e.lngLat && !this.onWaypoint(e)) {
        this.insertNodeAt(e.lngLat.lng, e.lngLat.lat);
      }
    };
    this.map.on('dblclick', this.editDblClickListener);
  }

  private detachEditDoubleClickListener(): void {
    if (this.map && this.editDblClickListener) {
      this.map.off('dblclick', this.editDblClickListener);
      this.map.doubleClickZoom?.enable();
    }
    this.editDblClickListener = null;
  }

  private onWaypoint({ point }: MapMouseEvent): boolean {
    const map = this.map;
    return !!map && !!point && this.trailCreatorService.routePoints().some(
      (anchor) => map.project(anchor).dist(point) <= SELECT_POINTER_DISTANCE_PX,
    );
  }

  /** A line click takes priority over extending the route in Add points mode. */
  private attachEditAddPointClickListener(): void {
    if (!this.map || this.editAddPointClickListener) return;
    this.editAddPointClickListener = (event) => {
      const e = event as MapMouseEvent;
      if (this.onWaypoint(e)) return;
      if (e.point && this.splitStraightLeg(e.point.x, e.point.y)) return;
      if (this.trailCreatorService.addingRoutePoint()) {
        this.insertNodeAt(e.lngLat.lng, e.lngLat.lat);
      }
    };
    this.map.on('click', this.editAddPointClickListener);
  }

  private detachEditAddPointClickListener(): void {
    if (this.map && this.editAddPointClickListener) {
      this.map.off('click', this.editAddPointClickListener);
    }
    this.editAddPointClickListener = null;
  }

  /** Registers the 'zoomend' listener that re-derives the anchor set when the zoom changes. */
  private attachEditZoomListener(): void {
    if (!this.map || this.editZoomListener) return;
    this.editZoomListener = () => this.reanchorEditedRoute();
    this.map.on('zoomend', this.editZoomListener);
  }

  private detachEditZoomListener(): void {
    if (this.map && this.editZoomListener) {
      this.map.off('zoomend', this.editZoomListener);
    }
    this.editZoomListener = null;
  }

  /**
   * Recomputes the anchors at the new zoom and swaps the display feature's geometry.
   * {@link editAnchorIndices} is updated before the geometry swap so the 'change' event the
   * swap triggers merges as a no-op instead of a structural change.
   */
  private reanchorEditedRoute(): void {
    if (
      !this.draw ||
      this.editingFeatureId === null ||
      !this.editFullCoordinates ||
      this.editWaypointIndices
    )
      return;
    const indices = this.computeAnchorIndices();
    const current = this.editAnchorIndices;
    if (current && indices.length === current.length && indices.every((v, i) => v === current[i])) {
      return;
    }
    this.editAnchorIndices = indices;
    const anchors = indices.map((i) => this.editFullCoordinates![i]);
    try {
      this.draw.updateFeatureGeometry(this.editingFeatureId, {
        type: 'LineString',
        coordinates: anchors,
      });
    } catch (err) {
      logger.error('TrailDrawController re-anchor failed:', err);
    }
  }

  /**
   * Stops drawing but keeps the Terra Draw instance alive for a later {@link start}. Called when
   * the user switches drawing modes without fully exiting the creator.
   */
  stop(): void {
    if (!this.draw) return;
    try {
      this.draw.stop();
    } catch (err) {
      logger.error('TrailDrawController stop failed:', err);
    }
  }

  /**
   * Fully removes Terra Draw listeners and drops the instance. Called when the user exits the
   * creator entirely. The underlying map is left untouched.
   */
  teardown(): void {
    this.doTeardown();
  }

  /** Whether {@link init} has run successfully against a map. */
  isInitialised(): boolean {
    return this.initialised;
  }

  private doTeardown(): void {
    this.undoEdits.length = this.redoEdits.length = 0;
    this.detachEditDoubleClickListener();
    this.detachEditAddPointClickListener();
    this.detachEditZoomListener();
    this.editingFeatureId = null;
    this.editFullCoordinates = null;
    this.editAnchorIndices = null;
    this.editWaypointIndices = null;
    this.trailCreatorService.setAddingRoutePoint(false);
    this.trailCreatorService.setEditRoutePoints([]);
    this.trailCreatorService.setRoutePointEditing(false);
    this.abortEditRouting();
    this.resetRoutingPreview();
    if (this.map && this.routedPreviewStyleListener) {
      this.map.off('style.load', this.routedPreviewStyleListener);
    }
    this.routedPreviewStyleListener = null;
    if (!this.draw) {
      this.initialised = false;
      this.map = null;
      return;
    }
    try {
      this.draw.stop();
      if (this.onChangeListener) this.draw.off('change', this.onChangeListener);
      if (this.onFinishListener) this.draw.off('finish', this.onFinishListener);
      if (this.onHistoryListener) this.draw.off('history', this.onHistoryListener);
    } catch (err) {
      logger.error('TrailDrawController teardown error:', err);
    }
    this.draw = null;
    this.lineStringMode = null;
    this.selectMode = null;
    this.map = null;
    this.onChangeListener = null;
    this.onFinishListener = null;
    this.onHistoryListener = null;
    this.initialised = false;
  }

  /**
   * Reads the latest Terra Draw snapshot and forwards the user's drawing to
   * {@link TrailCreatorService.setCoordinates} as a single continuous route. Coordinates are already
   * in `[lng, lat]` order (GeoJSON convention), matching the storage and service contract.
   *
   * Every LineString the user has drawn is merged in draw order (Terra Draw maintains creation
   * order), so the panel stats and the saved route reflect the whole route — not just the last
   * segment. Only LineString features are forwarded; the Trail Creator is a route planner, not an
   * area tool, so guidance points (closing/snapping/coordinate points) are ignored.
   *
   * While a LineString is still being drawn, Terra Draw keeps a provisional "live" coordinate
   * (tracking the cursor) as the trailing vertex; it is removed when the line is finished. Dropping
   * it here keeps the displayed point count and the saved route free of a spurious cursor point.
   */
  private syncCoordinatesToService(): void {
    if (!this.draw || this.initializingEdit || this.trailCreatorService.saving()) return;
    try {
      if (this.editingFeatureId !== null && this.editFullCoordinates && this.editAnchorIndices) {
        this.syncEditCoordinatesToService();
        return;
      }
      const snapshot = this.draw.getSnapshot();
      const coordinates: [number, number][] = [];
      for (const feature of snapshot) {
        if (!feature.geometry || feature.geometry.type !== 'LineString') continue;
        // Narrowed to LineString: coordinates is `Position[]`, which for a LineString is
        // `[lng, lat]` per vertex. Cast through `unknown` because Terra Draw's `Position` type
        // permits variable-arity tuples while GeoJSON LineString vertices are exactly 2-long.
        const raw = feature.geometry.coordinates as unknown as [number, number][];
        if (feature.properties?.['currentlyDrawing'] && raw.length > 1) {
          coordinates.push(...raw.slice(0, -1));
        } else {
          coordinates.push(...raw);
        }
      }
      this.syncRoutedCoordinates(coordinates);
    } catch (err) {
      logger.error('TrailDrawController snapshot read failed:', err);
    }
  }

  /**
   * Reconciles the routed preview with Terra Draw's committed click positions. Terra Draw remains
   * the sole owner of its in-progress feature: this method never writes back into its store, so
   * cursor tracking, undo, and finish retain their shipped behaviour.
   */
  private syncRoutedCoordinates(waypoints: [number, number][]): void {
    if (waypoints.length === 0) {
      this.resetRoutingPreview();
      this.trailCreatorService.setCoordinates([]);
      this.trailCreatorService.setWaypoints([]);
      this.trailCreatorService.setDrawingRoutePoints([]);
      return;
    }
    const prior = this.routedWaypoints;
    if (sameCoordinates(prior, waypoints)) {
      return;
    }

    let shared = 0;
    while (
      shared < prior.length &&
      shared < waypoints.length &&
      sameCoordinate(prior[shared], waypoints[shared])
    )
      shared++;
    const keep = Math.max(0, shared - 1);
    this.abortRoutingRequests(keep);
    this.routedWaypoints = waypoints.slice();
    this.routedSegments.length = keep;
    for (let i = keep; i < waypoints.length - 1; i++) {
      // The switch chooses how to draw each new leg. Never rebuild completed legs from
      // raw clicks: the last snapped point can be some distance from the click.
      if (this.trailCreatorService.routingEnabled()) {
        this.routedSegments.push(null);
        void this.routeDrawingSegment(i, waypoints[i], waypoints[i + 1]);
      } else {
        this.routedSegments.push({ direct: true, coordinates: [waypoints[i], waypoints[i + 1]] });
      }
    }
    this.publishRoutedPreview();
  }

  private async routeDrawingSegment(
    segmentIndex: number,
    from: [number, number],
    to: [number, number],
  ): Promise<void> {
    const abortController = new AbortController();
    this.pendingRoutes.set(segmentIndex, abortController);
    this.trailCreatorService.setRoutingPendingSegments(this.pendingRoutes.size);
    try {
      const segment = await this.routingService.routeSegment(
        from,
        to,
        this.trailCreatorService.routingProfileId(),
        { signal: abortController.signal },
      );
      if (abortController.signal.aborted) return;
      this.routedSegments[segmentIndex] = segment;
    } catch (err) {
      if (abortController.signal.aborted) {
        return;
      }
      // Aborts are expected when users undo, clear, or exit. Other failures leave
      // the Terra Draw straight segment in place and explain the non-blocking fallback once.
      if (!(err instanceof RoutingError && err.kind === 'aborted')) {
        this.notifyStraightFallback(err);
      }
      this.routedSegments[segmentIndex] = null;
    } finally {
      if (this.pendingRoutes.get(segmentIndex) === abortController) {
        this.pendingRoutes.delete(segmentIndex);
        this.trailCreatorService.setRoutingPendingSegments(this.pendingRoutes.size);
        this.publishRoutedPreview();
      }
    }
  }

  private notifyStraightFallback(error: unknown): void {
    if (error instanceof RoutingError && error.kind === 'busy') {
      this.toastService.show('Routing server still busy. Points kept with a straight line. Try shorter legs.', 6000);
    } else {
      this.toastService.show('Could not route a segment. Points kept with a straight line. Check before saving.', 6000);
    }
  }

  /** Publishes the dense routed geometry (with straight fallbacks) to state and the map layer. */
  private publishRoutedPreview(): void {
    const preview = this.buildRoutedPreview();
    this.trailCreatorService.setCoordinates(preview.coordinates, preview.elevations);
    this.trailCreatorService.setDrawingRoutePoints(preview.waypoints);
    this.trailCreatorService.hasFallback.set(
      this.routedSegments.some((segment, i) => !segment && !this.pendingRoutes.has(i)),
    );
    // Mixed routes still need anchor indices. Omit them for pending, failed or all-direct lines.
    this.trailCreatorService.setWaypoints(
      this.routedSegments.some((segment) => segment && !segment.direct) &&
        this.routedSegments.every((segment) => segment !== null)
        ? preview.waypoints
        : [],
    );
    // Never draw temporary straight connectors over unresolved legs.
    this.renderRoutedPreview(preview);
  }

  private buildRoutedPreview(): RoutedPreview {
    if (this.routedWaypoints.length < 2) {
      return { coordinates: this.routedWaypoints.slice(), waypoints: this.routedWaypoints.slice() };
    }
    const coordinates: [number, number][] = [];
    const elevations: number[] = [];
    const waypoints: [number, number][] = [];
    let hasCompleteElevations = true;
    for (let index = 0; index < this.routedWaypoints.length - 1; index++) {
      const segment = this.routedSegments[index];
      const segmentCoordinates = segment?.coordinates ?? [
        this.routedWaypoints[index],
        this.routedWaypoints[index + 1],
      ];
      if (!segment?.elevations || segment.elevations.length !== segmentCoordinates.length) {
        hasCompleteElevations = false;
      }
      const start = coordinates.length === 0 ? 0 : 1;
      coordinates.push(...segmentCoordinates.slice(start));
      if (segment?.elevations && segment.elevations.length === segmentCoordinates.length) {
        elevations.push(...segment.elevations.slice(start));
      }
      if (index === 0) waypoints.push(segmentCoordinates[0]);
      waypoints.push(segmentCoordinates[segmentCoordinates.length - 1]);
    }
    return {
      coordinates,
      elevations:
        hasCompleteElevations && elevations.length === coordinates.length ? elevations : undefined,
      waypoints,
    };
  }

  /** Maps each routed waypoint to its vertex in the current dense preview geometry. */
  private routedPreviewWaypointIndices(): number[] {
    if (this.routedWaypoints.length < 2) return [];
    const indices = [0];
    let coordinateIndex = 0;
    for (let index = 0; index < this.routedWaypoints.length - 1; index++) {
      // A missing segment is rendered as its two waypoint endpoints by buildRoutedPreview.
      coordinateIndex += (this.routedSegments[index]?.coordinates.length ?? 2) - 1;
      indices.push(coordinateIndex);
    }
    return indices;
  }

  /** Creates or refreshes the MapLibre-owned routed line, including after a style switch. */
  private renderRoutedPreview(
    preview?: RoutedPreview,
    unchangedLines?: [number, number][][],
  ): void {
    preview ??= {
      coordinates: this.trailCreatorService.coordinates(),
      waypoints: this.trailCreatorService.routePoints(),
    };
    const map = this.map;
    if (!map) return;
    let lines = unchangedLines ?? (preview.coordinates.length >= 2 ? [preview.coordinates] : []);
    if (!unchangedLines && this.pendingRoutes.size) {
      // Slice the assembled path so a direct leg starts at the preceding snapped endpoint
      // even while another request is outstanding.
      const indices = this.routedPreviewWaypointIndices();
      const coordinates = preview.coordinates;
      lines = this.routedSegments.flatMap((segment, i) =>
        segment ? [coordinates.slice(indices[i], indices[i + 1] + 1)] : [],
      );
    }
    const data = {
      type: 'FeatureCollection' as const,
      features: lines.map((coordinates) => ({
        type: 'Feature' as const,
        properties: {},
        geometry: { type: 'LineString' as const, coordinates },
      })),
    };
    try {
      const source = map.getSource(ROUTED_PREVIEW_SOURCE_ID) as GeoJSONSource | undefined;
      if (source) {
        source.setData(data);
        return;
      }
      if (!lines.length) return;
      map.addSource(ROUTED_PREVIEW_SOURCE_ID, { type: 'geojson', data });
      map.addLayer({
        id: ROUTED_PREVIEW_LAYER_ID,
        type: 'line',
        source: ROUTED_PREVIEW_SOURCE_ID,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#e15759', 'line-width': 5, 'line-opacity': 0.9 },
      });
    } catch (err) {
      // MapLibre rejects source changes during a style transition; style.load will retry with the
      // current cache, so this is recoverable and should not interrupt drawing.
      logger.warn('TrailDrawController routed preview render failed:', err);
    }
  }

  private abortRoutingRequests(fromIndex = 0): void {
    for (const [index, request] of this.pendingRoutes) {
      if (index >= fromIndex) {
        this.pendingRoutes.delete(index);
        request.abort();
      }
    }
    this.trailCreatorService.setRoutingPendingSegments(this.pendingRoutes.size);
  }

  private resetRoutingPreview(): void {
    this.abortRoutingRequests();
    this.routedWaypoints = [];
    this.routedSegments = [];
    this.trailCreatorService.hasFallback.set(false);
    const map = this.map;
    if (!map) return;
    try {
      if (map.getLayer(ROUTED_PREVIEW_LAYER_ID)) map.removeLayer(ROUTED_PREVIEW_LAYER_ID);
      if (map.getSource(ROUTED_PREVIEW_SOURCE_ID)) map.removeSource(ROUTED_PREVIEW_SOURCE_ID);
    } catch (err) {
      logger.warn('TrailDrawController routed preview cleanup failed:', err);
    }
  }

  /**
   * Merges the anchor-only display line back into {@link editFullCoordinates} and forwards the
   * full geometry to the service, so stats and the eventual save reflect the complete route —
   * including vertices currently hidden between anchors.
   */
  private syncEditCoordinatesToService(): void {
    const display = this.getEditedCoordinates();
    // A missing/short line means the feature was cleared or is mid-teardown — nothing to merge.
    if (!display || display.length < 2) return;
    if (this.trailCreatorService.routingEnabled() && this.editWaypointIndices) {
      if (this.draggingHandle) {
        this.trailCreatorService.setEditRoutePoints(display.slice());
        return;
      }
      const currentWaypoints = this.editWaypointIndices.map(
        (index) => this.editFullCoordinates![index],
      );
      if (!sameCoordinates(display, currentWaypoints)) {
        void this.rerouteEditedWaypoints(
          display.slice(),
          currentWaypoints,
          this.editFullCoordinates!.slice(),
          this.editWaypointIndices.slice(),
        );
        return;
      }
      // Dragging back to the committed position cancels an outstanding move.
      if (this.pendingEditPoints && !sameCoordinates(this.pendingEditPoints, currentWaypoints)) {
        this.abortEditRouting();
        this.renderRoutedPreview();
      }
    }
    if (
      sameCoordinates(
        display,
        this.editAnchorIndices!.map((i) => this.editFullCoordinates![i]),
      )
    ) {
      this.trailCreatorService.setEditRoutePoints(display.slice());
      return;
    }
    const inserting = display.length > this.editAnchorIndices!.length;
    this.rememberEdit();
    const merged = mergeAnchorCoordinates(
      this.editFullCoordinates!,
      this.editAnchorIndices!,
      display,
    );
    if (merged) {
      this.editFullCoordinates = merged.full;
      this.editAnchorIndices = merged.anchorIndices;
    } else {
      // Unexpected structural delta (e.g. a bulk operation Terra Draw applied at once): keep the
      // editor consistent by adopting the visible line as the new full geometry.
      logger.warn('TrailDrawController anchor merge fell back to the visible line');
      this.editFullCoordinates = display.slice();
      this.editAnchorIndices = display.map((_, i) => i);
    }
    // Keep an inserted collinear waypoint editable across zoom changes and re-opening.
    if (this.editWaypointIndices || inserting) {
      this.editWaypointIndices = this.editAnchorIndices;
      this.trailCreatorService.setWaypoints(display.slice());
    }
    this.trailCreatorService.setEditRoutePoints(display.slice());
    this.trailCreatorService.setCoordinates(this.editFullCoordinates.slice());
    this.renderRoutedPreview({ coordinates: this.editFullCoordinates, waypoints: display });
  }

  /** Re-routes the current edit after its profile changes. */
  private rerouteCurrentEdit(): void {
    if (
      this.editingFeatureId === null ||
      !this.editFullCoordinates ||
      !this.editWaypointIndices ||
      this.editWaypointIndices.length < 2
    ) {
      return;
    }
    const waypoints = this.editWaypointIndices.map((index) => this.editFullCoordinates![index]);
    void this.rerouteEditedWaypoints(
      waypoints,
      waypoints,
      this.editFullCoordinates.slice(),
      this.editWaypointIndices.slice(),
      { start: 0, end: waypoints.length - 2 },
    );
  }

  /**
   * Re-routes only the segments adjacent to a changed waypoint. Unchanged dense segments are
   * copied from the existing route, which keeps long edits responsive and lets the service cache
   * make re-dragging a waypoint cheap. A profile change passes an explicit whole-route range.
   */
  private async rerouteEditedWaypoints(
    waypoints: [number, number][],
    previousWaypoints: [number, number][],
    previousCoordinates: [number, number][],
    previousWaypointIndices: number[],
    changedRange = this.editedSegmentRange(previousWaypoints, waypoints),
  ): Promise<void> {
    if (this.editingFeatureId === null || waypoints.length < 2 || !changedRange) return;
    if (this.pendingEditPoints && sameCoordinates(waypoints, this.pendingEditPoints)) return;
    // A rapid sequence of additions extends the pending work. Reuse earlier legs
    // so the next click does not restart an active request or its retry delay.
    const appending = waypoints.length > previousWaypoints.length &&
      previousWaypoints.every((point, i) => sameCoordinate(point, waypoints[i]));
    const extending = appending && this.pendingAppends.length > 0 && this.pendingEditPoints &&
      this.pendingEditPoints.length < waypoints.length &&
      this.pendingEditPoints.every((point, i) => sameCoordinate(point, waypoints[i]));
    if (!extending) this.abortEditRouting();
    this.pendingEditPoints = waypoints;
    // Keep saved geometry and history unchanged until routing succeeds. Show the dropped
    // position immediately, retaining only the unaffected sections of the old line.
    this.trailCreatorService.setEditRoutePoints(waypoints);
    if (
      waypoints.length === previousWaypoints.length &&
      !sameCoordinates(waypoints, previousWaypoints)
    ) {
      this.renderRoutedPreview(
        undefined,
        [
          previousCoordinates.slice(0, previousWaypointIndices[changedRange.start] + 1),
          previousCoordinates.slice(previousWaypointIndices[changedRange.end + 1]),
        ].filter((line) => line.length > 1),
      );
    }
    const generation = ++this.editRoutingGeneration;
    const abortController = this.editRoutingAbortController ?? new AbortController();
    this.editRoutingAbortController = abortController;
    this.trailCreatorService.setRoutingPendingSegments(changedRange.end - changedRange.start + 1);
    try {
      const requests = Array.from({ length: changedRange.end - changedRange.start + 1 }, (_, offset) => {
        const index = changedRange.start + offset;
        return this.pendingAppends[offset] ?? this.routingService.routeSegment(
          waypoints[index],
          waypoints[index + 1],
          this.trailCreatorService.routingProfileId(),
          { signal: abortController.signal },
        );
      });
      if (appending) this.pendingAppends = requests;
      const adding = waypoints.length > previousWaypoints.length;
      const failures = new Map<number, unknown>();
      const routedSegments = await Promise.all(requests.map((request, offset) => {
        if (!adding) return request;
        return request.catch((error) => {
          if (abortController.signal.aborted || (error instanceof RoutingError && error.kind === 'aborted')) {
            throw error;
          }
          const index = changedRange.start + offset;
          failures.set(index, error);
          return { coordinates: [waypoints[index], waypoints[index + 1]], elevations: undefined };
        });
      }));
      if (generation !== this.editRoutingGeneration || this.editingFeatureId === null) return;

      const fallbackLegs = new Set(failures.keys());
      const segmentCoordinates: [number, number][][] = [];
      const heights: number[] = [];
      const oldHeights = this.trailCreatorService.elevations();
      const waypointDelta = waypoints.length - previousWaypoints.length;
      for (let index = 0; index < waypoints.length - 1; index++) {
        if (index >= changedRange.start && index <= changedRange.end) {
          const segment = routedSegments[index - changedRange.start];
          segmentCoordinates.push(segment.coordinates);
          if (segment.elevations) heights.push(...segment.elevations.slice(index === 0 ? 0 : 1));
          continue;
        }
        const previousIndex = index < changedRange.start ? index : index - waypointDelta;
        if (this.fallbackLegs.has(previousIndex)) fallbackLegs.add(index);
        if (oldHeights) {
          heights.push(
            ...oldHeights.slice(
              previousWaypointIndices[previousIndex] + (index === 0 ? 0 : 1),
              previousWaypointIndices[previousIndex + 1] + 1,
            ),
          );
        }
        segmentCoordinates.push(
          previousCoordinates.slice(
            previousWaypointIndices[previousIndex],
            previousWaypointIndices[previousIndex + 1] + 1,
          ),
        );
      }

      this.rememberEdit();
      this.setFallbackLegs(fallbackLegs);
      this.applyEditedSegments(segmentCoordinates, heights);
      if (failures.size) this.notifyStraightFallback(failures.values().next().value);
    } catch (err) {
      if (generation !== this.editRoutingGeneration) return;
      abortController.abort();
      this.editFullCoordinates = previousCoordinates;
      this.editWaypointIndices = previousWaypointIndices;
      this.editAnchorIndices = previousWaypointIndices;
      this.trailCreatorService.setEditRoutePoints(previousWaypoints);
      this.trailCreatorService.setCoordinates(
        previousCoordinates,
        this.trailCreatorService.elevations() ?? undefined,
      );
      this.trailCreatorService.setWaypoints(previousWaypoints);
      this.renderRoutedPreview();
      this.draw?.updateFeatureGeometry(this.editingFeatureId, {
        type: 'LineString',
        coordinates: previousWaypoints,
      });
      this.toastService.show(
        err instanceof RoutingError && err.kind === 'busy'
          ? 'Routing server still busy. Kept the previous route. Try shorter legs.'
          : "Couldn't follow trails for the edited segment — keeping the previous route.",
      );
    } finally {
      if (generation === this.editRoutingGeneration) {
        this.pendingAppends = [];
        this.pendingEditPoints = null;
        this.editRoutingAbortController = null;
        this.trailCreatorService.setRoutingPendingSegments(0);
      }
    }
  }

  /** Publishes edited segment geometry and refreshes the visible Terra Draw anchors. */
  private applyEditedSegments(segmentCoordinates: [number, number][][], heights: number[]): void {
    const coordinates: [number, number][] = [];
    const waypointIndices: number[] = [];
    const routedWaypoints: [number, number][] = [];
    for (const segment of segmentCoordinates) {
      waypointIndices.push(Math.max(0, coordinates.length - 1));
      coordinates.push(...(coordinates.length === 0 ? segment : segment.slice(1)));
      if (routedWaypoints.length === 0) routedWaypoints.push(segment[0]);
      routedWaypoints.push(segment[segment.length - 1]);
    }
    waypointIndices.push(coordinates.length - 1);
    this.editFullCoordinates = coordinates;
    this.editWaypointIndices = waypointIndices;
    this.editAnchorIndices = waypointIndices;
    this.trailCreatorService.setEditRoutePoints(routedWaypoints);
    this.trailCreatorService.setCoordinates(coordinates, heights);
    this.trailCreatorService.setWaypoints(routedWaypoints);
    this.renderRoutedPreview({ coordinates, waypoints: routedWaypoints });
    this.draw?.updateFeatureGeometry(this.editingFeatureId!, {
      type: 'LineString',
      coordinates: routedWaypoints,
    });
  }

  /** Returns the inclusive range of new-route segments touched by a drag, insertion, or deletion. */
  private editedSegmentRange(
    previousWaypoints: [number, number][],
    waypoints: [number, number][],
  ): { start: number; end: number } | null {
    const newSegmentCount = waypoints.length - 1;
    const delta = waypoints.length - previousWaypoints.length;
    if (newSegmentCount < 1) return null;

    if (delta === 0) {
      const changed = waypoints
        .map((waypoint, index) => !sameCoordinate(waypoint, previousWaypoints[index]))
        .reduce<
          number[]
        >((indices, differs, index) => (differs ? [...indices, index] : indices), []);
      if (changed.length === 0) return null;
      return {
        start: Math.max(0, changed[0] - 1),
        end: Math.min(newSegmentCount - 1, changed[changed.length - 1]),
      };
    }

    // Several clicks may arrive before the first new leg finishes routing.
    if (delta > 1 && previousWaypoints.every((p, i) => sameCoordinate(p, waypoints[i]))) {
      return { start: previousWaypoints.length - 1, end: newSegmentCount - 1 };
    }

    if (delta === 1) {
      const insertedAt = this.waypointInsertionIndex(previousWaypoints, waypoints);
      if (insertedAt !== null) {
        return {
          start: Math.max(0, insertedAt - 1),
          end: Math.min(newSegmentCount - 1, insertedAt),
        };
      }
    }

    if (delta === -1) {
      const deletedAt = this.waypointInsertionIndex(waypoints, previousWaypoints);
      if (deletedAt !== null) {
        const joinedSegment = Math.min(newSegmentCount - 1, Math.max(0, deletedAt - 1));
        return { start: joinedSegment, end: joinedSegment };
      }
    }

    // Terra Draw normally changes one node at a time. A bulk structural edit has no reliable
    // adjacent-range mapping, so route it once as a safe fallback.
    return { start: 0, end: newSegmentCount - 1 };
  }

  /** Index of the single point present in {@code expanded} but absent from {@code compact}. */
  private waypointInsertionIndex(
    compact: [number, number][],
    expanded: [number, number][],
  ): number | null {
    let index = 0;
    while (index < compact.length && sameCoordinate(compact[index], expanded[index])) index++;
    if (
      expanded.length !== compact.length + 1 ||
      !compact
        .slice(index)
        .every((waypoint, offset) => sameCoordinate(waypoint, expanded[index + offset + 1]))
    ) {
      return null;
    }
    return index;
  }

  private abortEditRouting(): void {
    this.pendingAppends = [];
    this.pendingEditPoints = null;
    this.editRoutingGeneration++;
    this.editRoutingAbortController?.abort();
    this.editRoutingAbortController = null;
    this.trailCreatorService.setRoutingPendingSegments(0);
  }
}
