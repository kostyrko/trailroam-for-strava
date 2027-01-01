import { Injectable, inject, signal } from '@angular/core';
import {
  type Popup,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type Map as MapLibreMap,
  type MapMouseEvent,
} from 'maplibre-gl';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { addFact, trailCard, type MarkedTrail } from './marked-trail-details';
import { describeProgress, trailProgress } from './marked-trail-progress';
import { CLUSTER_LAYER_ID, UNCLUSTERED_POINT_LAYER_ID } from './route-renderer.service';

const SOURCE_ID = 'trailroam-marked-trails';
const DATA_URL = '../trails/tatras-trial.geojson';
const ATTRIBUTION =
  'Trails &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, heights &copy; <a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener noreferrer">Mapterhorn</a>';

/**
 * These move the map when clicked. An activity line does not, and it hides the trail the user
 * has walked, so a click there shows both the activity and the trail.
 */
const ACTIVITY_LAYERS = [CLUSTER_LAYER_ID, UNCLUSTERED_POINT_LAYER_ID];
const NO_TRAIL: FilterSpecification = ['==', ['get', 'ids'], ''];
/** A trail is a thin line, so a click may miss it by this many pixels. */
const CLICK_MARGIN = 5;

type TrailData = GeoJSON.FeatureCollection & { routes: Record<string, MarkedTrail> };

const COLORS = {
  red: '#d9262b',
  blue: '#1d5fd1',
  green: '#16883a',
  yellow: '#f4c20d',
  black: '#1f1f1f',
};

/** Maptoolkit draws every marked trail in one red. Hidden while the real colours are on. */
const MAPTOOLKIT_TRAIL_LAYERS = ['road_hiking', 'road_hiking_shield', 'road_hiking_node_shield'];

/** Trails sharing a path sit side by side: `slot` counts line widths from the middle of the path. */
const byZoom = (value: (width: number) => unknown): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'],
    9, value(1.2), 12, value(2.2), 14, value(3.5), 17, value(6)] as ExpressionSpecification;

/** TRIAL: marked hiking trails of the Tatras in their real colours, from OpenStreetMap. */
@Injectable({ providedIn: 'root' })
export class MarkedTrailsLayerService {
  readonly visible = signal(false);
  private readonly repositories = inject(TRAILROAM_REPOSITORIES);
  private data: Promise<TrailData> | null = null;
  private popup: Popup | null = null;

  toggle(map: MapLibreMap): void {
    this.visible.update((visible) => !visible);
    this.draw(map);
  }

  /** Shows details of the clicked trail. Call once per map. */
  listen(map: MapLibreMap, isEnabled: () => boolean): void {
    map.on('click', (event) => {
      if (isEnabled()) void this.showDetails(map, event);
    });
    map.on('mouseenter', `${SOURCE_ID}-casing`, () => {
      if (isEnabled()) map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', `${SOURCE_ID}-casing`, () => {
      if (isEnabled()) map.getCanvas().style.cursor = '';
    });
  }

  /** Draws the current state again, for example after the basemap was changed. */
  draw(map: MapLibreMap): void {
    const visible = this.visible();
    this.popup?.remove();
    if (visible && !map.getSource(SOURCE_ID)) this.addLayers(map);
    for (const id of ['highlight', 'casing', 'line', 'mark']) {
      this.setVisible(map, `${SOURCE_ID}-${id}`, visible);
    }
    for (const id of MAPTOOLKIT_TRAIL_LAYERS) this.setVisible(map, id, !visible);
  }

