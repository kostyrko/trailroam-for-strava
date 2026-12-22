import {
  Component,
  computed,
  input,
  output,
  signal,
  afterNextRender,
  viewChild,
  ElementRef,
  inject,
  effect,
  DestroyRef,
} from '@angular/core';
import type { Map as MapLibreMap, GeoJSONSource } from 'maplibre-gl';
import { IconComponent } from '../shared/icon.component';
import { RouteSparklineComponent } from '../activities/route-sparkline.component';
import { ElevationProfileComponent } from './elevation-profile.component';
import type { RouteGeometryRecord, TrailRecord } from '../storage/storage.models';
import type { SidebarTrailItem } from './map-activity-panel.component';
import type { MapRouteFeature } from './mock-routes';
import {
  formatDistance,
  formatDuration,
  formatDurationHours,
  formatElevation,
  formatDate,
  formatDateShort,
} from '../shared/formatters';
import { sportTypeEmojiFromString } from '../shared/activity-display';
import { MapLibreService } from './maplibre.service';
import { BasemapProviderService, AVAILABLE_PROVIDERS } from './basemap-provider.service';
import type { BasemapProviderConfig } from './basemap-provider';
import { buildSpeedSegments } from '../shared/speed-segments';
import { SpeedLegendComponent } from '../shared/speed-legend.component';
import { MapControlsService } from './map-controls.service';
import { SpeedRouteRendererService } from './speed-route-renderer.service';
import { StatTileComponent } from '../shared/stat-tile.component';
import { OverflowMenuDirective } from '../shared/overflow-menu.directive';

function dayCount(a: string, b: string): number {
  const d1 = new Date(a);
  const d2 = new Date(b);
  const diff = d2.getTime() - d1.getTime();
  return Math.max(1, Math.round(diff / 86400000) + 1);
}

