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
      const { TerraDraw, TerraDrawLineStringMode, TerraDrawModeUndoRedo } =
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

      const draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [lineStringMode],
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
  undo(): void {
    if (!this.draw) return;
    try {
      this.draw.undo();
    } catch (err) {
      logger.error('TrailDrawController undo failed:', err);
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
    this.map = null;
    this.onChangeListener = null;
    this.onFinishListener = null;
    this.onHistoryListener = null;
    this.initialised = false;
  }

  /**
   * Reads the latest Terra Draw snapshot, finds the most recent LineString feature, and forwards
   * its coordinates to {@link TrailCreatorService.setCoordinates}. Coordinates are already in
   * `[lng, lat]` order (GeoJSON convention), matching the storage and service contract.
   *
   * If no LineString exists yet (user hasn't started drawing) the service is given an empty array.
   * Only LineString features are forwarded — the Trail Creator is a route planner, not an area tool.
   */
  private syncCoordinatesToService(): void {
    if (!this.draw) return;
    try {
      const snapshot = this.draw.getSnapshot();
      // Find the last LineString feature — Terra Draw maintains creation order, and the user only
      // ever has one in-progress drawing at a time in this controller's configuration.
      let coordinates: [number, number][] = [];
      for (const feature of snapshot) {
        if (feature.geometry && feature.geometry.type === 'LineString') {
          // Narrowed to LineString: coordinates is `Position[]`, which for a LineString is
          // `[lng, lat]` per vertex. Cast through `unknown` because Terra Draw's `Position` type
          // permits variable-arity tuples while GeoJSON LineString vertices are exactly 2-long.
          const raw = feature.geometry.coordinates as unknown as [number, number][];
          // While a LineString is still being drawn, Terra Draw keeps a provisional "live"
          // coordinate (tracking the cursor) as the trailing vertex; it is removed when the line
          // is finished. If the user saves without finishing, dropping it here keeps the
          // displayed point count and the saved route free of a spurious cursor point.
          coordinates =
            feature.properties?.['currentlyDrawing'] && raw.length > 1 ? raw.slice(0, -1) : raw;
        }
      }
      this.trailCreatorService.setCoordinates(coordinates.slice());
    } catch (err) {
      logger.error('TrailDrawController snapshot read failed:', err);
    }
  }
}
