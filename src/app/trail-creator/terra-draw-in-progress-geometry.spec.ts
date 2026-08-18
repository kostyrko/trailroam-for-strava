import {
  TerraDraw,
  TerraDrawExtend,
  TerraDrawLineStringMode,
  TerraDrawModeUndoRedo,
} from 'terra-draw';
import type { GeoJSONStoreFeatures } from 'terra-draw';

/**
 * T-220 spike (docs/v2.1.0-snap-to-road-plan.md): characterization tests for how Terra Draw's
 * LineString mode behaves while a line is still being drawn (`currentlyDrawing`), which is the
 * ground the snap-to-road feature must build on. They run the REAL Terra Draw instance (no mocks)
 * against a minimal adapter, so they also guard the `terra-draw` caret upgrade path: if a minor
 * release changes any of these mechanics, T-224's integration assumptions break loudly here
 * instead of silently in the controller.
 *
 * The adapter extends the library's own TerraDrawBaseAdapter and feeds pointer events through the
 * same DOM-listener → callback → mode path the MapLibre adapter uses in production. Rendering is a
 * no-op because these tests assert store geometry and mode state, not pixels.
 *
 * Commit semantics established by this spike (each test below pins one facet): a pointer move
 * rewrites ONLY the trailing "live" vertex in place; a click then INSERTS the clicked coordinate
 * at the end, which makes the previous live vertex a committed waypoint. Real users move to the
 * click location before clicking, so the visible pattern is [waypoints…, liveCursor] — the
 * drop-last convention TrailDrawController.syncCoordinatesToService relies on.
 */

type LineFeature = GeoJSONStoreFeatures & {
  geometry: { type: 'LineString'; coordinates: [number, number][] };
};

class SpikeAdapter extends TerraDrawExtend.TerraDrawBaseAdapter {
  readonly surface: HTMLElement;

  constructor() {
    super({ coordinatePrecision: 6 });
    this.surface = document.createElement('div');
    document.body.appendChild(this.surface);
  }

  getMapEventElement(): HTMLElement {
    return this.surface;
  }

  /** Identity projection: "pixels" are degrees, so distances in tests are degree distances. */
  getLngLatFromEvent(event: PointerEvent | MouseEvent): { lng: number; lat: number } | null {
    return { lng: event.clientX, lat: event.clientY };
  }

  project(lng: number, lat: number): { x: number; y: number } {
    return { x: lng, y: lat };
  }

  unproject(x: number, y: number): { lng: number; lat: number } {
    return { lng: x, lat: y };
  }

  setCursor(): void {
    // No cursor in tests.
  }

  setDraggability(): void {
    // No map draggability in tests.
  }

  setDoubleClickToZoom(): void {
    // No double-click zoom in tests.
  }

  clear(): void {
    // Nothing rendered, nothing to clear.
  }

  render(): void {
    // Rendering is irrelevant to these store/mode assertions.
  }
}

interface Harness {
  draw: TerraDraw;
  lineStringMode: TerraDrawLineStringMode;
  events: { change: number; finish: number; history: number };
  move(x: number, y: number): void;
  click(x: number, y: number): void;
  lineFeatures(): LineFeature[];
  dispose(): void;
}

function createHarness(): Harness {
  const adapter = new SpikeAdapter();
  const lineStringMode = new TerraDrawLineStringMode({
    pointerDistance: 6,
    keyEvents: { finish: 'Enter', cancel: null },
  });
  const draw = new TerraDraw({
    adapter,
    modes: [lineStringMode],
    undoRedo: { modeLevel: new TerraDrawModeUndoRedo() },
  });

  const events = { change: 0, finish: 0, history: 0 };
  draw.on('change', () => events.change++);
  draw.on('finish', () => events.finish++);
  draw.on('history', () => events.history++);

  draw.start();
  draw.setMode('linestring');

  const dispatch = (type: 'pointermove' | 'pointerdown' | 'pointerup', x: number, y: number) => {
    adapter.surface.dispatchEvent(
      new PointerEvent(type, {
        clientX: x,
        clientY: y,
        button: 0,
        buttons: 1,
        isPrimary: true,
        cancelable: true,
      }),
    );
  };

  const lineFeatures = (): LineFeature[] =>
    draw
      .getSnapshot()
      .filter((feature) => feature.geometry.type === 'LineString') as unknown as LineFeature[];

  return {
    draw,
    lineStringMode,
    events,
    move: (x, y) => dispatch('pointermove', x, y),
    // Mirrors real users: the cursor always moves to the click location before clicking, so the
    // pre-click live vertex and the inserted click coordinate coincide.
    click: (x, y) => {
      dispatch('pointermove', x, y);
      dispatch('pointerdown', x, y);
      dispatch('pointerup', x, y);
    },
    lineFeatures,
    dispose: () => {
      draw.stop();
      adapter.surface.remove();
    },
  };
}

let harness: Harness | null = null;

afterEach(() => {
  harness?.dispose();
  harness = null;
});

/** Creates (and registers for cleanup) a fresh harness; one drawing session per test. */
function useHarness(): Harness {
  harness = createHarness();
  return harness;
}

