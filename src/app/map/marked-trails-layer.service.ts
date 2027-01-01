import { Injectable, effect, inject, untracked } from '@angular/core';
import type {
  ExpressionSpecification,
  FilterSpecification,
  Map as MapLibreMap,
  MapMouseEvent,
  Popup,
} from 'maplibre-gl';
import type { PMTiles, Protocol, Source } from 'pmtiles';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { addFact, trailCard } from './marked-trail-details';
import { describeProgress, trailProgress } from './marked-trail-progress';
import { CLUSTER_LAYER_ID, UNCLUSTERED_POINT_LAYER_ID } from './route-renderer.service';
import { TRAIL_COLORS, TRAIL_MARK_IMAGE, drawTrailMarks } from './trail-mark';
import { TrailPackService } from './trail-pack.service';
import { TRAIL_COUNTRIES, type MarkedTrail, type TrailCountryId } from './trail-packs';
import { trailLines } from './trail-tiles';

const PREFIX = 'trailroam-marked-trails';
const PARTS = ['highlight', 'casing', 'line', 'mark'] as const;
const ATTRIBUTION =
  'Trails &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, heights &copy; <a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener noreferrer">Mapterhorn</a>';

/**
 * These move the map when clicked. An activity line does not, and it hides the trail the user
 * has walked, so a click there shows both the activity and the trail.
 */
const ACTIVITY_LAYERS = [CLUSTER_LAYER_ID, UNCLUSTERED_POINT_LAYER_ID];
const NO_TRAIL: FilterSpecification = ['==', ['get', 'r'], ''];
/** A trail is a thin line, so a click may miss it by this many pixels. */
const CLICK_MARGIN = 5;

/** Maptoolkit draws every marked trail in one red. Hidden while the real colours are on. */
const MAPTOOLKIT_TRAIL_LAYERS = ['road_hiking', 'road_hiking_shield', 'road_hiking_node_shield'];

/** Trails sharing a path sit side by side: `s` counts line widths from the middle of the path. */
const byZoom = (value: (width: number) => unknown): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'],
    7, value(0.8), 9, value(1.2), 12, value(2.2), 14, value(3.5), 17, value(6)] as ExpressionSpecification;

interface Library {
  tracks: [number, number][][];
  /** Activities whose GPS track hasn't been downloaded. */
  missing: number;
}

interface Hit {
  country: TrailCountryId;
  /** Position in the country's details. */
  index: number;
  trail: MarkedTrail;
}

const layerId = (country: TrailCountryId, part: (typeof PARTS)[number]) => `${PREFIX}-${country}-${part}`;

/** Draws the marked hiking trails of the downloaded countries in the colours painted on the ground. */
@Injectable({ providedIn: 'root' })
export class MarkedTrailsLayerService {
  private readonly packs = inject(TrailPackService);
  private readonly repositories = inject(TRAILROAM_REPOSITORIES);
  private readonly tiles = new Map<TrailCountryId, PMTiles>();
  private readonly details = new Map<TrailCountryId, Promise<MarkedTrail[]>>();
  private protocol: Protocol | null = null;
  private map: MapLibreMap | null = null;
  private popup: Popup | null = null;

  constructor() {
    effect(() => {
      this.packs.states();
      untracked(() => this.draw());
    });
  }

  /** Call once per map. */
  init(map: MapLibreMap, isEnabled: () => boolean): void {
    this.map = map;
    map.on('styleimagemissing', ({ id }) => {
      if (!id.startsWith(TRAIL_MARK_IMAGE) || map.hasImage(id)) return;
      map.addImage(id, drawTrailMarks(id.slice(TRAIL_MARK_IMAGE.length).split('\n')), { pixelRatio: 2 });
    });
    map.on('click', (event) => {
      if (isEnabled()) void this.showDetails(map, event);
    });
    for (const { id } of TRAIL_COUNTRIES) {
      map.on('mouseenter', layerId(id, 'casing'), () => {
        if (isEnabled()) map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', layerId(id, 'casing'), () => {
        if (isEnabled()) map.getCanvas().style.cursor = '';
      });
    }
    this.draw();
  }

  /** Forgets the map. Removing the map also removes its listeners. */
  detach(): void {
    this.map = null;
    this.popup = null;
  }

  /** Draws the current state again, for example after the basemap was changed. */
  draw(): void {
    const map = this.map;
    if (!map?.getStyle()) return;
    this.popup?.remove();
    const states = this.packs.states();
    for (const { id } of TRAIL_COUNTRIES) {
      const { version, shown } = states[id];
      const source = `${PREFIX}-${id}`;
      // A new version has a new address, so the old tiles are dropped.
      const url = version && `pmtiles://${this.fileKey(id, version)}`;
      const drawn = map.getStyle().sources[source];
      if (drawn && (!url || (drawn as { url?: string }).url !== url)) {
        for (const part of PARTS) if (map.getLayer(layerId(id, part))) map.removeLayer(layerId(id, part));
        map.removeSource(source);
      }
      if (!url) {
        this.tiles.delete(id);
        this.details.delete(id);
      } else if (shown && !map.getSource(source)) {
        void this.addCountry(map, id, url);
      }
      for (const part of PARTS) this.setVisible(map, layerId(id, part), shown);
    }
    const anyShown = Object.values(states).some((state) => state.shown);
    for (const id of MAPTOOLKIT_TRAIL_LAYERS) this.setVisible(map, id, !anyShown);
  }