@Component({
  selector: 'app-trail-detail-panel',
  imports: [IconComponent, RouteSparklineComponent, ElevationProfileComponent, SpeedLegendComponent, StatTileComponent, OverflowMenuDirective],
  templateUrl: './trail-detail-panel.component.html',
  styleUrl: './trail-detail-panel.component.scss',
})
export class TrailDetailPanelComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly mapControls = inject(MapControlsService);
  private readonly speedRouteRenderer = inject(SpeedRouteRendererService);
  private readonly mapLibreService = inject(MapLibreService);
  private readonly basemapProviderService = inject(BasemapProviderService);

  readonly trail = input.required<SidebarTrailItem>();
  readonly allRoutes = input<MapRouteFeature[]>([]);
  /** Profile data is loaded by the host; this component never accesses storage. */
  readonly trailGeometry = input<RouteGeometryRecord | null>(null);
  /** The host determines the destination of the secondary footer action. */
  readonly context = input<'map' | 'logbook'>('map');

  readonly selectActivity = output<MapRouteFeature>();
  readonly fitToTrail = output<void>();
  readonly close = output<void>();
  readonly hoveredActivityId = output<string | null>();
  readonly mapExpandChange = output<boolean>();
  /** Hosts own all trail mutations and navigation. */
  readonly editTrail = output<TrailRecord>();
  readonly deleteTrail = output<TrailRecord>();
  readonly exportTrail = output<TrailRecord>();
  readonly openInMap = output<TrailRecord>();
  readonly openInLogbook = output<TrailRecord>();

  private readonly miniMapContainer = viewChild<ElementRef<HTMLDivElement>>('miniMapContainer');
  private mapInstance: MapLibreMap | null = null;
  private readonly mapReady = signal(false);
  protected readonly mapExpanded = signal(false);
  protected readonly speedLegend = signal(false);
  protected readonly layerMenuOpen = signal(false);
  protected readonly activeLayerId = signal('openfreemap');
  protected readonly AVAILABLE_PROVIDERS = AVAILABLE_PROVIDERS;

  /* ── Trail-level elevation profile ──────────── */

  protected readonly trailElevations = computed<number[] | undefined>(
    () => this.trailGeometry()?.elevations,
  );
  protected readonly trailCumulativeDistances = computed<number[] | undefined>(
    () => this.trailGeometry()?.cumulativeDistances,
  );
  protected readonly trailCoords = computed<[number, number][] | undefined>(
    () => this.trailGeometry()?.coordinates,
  );
  protected readonly trailTotalDistanceMeters = computed(() => {
    const dists = this.trailCumulativeDistances();
    return dists && dists.length > 0 ? dists[dists.length - 1] : this.trail().totalDistanceMeters;
  });

  /* ── Computed ─────────────────────────────────── */

  protected readonly days = computed(() => {
    const t = this.trail();
    return dayCount(t.firstDate, t.lastDate);
  });

  protected readonly routeLookup = computed<Map<string, MapRouteFeature>>(() => {
    const map = new Map<string, MapRouteFeature>();
    for (const r of this.allRoutes()) {
      map.set(r.activityId, r);
    }
    return map;
  });

  private readonly allTrailCoords = computed<[number, number][]>(() => {
    const t = this.trail();
    const result: [number, number][] = [];
    for (const member of t.memberActivities) {
      const route = this.routeLookup().get(member.activityId);
      if (route?.coordinates) {
        result.push(...route.coordinates);
      }
    }
    return result;
  });

  /* ── Insights ─────────────────────────────────── */

  protected readonly highestElevation = computed(() => {
    return Math.max(
      0,
      ...this.trail().memberActivities.map((r) => r.activity.totalElevationGainMeters ?? 0),
    );
  });

  protected readonly longestActivity = computed(() => {
    return Math.max(0, ...this.trail().memberActivities.map((r) => r.activity.distanceMeters ?? 0));
  });

  protected readonly avgDistancePerDay = computed(() => {
    const d = this.days();
    const total = this.trail().totalDistanceMeters;
    return d > 0 ? total / d : 0;
  });

  protected readonly totalElevation = computed(() => {
    return this.trail().memberActivities.reduce(
      (s, r) => s + (r.activity.totalElevationGainMeters ?? 0),
      0,
    );
  });

  /* ── Formatting ───────────────────────────────── */

  protected readonly formatDistance = formatDistance;
  protected readonly formatDuration = formatDuration;
  protected readonly formatDurationHours = formatDurationHours;
  protected readonly formatElevation = formatElevation;
  protected readonly formatDate = formatDate;
  protected readonly formatDateShort = formatDateShort;
  protected readonly sportTypeEmojiFromString = sportTypeEmojiFromString;

  constructor() {
    afterNextRender(() => this.initMiniMap());

    effect(() => {
      this.trail();
      this.allRoutes();
      if (this.mapReady() && this.mapInstance) {
        this.renderMiniMapRoutes();
      }
    });

    // The layer menu is separate from the reusable overflow menu in the header.
    const clickHandler = (): void => {
      this.layerMenuOpen.set(false);
    };
    globalThis.addEventListener('click', clickHandler);
    this.destroyRef.onDestroy(() => globalThis.removeEventListener('click', clickHandler));
  }

  /* ── Template helpers ─────────────────────────── */

  protected isLast(index: number, total: number): boolean {
    return index >= total - 1;
  }

  protected isFirstOfDay(index: number, members: SidebarTrailItem['memberActivities']): boolean {
    if (index === 0) return true;
    const prev = new Date(members[index - 1].activity.startDate).toDateString();
    const cur = new Date(members[index].activity.startDate).toDateString();
    return prev !== cur;
  }

  protected dayIndex(index: number, members: SidebarTrailItem['memberActivities']): number {
    let day = 1;
    for (let i = 0; i <= index; i++) {
      if (i > 0) {
        const prev = new Date(members[i - 1].activity.startDate).toDateString();
        const cur = new Date(members[i].activity.startDate).toDateString();
        if (prev !== cur) day++;
      }
    }
    return day;
  }

  /* ── Event handlers ───────────────────────────── */

  protected onActivityClick(route: MapRouteFeature): void {
    this.selectActivity.emit(route);
  }

  protected onActivityHover(route: MapRouteFeature | null): void {
    this.hoveredActivityId.emit(route?.activityId ?? null);
  }

  protected onMiniMapClick(): void {
    this.fitToTrail.emit();
  }

  protected toggleMapExpand(): void {
    const expanded = !this.mapExpanded();
    this.mapExpanded.set(expanded);
    this.mapExpandChange.emit(expanded);
    setTimeout(() => this.mapInstance?.resize(), 100);
  }

  protected toggleLayerMenu(event: MouseEvent): void {
    event.stopPropagation();
    this.layerMenuOpen.update((v) => !v);
  }

  protected selectLayer(config: BasemapProviderConfig): void {
    this.layerMenuOpen.set(false);
    if (config.id === this.activeLayerId()) return;

    this.activeLayerId.set(config.id);
    this.basemapProviderService.setProvider(config);
    const map = this.mapInstance;
    if (map) this.mapControls.switchBasemap(map, config, () => this.renderMiniMapRoutes());
  }

  protected onEditTrail(): void { this.editTrail.emit(this.trail().trail); }

  protected onDeleteTrail(): void { this.deleteTrail.emit(this.trail().trail); }

  protected exportGpx(): void { this.exportTrail.emit(this.trail().trail); }

  protected onOpenContext(): void {
    const trail = this.trail().trail;
    if (this.context() === 'logbook') this.openInMap.emit(trail);
    else this.openInLogbook.emit(trail);
  }

  protected getRouteCoords(activityId: string): [number, number][] | null {
    return this.routeLookup().get(activityId)?.coordinates ?? null;
  }

  protected getRouteForActivity(activityId: string): MapRouteFeature | undefined {
    return this.routeLookup().get(activityId);
  }

  private avgSpeedMs(route: MapRouteFeature): number | undefined {
    const a = route.activity;
    if (a.averageSpeedMetersPerSecond) return a.averageSpeedMetersPerSecond;
    if (a.distanceMeters && a.movingTimeSeconds) return a.distanceMeters / a.movingTimeSeconds;
    return undefined;
  }

  /* ── Mini map ─────────────────────────────────── */

  private async initMiniMap(): Promise<void> {
    if (this.mapReady()) return;
    const container = this.miniMapContainer()?.nativeElement;
    if (!container) return;

    const provider = this.basemapProviderService.getDefaultProvider();
    const map = await this.mapLibreService.createMap(container, provider);
    this.mapInstance = map;

    map.dragPan.enable();
    map.scrollZoom.enable();
    map.boxZoom.enable();
    map.doubleClickZoom.enable();
    map.touchZoomRotate.enable();
    map.keyboard.enable();

    void this.mapControls.addDefaultControls(map);

    this.mapReady.set(true);

    const doRender = () => {
      this.renderMiniMapRoutes();
      this.addTrailHoverPointLayer();
    };
    if (map.isStyleLoaded()) {
      doRender();
    } else {
      map.once('load', doRender);
    }
  }

  /* ── Elevation hover dot on mini map ─────────── */

  private addTrailHoverPointLayer(): void {
    const map = this.mapInstance;
    if (!map || map.getSource('trail-hover-point')) return;
    map.addSource('trail-hover-point', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });
    map.addLayer({
      id: 'trail-hover-point-layer',
      type: 'circle',
      source: 'trail-hover-point',
      paint: {
        'circle-color': '#14211b',
        'circle-radius': 5,
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
      },
    });
  }

  protected onTrailElevationHover(pos: { lng: number; lat: number } | null): void {
    const map = this.mapInstance;
    if (!map) return;
    const source = map.getSource('trail-hover-point') as GeoJSONSource | undefined;
    if (!source) return;
    source.setData(
      pos
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [pos.lng, pos.lat] },
                properties: {},
              },
            ],
          }
        : { type: 'FeatureCollection', features: [] },
    );
  }

  private renderMiniMapRoutes(): void {
    const map = this.mapInstance;
    if (!map) return;

    if (!map.isStyleLoaded()) {
      map.once('load', () => this.renderMiniMapRoutes());
      return;
    }

    const coords = this.allTrailCoords();
    const t = this.trail();
    if (coords.length < 2) return;

    // Build speed-colored segments for each activity
    let allSegments: GeoJSON.Feature<GeoJSON.LineString>[] = [];
    for (const member of t.memberActivities) {
      const route = this.routeLookup().get(member.activityId);
      if (!route?.coordinates || route.coordinates.length < 2) continue;
      const avgMs = this.avgSpeedMs(route);
      if (avgMs) {
        const segs = buildSpeedSegments(route.coordinates, avgMs);
        allSegments.push(...segs);
      } else {
        // Fallback: single segment per activity without speed data
        allSegments.push({
          type: 'Feature',
          properties: { speedRatio: 1 },
          geometry: { type: 'LineString', coordinates: route.coordinates },
        });
      }
    }

    if (allSegments.length === 0) {
      this.speedLegend.set(false);
      return;
    }

    this.speedLegend.set(allSegments.length > 0);

    const sourceId = 'trail-minimap-routes';
    const lineLayerId = 'trail-minimap-line';
    this.speedRouteRenderer.render(map, { sourceId, layerId: lineLayerId, features: allSegments });

    map.fitBounds(
      [
        Math.min(...coords.map((c) => c[0])),
        Math.min(...coords.map((c) => c[1])),
        Math.max(...coords.map((c) => c[0])),
        Math.max(...coords.map((c) => c[1])),
      ],
      { padding: 10, maxZoom: 15, duration: 0 },
    );
  }
}