describe('TerraDrawLineStringMode in-progress geometry (T-220 spike)', () => {
  it('commits clicks as waypoints and tracks the cursor as the trailing live vertex', () => {
    const h = useHarness();

    h.move(10, 10);
    h.click(10, 10);
    let line = h.lineFeatures()[0];
    expect(line).toBeDefined();
    expect(line.properties?.['currentlyDrawing']).toBe(true);
    // First click seeds the feature with the point duplicated: [A, A].
    expect(line.geometry.coordinates).toEqual([
      [10, 10],
      [10, 10],
    ]);

    // Between clicks, only the trailing live vertex follows the cursor.
    h.move(19, 9);
    line = h.lineFeatures()[0];
    expect(line.geometry.coordinates).toEqual([
      [10, 10],
      [19, 9],
    ]);

    // A click at the cursor position inserts the coordinate at the end; the previous
    // live vertex becomes committed. Committed waypoints are always
    // `coordinates.slice(0, -1)` while drawing.
    h.click(20, 10);
    line = h.lineFeatures()[0];
    expect(line.geometry.coordinates).toEqual([
      [10, 10],
      [20, 10],
      [20, 10],
    ]);
    expect(h.lineFeatures()).toHaveLength(1);
  });

  it('updateFeatureGeometry on the in-progress feature succeeds but the mode disowns the line', () => {
    const h = useHarness();
    h.click(10, 10);
    h.click(20, 10);

    const line = h.lineFeatures()[0];
    const id = line.id;
    if (id === undefined) {
      throw new Error('expected the in-progress feature to have a store id');
    }
    const changeCountBefore = h.events.change;

    // External swap: replace the straight A→B segment with a dense routed polyline.
    expect(() =>
      h.draw.updateFeatureGeometry(id, {
        type: 'LineString',
        coordinates: [
          [10, 10],
          [15, 12],
          [17, 9],
          [20, 10],
        ],
      }),
    ).not.toThrow();

    // The swap itself lands in the store and emits 'change' (so the controller's
    // change listener would sync the dense coordinates to the service).
    const swapped = h.lineFeatures()[0];
    expect(swapped.geometry.coordinates).toHaveLength(4);
    expect(h.events.change).toBeGreaterThan(changeCountBefore);

    // …but the mode's afterFeatureUpdated hook treats the update as session-ending:
    // undo history is cleared…
    expect(h.draw.canUndo()).toBe(false);

    // …cursor moves no longer rewrite a live vertex (the mode no longer owns the feature)…
    const coordsBeforeMove = swapped.geometry.coordinates.slice();
    h.move(25, 15);
    expect(h.lineFeatures()[0].geometry.coordinates).toEqual(coordsBeforeMove);

    // …and the next click starts a NEW line instead of extending the swapped one.
    h.click(30, 20);
    const lines = h.lineFeatures();
    expect(lines).toHaveLength(2);
    expect(lines[1].geometry.coordinates).toEqual([
      [30, 20],
      [30, 20],
    ]);
    // The swapped feature is orphaned in the store with its dense geometry.
    expect(lines[0].geometry.coordinates).toEqual(coordsBeforeMove);
  });

  it('updateFeatureProperties on the in-progress feature keeps the drawing session alive', () => {
    const h = useHarness();
    h.click(10, 10);
    h.click(20, 10);

    const line = h.lineFeatures()[0];
    if (line.id === undefined) {
      throw new Error('expected the in-progress feature to have a store id');
    }
    h.draw.updateFeatureProperties(line.id, { routed: true });

    // Unlike geometry updates, property updates do not trigger the mode's
    // afterFeatureUpdated disown path: the cursor still tracks…
    h.move(25, 15);
    let updated = h.lineFeatures()[0];
    expect(updated.geometry.coordinates).toEqual([
      [10, 10],
      [20, 10],
      [25, 15],
    ]);

    // …and the next click still extends the SAME feature.
    h.click(30, 20);
    const lines = h.lineFeatures();
    expect(lines).toHaveLength(1);
    updated = lines[0];
    expect(updated.properties?.['routed']).toBe(true);
    expect(updated.geometry.coordinates).toEqual([
      [10, 10],
      [20, 10],
      [30, 20],
      [30, 20],
    ]);
  });

  it('undo restores the previous commit-time snapshot of the geometry', () => {
    const h = useHarness();
    h.click(10, 10);
    h.click(20, 10);
    h.click(30, 20);

    expect(h.draw.canUndo()).toBe(true);
    h.draw.undo();

    // Undo replays the snapshot taken when B was committed — the full geometry at
    // that moment, live vertex included. There is no per-waypoint semantic, so any
    // geometry rewrite that happened between commits (a routed segment swap) would
    // be reverted with it: the controller must re-apply cached routed segments
    // after undo rather than relying on the mode to preserve them.
    const line = h.lineFeatures()[0];
    expect(h.lineFeatures()).toHaveLength(1);
    expect(line.properties?.['currentlyDrawing']).toBe(true);
    expect(line.geometry.coordinates).toEqual([
      [10, 10],
      [20, 10],
      [20, 10],
    ]);
  });

  it('finishing drops the live vertex and clears the drawing flag', () => {
    const h = useHarness();
    h.click(10, 10);
    h.click(20, 10);

    const finishCountBefore = h.events.finish;
    // Same programmatic finish the controller's finish() uses (the map canvas never
    // has focus in the app, so key events are driven by the host).
    h.lineStringMode.onKeyUp({ key: 'Enter', heldKeys: [], preventDefault: () => {} });

    const line = h.lineFeatures()[0];
    expect(line.properties?.['currentlyDrawing']).toBeUndefined();
    expect(line.geometry.coordinates).toEqual([
      [10, 10],
      [20, 10],
    ]);
    expect(h.events.finish).toBeGreaterThan(finishCountBefore);
  });
});