  private fileKey(country: TrailCountryId, version: string): string {
    return `${country}-${version}`;
  }

  private setVisible(map: MapLibreMap, id: string, visible: boolean): void {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }

  private async addCountry(map: MapLibreMap, country: TrailCountryId, url: string): Promise<void> {
    try {
      const [file, { default: maplibregl }, { PMTiles, Protocol }] = await Promise.all([
        this.packs.tiles(country), import('maplibre-gl'), import('pmtiles'),
      ]);
      if (!this.protocol) {
        this.protocol = new Protocol();
        maplibregl.addProtocol('pmtiles', this.protocol.tile);
      }
      const key = url.slice('pmtiles://'.length);
      if (!this.protocol.get(key)) this.protocol.add(new PMTiles(blobSource(key, file)));
      if (this.tiles.get(country)?.source.getKey() !== key) this.details.delete(country);
      this.tiles.set(country, this.protocol.get(key)!);
    } catch (error) {
      console.error('Could not show the trails', error);
      return;
    }
    // The user may have switched it off or changed the map meanwhile.
    const source = `${PREFIX}-${country}`;
    if (this.map !== map || !this.packs.states()[country].shown || map.getSource(source)) return;
    map.addSource(source, { type: 'vector', url, attribution: ATTRIBUTION });
    // Names and the user's own activities stay above the trails.
    const before = map.getStyle().layers.find(
      ({ id, type }) => !id.startsWith(PREFIX) && (type === 'symbol' || id.startsWith('trailroam-')))?.id;
    const offset = byZoom((width) => ['*', ['get', 's'], width]);
    const shared = { source, 'source-layer': 'trails' };
    const layout = { 'line-join': 'round' as const, 'line-cap': 'butt' as const };
    map.addLayer({
      ...shared, id: layerId(country, 'highlight'), type: 'line', filter: NO_TRAIL,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ff7a00', 'line-opacity': 0.55, 'line-width': byZoom((width) => width * 2 + 8), 'line-offset': offset },
    }, before);
    map.addLayer({
      ...shared, id: layerId(country, 'casing'), type: 'line', layout,
      // White trails need a dark edge.
      paint: {
        'line-color': ['case', ['==', ['get', 'c'], 'white'], '#5b645f', '#ffffff'],
        'line-opacity': 0.85, 'line-width': byZoom((width) => width + 2), 'line-offset': offset,
      },
    }, before);
    map.addLayer({
      ...shared, id: layerId(country, 'line'), type: 'line', layout,
      paint: {
        'line-color': ['match', ['get', 'c'], ...Object.entries(TRAIL_COLORS).flat(), TRAIL_COLORS['other']] as unknown as ExpressionSpecification,
        'line-width': byZoom((width) => width),
        'line-offset': offset,
      },
    }, before);
    map.addLayer({
      ...shared, id: layerId(country, 'mark'), type: 'symbol', minzoom: 12, filter: ['has', 'm'],
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 260,
        'icon-image': ['concat', TRAIL_MARK_IMAGE, ['get', 'm']],
        'icon-rotation-alignment': 'viewport',
        'icon-padding': 12,
      },
    });
    for (const id of MAPTOOLKIT_TRAIL_LAYERS) this.setVisible(map, id, false);
  }

  private loadDetails(country: TrailCountryId): Promise<MarkedTrail[]> {
    let details = this.details.get(country);
    if (!details) {
      details = this.packs.details(country);
      this.details.set(country, details);
      details.catch(() => this.details.delete(country));
    }
    return details;
  }

  private async showDetails(map: MapLibreMap, event: MapMouseEvent): Promise<void> {
    // Clicks on a place marker also reach the map.
    if (event.originalEvent.target !== map.getCanvas()) return;
    const activities = ACTIVITY_LAYERS.filter((id) => map.getLayer(id));
    if (activities.length && map.queryRenderedFeatures(event.point, { layers: activities }).length) return;
    const countries = TRAIL_COUNTRIES.filter(({ id }) => this.packs.states()[id].shown && map.getLayer(layerId(id, 'line')));
    if (!countries.length) return;
    const { x, y } = event.point;
    const within = (margin: number) => map.queryRenderedFeatures(
      [[x - margin, y - margin], [x + margin, y + margin]],
      { layers: countries.map(({ id }) => layerId(id, 'line')) },
    );
    const exact = within(1);
    const found = exact.length ? exact : within(CLICK_MARGIN);
    if (!found.length) return;

    let hits: Hit[];
    let maplibregl: typeof import('maplibre-gl');
    try {
      [hits, { default: maplibregl }] = await Promise.all([
        this.trailsOf(found.map((feature) => ({
          country: countries.find(({ id }) => feature.layer.id === layerId(id, 'line'))!.id,
          routes: String(feature.properties['r']),
        }))),
        import('maplibre-gl'),
      ]);
    } catch (error) {
      console.error('Could not read the trail details', error);
      return;
    }
    if (!hits.length || this.map !== map) return;

    const library = this.loadLibrary();
    const content = document.createElement('div');
    content.className = 'marked-trails-popup';
    for (const hit of hits) {
      const card = trailCard(hit.trail);
      // Where trails share a path, one is open at a time and the map shows which way it goes.
      card.name = 'marked-trail';
      card.open = !content.childElementCount;
      card.addEventListener('toggle', () => {
        if (!card.open || !card.isConnected || !this.popup) return;
        this.highlight(map, hit);
        this.moveIntoView(map, this.popup);
      });
      content.append(card);
      this.addProgress(card, hit, library);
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
    this.highlight(map, hits[0]);
    this.moveIntoView(map, popup);
  }

  /** The trails behind the clicked lines. One that crosses a border is in the data of both countries. */
  private async trailsOf(found: { country: TrailCountryId; routes: string }[]): Promise<Hit[]> {
    const hits = new Map<number, Hit>();
    for (const { country, routes } of found) {
      const details = await this.loadDetails(country);
      for (const index of routes.split('|').filter(Boolean).map(Number)) {
        const trail = details[index];
        if (trail && !hits.has(trail.i)) hits.set(trail.i, { country, index, trail });
      }
    }
    return [...hits.values()];
  }

  private addProgress(card: HTMLElement, { country, index, trail }: Hit, library: Promise<Library>): void {
    const tiles = this.tiles.get(country);
    if (!tiles) return;
    const text = addFact(card, 'Your activities', 'checking…');
    void Promise.all([trailLines(tiles, index, trail), library]).then(([lines, { tracks, missing }]) => {
      // Without a length, a part of the trail lies outside the data.
      text.textContent = describeProgress(
        trailProgress(lines, tracks), trail.km != null, { tracks: tracks.length, missing });
    }).catch((error: unknown) => {
      text.textContent = 'could not be compared';
      console.error('Could not compare the trail with activities', error);
    });
  }

  /** All recorded activities, whatever the map filters show. */
  private async loadLibrary(): Promise<Library> {
    const [activities, routes] = await Promise.all([
      this.repositories.activities.list(),
      this.repositories.activityRoutes.list(),
    ]);
    const recorded = new Map(activities
      .filter((activity) => activity.activityStatus !== 'planned' && !activity.sportType.startsWith('Virtual'))
      .map((activity) => [activity.id, activity]));
    const tracks = routes.filter((route) => recorded.has(route.activityId) && route.simplifiedCoordinates.length > 1);
    for (const { activityId } of tracks) recorded.delete(activityId);
    // Indoor activities have no track to miss.
    const missing = [...recorded.values()].filter((activity) => activity.routeSyncStatus !== 'no_route').length;
    return { tracks: tracks.map((route) => route.simplifiedCoordinates), missing };
  }

  /** Moves the map when the popup would end up under the controls around it. */
  private moveIntoView(map: MapLibreMap, popup: Popup): void {
    const box = popup.getElement().getBoundingClientRect();
    const area = map.getContainer().getBoundingClientRect();
    const shift = (start: number, end: number, from: number, to: number) => Math.min(start - from, 0) || Math.max(end - to, 0);
    // The side panel covers the left of the map. The zoom buttons stand beside it.
    const zoom = map.getContainer().querySelector('.maplibregl-ctrl-top-left')?.getBoundingClientRect();
    const x = shift(box.left, box.right, Math.max(area.left, zoom?.right ?? 0) + 15, area.right - 75);
    const y = shift(box.top, box.bottom, area.top + 65, area.bottom - 50);
    if (x || y) map.panBy([x, y]);
  }

  private highlight(map: MapLibreMap, hit: Hit | null): void {
    for (const { id } of TRAIL_COUNTRIES) {
      const layer = layerId(id, 'highlight');
      if (!map.getLayer(layer)) continue;
      map.setFilter(layer, hit?.country === id ? ['in', `|${hit.index}|`, ['get', 'r']] : NO_TRAIL);
    }
  }
}

/** Reads the tiles straight from the file on this device. */
function blobSource(key: string, file: Blob): Source {
  return {
    getKey: () => key,
    getBytes: async (offset, length) => ({ data: await file.slice(offset, offset + length).arrayBuffer() }),
  };
}
