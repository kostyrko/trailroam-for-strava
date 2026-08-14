import { Injectable, inject } from '@angular/core';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { logger } from '../shared/logger';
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

/** Rounds a coordinate to the given number of decimal places (defaults to 6, ~0.1 m). */
function roundToPrecision(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Squared planar distance (in degree units) from a point to a line segment. Used only to pick the
 * nearest segment of a local polyline when inserting a node, so a cheap planar approximation is
 * fine — adjacent segments span tiny areas where planar error is negligible.
 */
function pointToSegmentDistanceSq(
  px: number,
  py: number,
  a: [number, number],
  b: [number, number],
): number {
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) {
    return (px - ax) ** 2 + (py - ay) ** 2;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

/**
 * Drawing modes exposed to the user. These map 1:1 to the Terra Draw modes the controller
 * initialises; `'idle'` means the controller is not currently drawing.
 */
export type DrawMode = Exclude<TrailCreatorMode, 'idle'>;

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

  private draw: import('terra-draw').TerraDraw | null = null;
  /** The LineString mode instance, kept so the host can finish the current line programmatically. */
  private lineStringMode: import('terra-draw').TerraDrawLineStringMode | null = null;
  /** The Select mode instance, used to edit an existing planned route's nodes. */
  private selectMode: import('terra-draw').TerraDrawSelectMode | null = null;
  /** Id of the LineString feature loaded for editing, or `null` when not editing. */
  private editingFeatureId: string | number | null = null;
  /** MapLibre 'dblclick' listener attached while editing (inserts a node on the route). */
  private editDblClickListener: ((event: unknown) => void) | null = null;
  private map: MapLibreMap | null = null;
  private onChangeListener: ((ids: unknown[], type: string) => void) | null = null;
  private onFinishListener: ((id: unknown) => void) | null = null;
  private onHistoryListener: ((event: { undoSize: number; redoSize: number }) => void) | null =
    null;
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
        void event.redoSize;
        // Mode-level history tracks waypoint additions; once one is on the stack, undo is available.
        this.trailCreatorService.setCanUndo(event.undoSize > 0);
      };

      const lineStringMode = new TerraDrawLineStringMode({
        pointerDistance: LINE_STRING_FINISH_RADIUS_PX,
        // Enter is wired as the finish key so {@link finish} can close the current line the same way
        // Terra Draw would on its own keyboard handling. The map canvas never has focus in this app,
        // so Terra Draw's canvas-bound key events never fire — the host owns the keyboard and calls
        // {@link finish} from its window listener. Escape is left null so Terra Draw never swallows
        // it; MapPage owns cancel-the-creator via its own listener.
        keyEvents: { finish: 'Enter', cancel: null },
      });
      this.lineStringMode = lineStringMode;

      const selectMode = new TerraDrawSelectMode({
        pointerDistance: SELECT_POINTER_DISTANCE_PX,
        // Editing a planned route: nodes are visible once the feature is selected, draggable to
        // reposition, deletable, and each segment exposes a midpoint handle that becomes a real
        // node when clicked. Double-click-to-insert is wired separately via the map (see
        // {@link attachEditDoubleClickListener}). Escape is left null so Terra Draw never swallows
        // it — MapPage owns cancel-the-creator.
        flags: {
          linestring: {
            feature: {
              coordinates: { draggable: true, midpoints: true, deletable: true },
            },
          },
        },
        keyEvents: { deselect: null, delete: null, rotate: null, scale: null },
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
      this.editingFeatureId = null;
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
   * mode and selects the feature so its nodes are visible. Nodes can then be dragged, and a
   * double-click on the route (or a midpoint handle) inserts a new node. Every change fires the
   * 'change' event which {@link syncCoordinatesToService} forwards to the service in real time.
   */
  startEdit(coordinates: [number, number][]): void {
    if (!this.draw || !this.selectMode) {
      logger.error('TrailDrawController.startEdit called before init');
      return;
    }
    try {
      this.draw.start();
      this.draw.clear();
      this.draw.addFeatures([
        {
          type: 'Feature',
          properties: { mode: 'linestring' },
          geometry: { type: 'LineString', coordinates },
        },
      ]);
      const snapshot = this.draw.getSnapshot();
      const line = snapshot.find((f) => f.geometry?.type === 'LineString');
      this.editingFeatureId = line?.id ?? null;
      this.draw.setMode('select');
      if (this.editingFeatureId !== null) {
        this.draw.selectFeature(this.editingFeatureId);
      }
      this.attachEditDoubleClickListener();
    } catch (err) {
      logger.error('TrailDrawController startEdit failed:', err);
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
   * Inserts a new node into the edited route at the point nearest the given lng/lat (used by the
   * map's double-click handler). The node is placed at the click point on the closest segment.
   */
  insertNodeAt(lng: number, lat: number): void {
    if (!this.draw || this.editingFeatureId === null) return;
    try {
      const coords = this.getEditedCoordinates();
      if (!coords || coords.length < 2) return;
      let bestIndex = 0;
      let bestDistance = Infinity;
      for (let i = 0; i < coords.length - 1; i++) {
        const d = pointToSegmentDistanceSq(lng, lat, coords[i], coords[i + 1]);
        if (d < bestDistance) {
          bestDistance = d;
          bestIndex = i;
        }
      }
      // Round to 6 decimal places (~0.1 m): MapLibre's dblclick lng/lat carries more precision than
      // Terra Draw's feature validation accepts ("coordinates with excessive precision").
      const next: [number, number][] = [
        ...coords.slice(0, bestIndex + 1),
        [roundToPrecision(lng), roundToPrecision(lat)],
        ...coords.slice(bestIndex + 1),
      ];
      this.draw.updateFeatureGeometry(this.editingFeatureId, {
        type: 'LineString',
        coordinates: next,
      });
    } catch (err) {
      logger.error('TrailDrawController insertNodeAt failed:', err);
    }
  }

  /** Leaves edit mode: detaches the double-click listener and drops the loaded feature. */
  stopEdit(): void {
    this.detachEditDoubleClickListener();
    this.editingFeatureId = null;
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
      const e = event as { lngLat?: { lng: number; lat: number } };
      if (e.lngLat) {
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
    this.detachEditDoubleClickListener();
    this.editingFeatureId = null;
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
    if (!this.draw) return;
    try {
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
      this.trailCreatorService.setCoordinates(coordinates.slice());
    } catch (err) {
      logger.error('TrailDrawController snapshot read failed:', err);
    }
  }
}
