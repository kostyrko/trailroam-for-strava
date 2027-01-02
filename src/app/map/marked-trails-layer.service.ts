import { Injectable, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import type {
  ExpressionSpecification,
  FilterSpecification,
  LngLat,
  Map as MapLibreMap,
  MapMouseEvent,
} from 'maplibre-gl';
import type { PMTiles, Protocol, Source } from 'pmtiles';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { COULD_NOT_COMPARE, summarizeProgress, trailProgress, type ProgressSummary } from './marked-trail-progress';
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

interface Selection {
  hits: Hit[];
  open: Hit;
  library: Promise<Library>;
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
  private readonly injector = inject(Injector);
  private readonly selection = signal<Selection | null>(null);

  /** The trails on the clicked path, and the one whose details are open. */
  readonly selected = computed(() => {
    const selection = this.selection();
    return selection && { trails: selection.hits.map(({ trail }) => trail), id: selection.open.trail.i };
  });
  /** Null while the open trail is compared with the user's activities. */
  readonly progress = signal<ProgressSummary | null>(null);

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
    this.close();
    this.map = null;
  }

  /** Draws the current state again, for example after the basemap was changed. */
  draw(): void {
    const map = this.map;
    if (!map?.getStyle()) return;
    const states = this.packs.states();
    const open = this.selection()?.open;
    if (open && !states[open.country].shown) this.close();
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
      paint: { 'line-color': '#00b5d8', 'line-opacity': 0.6, 'line-width': byZoom((width) => width * 2 + 8), 'line-offset': offset },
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
    // The basemap was changed while a trail was open.
    this.highlight();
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
    if (!countries.length) return this.close();
    const { x, y } = event.point;
    const within = (margin: number) => map.queryRenderedFeatures(
      [[x - margin, y - margin], [x + margin, y + margin]],
      { layers: countries.map(({ id }) => layerId(id, 'line')) },
    );
    const exact = within(1);
    const found = exact.length ? exact : within(CLICK_MARGIN);
    if (!found.length) return this.close();

    let hits: Hit[];
    try {
      hits = await this.trailsOf(found.map((feature) => ({
        country: countries.find(({ id }) => feature.layer.id === layerId(id, 'line'))!.id,
        routes: String(feature.properties['r']),
      })));
    } catch (error) {
      console.error('Could not read the trail details', error);
      return;
    }
    if (!hits.length || this.map !== map) return;
    this.openHit({ hits, open: hits[0], library: this.loadLibrary() });
    afterNextRender(() => this.keepInSight(map, event.lngLat), { injector: this.injector });
  }

  /** Opens another trail of the clicked path. */
  select(id: number): void {
    const selection = this.selection();
    const open = selection?.hits.find(({ trail }) => trail.i === id);
    if (selection && open) this.openHit({ ...selection, open });
  }

  close(): void {
    if (!this.selection()) return;
    this.selection.set(null);
    this.highlight();
  }

  /** Zooms out or in until the open trail fits beside its details. */
  async showWhole(): Promise<void> {
    const map = this.map;
    const open = this.selection()?.open;
    const tiles = open && this.tiles.get(open.country);
    if (!map || !open || !tiles) return;
    try {
      const points = (await trailLines(tiles, open.index, open.trail)).flat();
      if (!points.length || this.map !== map) return;
      const [lngs, lats] = [points.map(([lng]) => lng), points.map(([, lat]) => lat)];
      const least = (values: number[]) => values.reduce((a, b) => Math.min(a, b));
      const most = (values: number[]) => values.reduce((a, b) => Math.max(a, b));
      const area = map.getContainer().getBoundingClientRect();
      const free = this.freeArea(map);
      map.fitBounds([[least(lngs), least(lats)], [most(lngs), most(lats)]], {
        padding: {
          left: free.left - area.left, right: area.right - free.right,
          top: free.top - area.top, bottom: area.bottom - free.bottom,
        },
        maxZoom: 15,
      });
    } catch (error) {
      console.error('Could not show the whole trail', error);
    }
  }

  private openHit(selection: Selection): void {
    this.selection.set(selection);
    this.progress.set(null);
    this.highlight();
    void this.compare(selection);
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

  private async compare(selection: Selection): Promise<void> {
    const { country, index, trail } = selection.open;
    const tiles = this.tiles.get(country);
    let progress = COULD_NOT_COMPARE;
    try {
      if (tiles) {
        const [lines, { tracks, missing }] = await Promise.all([trailLines(tiles, index, trail), selection.library]);
        // Without a length, a part of the trail lies outside the data.
        progress = summarizeProgress(trailProgress(lines, tracks), trail.km != null, { tracks: tracks.length, missing });
      }
    } catch (error) {
      console.error('Could not compare the trail with activities', error);
    }
    if (this.selection() === selection) this.progress.set(progress);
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

  /** The part of the map, in the window, that no panel, card or button covers. */
  private freeArea(map: MapLibreMap): { left: number; right: number; top: number; bottom: number } {
    const area = map.getContainer().getBoundingClientRect();
    // The side panel covers the left of the map. The zoom buttons stand beside it.
    const zoom = map.getContainer().querySelector('.maplibregl-ctrl-top-left')?.getBoundingClientRect();
    const card = document.querySelector('app-marked-trail-card')?.getBoundingClientRect();
    const free = { left: Math.max(area.left, zoom?.right ?? 0) + 15, right: area.right - 75, top: area.top + 65, bottom: area.bottom - 50 };
    if (!card) return free;
    // The card stands beside the trail or, in a narrow window, below it.
    const beside = { ...free, left: Math.max(free.left, card.right + 20) };
    const above = { ...free, bottom: Math.min(free.bottom, card.top - 20) };
    const size = ({ left, right, top, bottom }: typeof free) => Math.max(0, right - left) * Math.max(0, bottom - top);
    return size(beside) >= size(above) ? beside : above;
  }

  /** Moves the map when the details would cover the clicked spot. */
  private keepInSight(map: MapLibreMap, spot: LngLat): void {
    const area = map.getContainer().getBoundingClientRect();
    const { left, right, top, bottom } = this.freeArea(map);
    const point = map.project(spot);
    const shift = (at: number, from: number, to: number) => Math.min(at - from, 0) || Math.max(at - to, 0);
    const x = shift(area.left + point.x, left, right);
    const y = shift(area.top + point.y, top, bottom);
    if (x || y) map.panBy([x, y]);
  }

  private highlight(): void {
    const map = this.map;
    const hit = this.selection()?.open;
    for (const { id } of TRAIL_COUNTRIES) {
      const layer = layerId(id, 'highlight');
      if (!map?.getLayer(layer)) continue;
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