  private load(): Promise<TrailData> {
    this.data ??= fetch(new URL(DATA_URL, document.baseURI)).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json() as Promise<TrailData>;
    }).catch((error: unknown) => {
      this.data = null;
      throw error;
    });
    return this.data;
  }

  private async showDetails(map: MapLibreMap, event: MapMouseEvent): Promise<void> {
    // Clicks on a place marker also reach the map.
    if (!this.visible() || event.originalEvent.target !== map.getCanvas()) return;
    const activities = ACTIVITY_LAYERS.filter((id) => map.getLayer(id));
    if (activities.length && map.queryRenderedFeatures(event.point, { layers: activities }).length) return;
    if (!map.getLayer(`${SOURCE_ID}-line`)) return;
    const { x, y } = event.point;
    const within = (margin: number) => map.queryRenderedFeatures(
      [[x - margin, y - margin], [x + margin, y + margin]],
      { layers: [`${SOURCE_ID}-line`] },
    );
    const exact = within(1);
    const hits = exact.length ? exact : within(CLICK_MARGIN);
    const ids = [...new Set(hits.flatMap((hit) => String(hit.properties['ids']).split('|').filter(Boolean)))];
    if (!ids.length) return;

    const [data, { default: maplibregl }] = await Promise.all([this.load(), import('maplibre-gl')]);
    const { routes } = data;
    const tracks = this.loadTracks();
    const content = document.createElement('div');
    content.className = 'marked-trails-popup';
    for (const id of ids) {
      const trail = routes[id];
      if (!trail) continue;
      const card = trailCard(id, trail, COLORS[trail.c as keyof typeof COLORS] ?? '#888888');
      // Where trails share a path, one is open at a time and the map shows which way it goes.
      card.name = 'marked-trail';
      card.open = !content.childElementCount;
      card.addEventListener('toggle', () => {
        if (!card.open || !card.isConnected || !this.popup) return;
        this.highlight(map, id);
        this.moveIntoView(map, this.popup);
      });
      content.append(card);
      const progressText = addFact(card, 'You have done', 'checking…');
      void tracks.then((loaded) => {
        const lines = linesOf(data, id);
        const progress = trailProgress(lines, loaded);
        // The trial data holds long trails only in and around the Tatras.
        const isWhole = trail.km == null || progress.totalMeters >= trail.km * 950;
        progressText.textContent = describeProgress(progress, isWhole);
      }).catch((error: unknown) => {
        progressText.textContent = 'unknown';
        console.error('Could not compare the trail with activities', error);
      });
    }
    const note = document.createElement('p');
    note.className = 'marked-trail-note';
    note.textContent = 'Climb and time are estimates from the lower end. On the ground, follow the signs.';
    content.append(note);

    this.popup?.remove();
    const popup = new maplibregl.Popup({ maxWidth: '300px', focusAfterOpen: false }).setLngLat(event.lngLat).setDOMContent(content).addTo(map);
    popup.on('close', () => {
      if (this.popup === popup) this.popup = null;
      this.highlight(map, null);
    });
    this.popup = popup;
    this.highlight(map, ids[0]);
    this.moveIntoView(map, popup);
  }

  /** All recorded activities, whatever the map filters show. */
  private async loadTracks(): Promise<[number, number][][]> {
    const [activities, routes] = await Promise.all([
      this.repositories.activities.list(),
      this.repositories.activityRoutes.list(),
    ]);
    const skipped = new Set(activities
      .filter((activity) => activity.activityStatus === 'planned' || activity.sportType.startsWith('Virtual'))
      .map((activity) => activity.id));
    return routes.filter((route) => !skipped.has(route.activityId)).map((route) => route.simplifiedCoordinates);
  }

  /** Moves the map when the popup would end up under the controls around it. */
  private moveIntoView(map: MapLibreMap, popup: Popup): void {
    const box = popup.getElement().getBoundingClientRect();
    const area = map.getContainer().getBoundingClientRect();
    const shift = (start: number, end: number, from: number, to: number) => Math.min(start - from, 0) || Math.max(end - to, 0);
    const x = shift(box.left, box.right, area.left + 60, area.right - 75);
    const y = shift(box.top, box.bottom, area.top + 65, area.bottom - 50);
    if (x || y) map.panBy([x, y]);
  }

  private highlight(map: MapLibreMap, id: string | null): void {
    const layer = `${SOURCE_ID}-highlight`;
    if (map.getLayer(layer)) map.setFilter(layer, id ? ['in', `|${id}|`, ['get', 'ids']] : NO_TRAIL);
  }

  private setVisible(map: MapLibreMap, id: string, visible: boolean): void {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }

  private addLayers(map: MapLibreMap): void {
    map.addSource(SOURCE_ID, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      attribution: ATTRIBUTION,
    });
    void this.load().then(
      (data) => map.getSource<GeoJSONSource>(SOURCE_ID)?.setData(data),
      (error: unknown) => console.error('Could not load the trails', error),
    );
    for (const [name, color] of Object.entries(COLORS)) {
      const id = `${SOURCE_ID}-${name}`;
      if (!map.hasImage(id)) map.addImage(id, trailMark(color), { pixelRatio: 2 });
    }
    // Names stay readable above the trails.
    const before = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;
    const layout = { 'line-join': 'round' as const, 'line-cap': 'butt' as const };
    const offset = byZoom((width) => ['*', ['get', 'slot'], width]);
    map.addLayer({
      id: `${SOURCE_ID}-highlight`, type: 'line', source: SOURCE_ID, filter: NO_TRAIL,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ff7a00', 'line-opacity': 0.55, 'line-width': byZoom((width) => width * 2 + 8), 'line-offset': offset },
    }, before);
    map.addLayer({
      id: `${SOURCE_ID}-casing`, type: 'line', source: SOURCE_ID, layout,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.85, 'line-width': byZoom((width) => width + 2), 'line-offset': offset },
    }, before);
    map.addLayer({
      id: `${SOURCE_ID}-line`, type: 'line', source: SOURCE_ID, layout,
      paint: {
        'line-color': ['match', ['get', 'color'], ...Object.entries(COLORS).flat(), '#888888'] as unknown as ExpressionSpecification,
        'line-width': byZoom((width) => width),
        'line-offset': offset,
      },
    }, before);
    map.addLayer({
      id: `${SOURCE_ID}-mark`, type: 'symbol', source: SOURCE_ID, minzoom: 13,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 260,
        'icon-image': ['concat', `${SOURCE_ID}-`, ['get', 'color']],
        'icon-rotation-alignment': 'viewport',
        'icon-padding': 12,
      },
    });
  }
}

function linesOf(data: TrailData, id: string): [number, number][][] {
  return data.features
    .filter((feature) => String(feature.properties?.['ids']).includes(`|${id}|`))
    .map((feature) => (feature.geometry as GeoJSON.LineString).coordinates as [number, number][]);
}

/** The painted mark: a coloured stripe between two white ones. */
function trailMark(color: string): ImageData {
  const size = 30;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#5b645f';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#ffffff';
  context.fillRect(2, 2, size - 4, size - 4);
  context.fillStyle = color;
  context.fillRect(2, 10, size - 4, 10);
  return context.getImageData(0, 0, size, size);
}
