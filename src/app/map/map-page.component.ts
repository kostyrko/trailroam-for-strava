import { formDialogs } from '../shared/dialog-dismissal';
import {
  AfterViewInit,
  Component,
  ViewChild,
  computed,
  effect,
  inject,
  signal,
  DestroyRef,
  Renderer2,
  untracked,
} from '@angular/core';
import { toSignal, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { MapLibreMapComponent } from './maplibre-map.component';
import { LoadingSpinnerComponent } from '../shared/loading-spinner.component';
import { DateRangePickerComponent } from '../shared/date-range-picker.component';
import { type MapRouteFeature } from './mock-routes';
import {
  FiltersService,
  CATEGORY_COLORS,
  matchesDateFilter,
  type DatePreset,
} from '../shared/filters.service';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { MatDialog } from '@angular/material/dialog';
import { CreateTrailDialog } from '../activities/create-trail-dialog.component';
import { EditActivityDialog } from '../shared/edit-activity-dialog.component';
import { SavePlaceDialog, type SavePlaceDialogData } from '../shared/save-place-dialog.component';
import type { SearchSelectedPayload } from './map-search-panel.component';
import type { GeocodeResult } from './geocoding.service';
import { RouteRendererService } from './route-renderer.service';
import { stageColor } from './stage-colors';
import { type ActivityCategory, type RouteGeometryRecord, type TrailRecord } from '../storage/storage.models';
import {
  formatSportType,
  formatCategory,
  mapSportTypeToCategory,
  matchesSportFilter,
} from '../shared/activity-category';
import {
  formatDurationHours,
  formatDistance,
  formatAggregateDistance,
  formatElevation,
  computeSpeed,
  formatSpeed,
  formatDuration,
  formatDate,
  formatDateShort,
  fmtDate,
} from '../shared/formatters';
import {
  computeCumulativeDistancesMeters,
  computeRouteDistanceMeters,
} from '../shared/formatters/route-distance';
import { generateId } from '../shared/uuid';
import { calculateBounds, simplifyTrackForEditing } from '../strava/route-coordinate-utils';
import { ToastService } from '../shared/toast.service';
import { DataRefreshService } from '../shared/data-refresh.service';
import { GpxExportService } from '../shared/gpx-export.service';
import { ConfirmService } from '../shared/confirm.service';
import { IconComponent } from '../shared/icon.component';
import { ActivityCardComponent } from './activity-card.component';
import { ActivityDetailPanelComponent } from '../activities/activity-detail-panel.component';
import { recordedRoutes } from './recorded-routes';
import { findVisits, type VisitSearch } from './visits';
import { MarkedTrailCardComponent } from './marked-trail-card.component';
import { MarkedTrailsLayerService } from './marked-trails-layer.service';
import { VisitsCardComponent } from './visits-card.component';
import { matchesMapSource, type MapSource } from './map-source-filter';
import { MapActivityPanelComponent } from './map-activity-panel.component';
import { MapNoticeBannersComponent } from './map-notice-banners.component';
import { MapFilterOverlayComponent } from './map-filter-overlay.component';
import { MapPlacesPanelComponent } from './map-places-panel.component';
import { MapAllPanelComponent } from './map-all-panel.component';
import { SavedPlacesService } from './saved-places.service';
import { GeocodingService } from './geocoding.service';
import { sportTypeEmojiFromString } from '../shared/activity-display';
import { TrailsService } from '../storage/trails.service';
import type { SidebarTrailItem } from './map-activity-panel.component';
import { TrailDetailPanelComponent } from './trail-detail-panel.component';
import { CreatorWaypointsComponent } from '../trail-creator/creator-waypoints.component';
import { TrailCreatorPanelComponent } from '../trail-creator/trail-creator-panel.component';
import { DraggableDirective } from '../shared/draggable.directive';
import { TrailCreatorService } from '../trail-creator/trail-creator.service';
import { TrailDrawController } from '../trail-creator/trail-draw.controller';
import { RoutingService } from '../trail-creator/routing/routing.service';
import { ExtensionBridgeService } from '../extension/extension-bridge.service';
import { RoutingPreferencesService } from '../trail-creator/routing/routing-preferences.service';
import type { RoutingProfileId } from '../trail-creator/routing/routing.models';
import { plannedRouteToActivityRecord } from '../trail-creator/planned-route.adapter';
import type { PlannedRouteRecord } from '../storage/storage.models';
import { logger } from '../shared/logger';

const ROUTES_WARN_THRESHOLD = 1_000;
const POINTS_WARN_THRESHOLD = 1_000_000;

/** Default top offset (px) for the floating Trail Creator panel inside the map container. */
const CREATOR_PANEL_DEFAULT_TOP = 24;
/** Default right offset (px) for the floating Trail Creator panel. Kept left of the 48px-wide
 *  vertical action toolbar (which sits 12px from the right edge) with a comfortable gap, so the
 *  panel never covers the map controls it used to hide. */
const CREATOR_PANEL_DEFAULT_RIGHT = 76;

@Component({
  selector: 'app-map-page',
  providers: [TrailCreatorService, TrailDrawController],
  imports: [
    MapLibreMapComponent,
    LoadingSpinnerComponent,
    ActivityCardComponent,
    ActivityDetailPanelComponent,
    MapActivityPanelComponent,
    MapNoticeBannersComponent,
    MapFilterOverlayComponent,
    MapPlacesPanelComponent,
    MapAllPanelComponent,
    TrailDetailPanelComponent,
    CreatorWaypointsComponent,
    TrailCreatorPanelComponent,
    DraggableDirective,
    IconComponent,
    MarkedTrailCardComponent,
    VisitsCardComponent,
  ],
  templateUrl: './map-page.component.html',
  styleUrl: './map-page.component.scss',
})
export class MapPage implements AfterViewInit {
  private readonly bridge = inject(ExtensionBridgeService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly repositories = inject(TRAILROAM_REPOSITORIES);
  protected readonly filtersService = inject(FiltersService);
  protected readonly routeRendererService = inject(RouteRendererService);
  private readonly toastService = inject(ToastService);
  private readonly gpxExportService = inject(GpxExportService);
  private readonly confirmService = inject(ConfirmService);
  private readonly dialog = inject(MatDialog);
  private readonly dataRefresh = inject(DataRefreshService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly renderer = inject(Renderer2);
  protected readonly savedPlacesService = inject(SavedPlacesService);
  private readonly geocodingService = inject(GeocodingService);
  protected readonly trailsService = inject(TrailsService);
  protected readonly trailCreatorService = inject(TrailCreatorService);
  private readonly routingPreferences = inject(RoutingPreferencesService);
  private readonly trailDrawController = inject(TrailDrawController);
  private readonly routingService = inject(RoutingService);
  protected readonly markedTrails = inject(MarkedTrailsLayerService);
  protected readonly routingRetryAttempt = this.routingService.retryAttempt;

  protected readonly CATEGORY_COLORS = CATEGORY_COLORS;
  /** Default placement for the floating Trail Creator panel (see constants above). */
  protected readonly CREATOR_PANEL_DEFAULT_TOP = CREATOR_PANEL_DEFAULT_TOP;
  protected readonly CREATOR_PANEL_DEFAULT_RIGHT = CREATOR_PANEL_DEFAULT_RIGHT;

  @ViewChild(MapLibreMapComponent)
  private readonly mapComponent!: MapLibreMapComponent;

  private readonly activityIdParam = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('activityId'))),
    { initialValue: null },
  );
  private readonly placeIdParam = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('placeId'))),
    { initialValue: null },
  );
  private readonly fromParam = toSignal(
    this.route.queryParamMap.pipe(
      map((params) => {
        const v = params.get('from');
        if (v === 'places' || v === 'all') return v;
        return null;
      }),
    ),
    { initialValue: null },
  );
  private readonly trailIdParam = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('trailId'))),
    { initialValue: null },
  );
  private readonly basemapErrorParam = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('basemapError') === 'true')),
    { initialValue: false },
  );
  private readonly mapBasemapError = signal(false);
  protected readonly allRoutes = signal<MapRouteFeature[]>([]);
  private readonly selectedMapRoute = signal<MapRouteFeature | null>(null);
  protected readonly detailPanelOpen = signal(false);
  protected readonly detailPanelExpanded = signal(false);
  /** True when an activity was opened from within a trail (drill-down overlay mode). */
  protected readonly trailDrillDownActive = signal(false);
  protected readonly filterMenuOpen = signal(false);
  protected readonly mapFullscreen = signal(false);
  private readonly perfWarningDismissed = signal(false);
  private readonly autoFilterHintDismissed = signal(false);
  protected readonly autoFilterHighlight = signal(false);
  private readonly dataLoaded = signal(false);
  private readonly mapReady = signal(false);
  private readonly retryDestroyed = signal(false);
  private renderRetryCount = 0;
  private readonly MAX_RENDER_RETRIES = 20;

  protected readonly routesLoading = signal(true);
  protected readonly filterLoading = signal(false);
  protected readonly routesRendered = signal(false);
  protected readonly mapEmptyDismissed = signal(false);
  protected dismissMapEmpty(): void {
    this.mapEmptyDismissed.set(true);
  }

  protected readonly sportTypeFilter = this.filtersService.sportTypeFilter;
  protected readonly hoveredActivityId = signal<string | null>(null);
  /** Persisted placeId target from URL params — survives param cleanup so the effect works across map-ready state changes. */
  protected readonly pendingPlaceId = signal<string | null>(null);
  private readonly pendingPlaceSource = signal<'places' | 'all' | null>(null);
  /** When true, the routes-loading spinner is suppressed (used when navigating to focus a place, not routes). */
  protected readonly placeNavigationActive = signal(false);

  /** Activities | Places | All segmented-control state for the left panel. */
  protected readonly leftPanelView = signal<'activities' | 'places' | 'all'>('activities');

  /**
   * Whether the Trail Creator is active. When true, the creator toolbar + panel are mounted over
   * the map, route click-selection is suppressed, and the draw controller is bound to the map.
   */
  protected readonly creatorMode = signal(false);
  /** Sport currently selected in the creator panel; used to scope profile preferences. */
  private readonly creatorSportType = signal('Ride');

  /** Cleanup for the window Esc listener installed while the creator is open; null when inactive. */
  private creatorKeyCleanup: (() => void) | null = null;

  /** Cached planned routes from the last load — used for lookups such as GPX export. */
  private readonly plannedRoutesCache = signal<PlannedRouteRecord[]>([]);
  @ViewChild('creatorPanel') private creatorPanel?: TrailCreatorPanelComponent;
  protected readonly highlightedPoint = signal<number | null>(null);
  protected creatorMap() {
    return this.mapComponent?.getMapInstance();
  }

  protected onCreatorFocusPoint(point: [number, number]): void {
    this.creatorMap()?.easeTo({center: point, duration: 350});
  }

  protected onCreatorEditPoints(): void {
    this.trailDrawController.editDraft();
  }

  protected onCreatorRedo(): void {
    this.trailDrawController.redo();
  }

  private panelBeforeCreator: boolean | null = null;
  private startingCreator = false;

  protected onCreatorMovePoint(event: {index: number; point: [number, number]}): void {
    this.trailDrawController.moveWaypoint(event.index, event.point);
  }
  private confirmingDiscard = false;

  /** True when the currently selected route is a planned route (drawn in the Trail Creator). */
  protected readonly selectedRouteIsPlanned = computed(
    () => this.selectedRoute()?.activityId.startsWith('planned:') ?? false,
  );
  /** Id of the place currently focused on the map (for panel row highlight). */
  protected readonly selectedPlaceId = signal<string | null>(null);
  /** Id of the currently selected trail. */
  protected readonly selectedTrailId = signal<string | null>(null);
  /** Profile data for the presentational trail panel. */
  protected readonly selectedTrailGeometry = signal<RouteGeometryRecord | null>(null);
  /** The set of activity IDs that belong to trails (used to filter them from standalone lists). */
  protected readonly trailedActivityIds = computed<Set<string>>(() => {
    return this.trailsService.allTrailedActivityIds();
  });
  /** Standalone routes (activities NOT in a trail) for the sidebar. */
  protected readonly standaloneRoutes = computed<MapRouteFeature[]>(() => {
    const trailed = this.trailedActivityIds();
    return this.filteredRoutes().filter((r) => !trailed.has(r.activityId));
  });
  /** Trail items computed for the sidebar, enriched with member route data. */
  protected readonly sidebarTrailItems = computed<SidebarTrailItem[]>(() => {
    const allRoutes = this.allRoutes();
    const trails = this.trailsService.trails();
    const sportFilter = this.sportTypeFilter();
    const fromDate = this.filtersService.dateFrom();
    const toDate = this.filtersService.dateTo();
    const result: SidebarTrailItem[] = [];
    for (const trail of trails) {
      const memberActivities = allRoutes.filter((r) => trail.activityIds.includes(r.activityId));
      if (memberActivities.length < 2) continue;
      // When a sport/date filter is active, only keep trails that have at least
      // one member activity matching it. The trail's full contents (count,
      // distance, dates, members) are preserved downstream — this only gates
      // whether the trail appears at all, matching the standalone-activity
      // filter behaviour in filteredRoutes.
      if (
        sportFilter &&
        !memberActivities.some((r) => matchesSportFilter(r.activity.sportType, sportFilter))
      ) {
        continue;
      }
      if (
        (fromDate || toDate) &&
        !memberActivities.some((r) => matchesDateFilter(r.activity.startDate, fromDate, toDate))
      ) {
        continue;
      }
      const totalDistanceMeters = memberActivities.reduce(
        (s, r) => s + (r.activity.distanceMeters ?? 0),
        0,
      );
      const totalMovingSeconds = memberActivities.reduce(
        (s, r) => s + (r.activity.movingTimeSeconds ?? 0),
        0,
      );
      const dates = memberActivities
        .map((r) => r.activity.startDate)
        .filter(Boolean)
        .sort();
      result.push({
        trail,
        memberActivities,
        totalDistanceMeters,
        totalMovingSeconds,
        firstDate: dates[0] ?? '',
        lastDate: dates[dates.length - 1] ?? '',
      });
    }
    return result;
  });
  /** The search result the user just selected (drives the save flow + "Saved" badge). */
  protected readonly selectedSearchResult = signal<GeocodeResult | null>(null);
  protected readonly panelVisibleOnMap = signal(false);
  protected readonly panelViewportBounds = signal<[[number, number], [number, number]] | null>(
    null,
  );
  protected readonly panelExpanded = signal(true);
  protected readonly panelNoTransition = signal(true);
  protected readonly panelReady = signal(false);
  private panelLoaded = false;
  private emphasisTimeout: ReturnType<typeof setTimeout> | null = null;

  protected readonly datePreset = this.filtersService.datePreset;
  protected readonly datePresetLabel = this.filtersService.datePresetLabel;
  protected readonly datePresetOpen = signal(false);

  protected applyDatePreset(preset: DatePreset): void {
    this.filtersService.setDatePreset(preset);
    this.datePresetOpen.set(false);
    if (preset === 'all') {
      this.filtersService.setDateFrom('');
      this.filtersService.setDateTo('');
      return;
    }
    if (preset === 'custom') {
      const routes = this.allRoutes();
      if (routes.length > 0) {
        const dates = routes
          .map((r) => new Date(r.activity.startDate).getTime())
          .filter((t) => !isNaN(t));
        if (dates.length > 0) {
          const minDate = new Date(Math.min(...dates));
          const maxDate = new Date(Math.max(...dates));
          this.filtersService.setDateFrom(minDate.toISOString().slice(0, 10));
          this.filtersService.setDateTo(maxDate.toISOString().slice(0, 10));
        }
      }
      return;
    }
    const now = new Date();
    let from: Date;
    if (preset === '7d') {
      from = new Date(now);
      from.setDate(from.getDate() - 7);
    } else if (preset === '30d') {
      from = new Date(now);
      from.setDate(from.getDate() - 30);
    } else {
      from = new Date(now.getFullYear(), 0, 1);
    }
    const fromStr = from.toISOString().slice(0, 10);
    const toStr = now.toISOString().slice(0, 10);
    this.filtersService.setDateFrom(fromStr);
    this.filtersService.setDateTo(toStr);
  }

  /**
   * Limits a large library to the 12 months up to its newest activity. "This year" would be empty
   * until the first activity of a new year. Planned routes are left out, as they carry the date
   * they were created.
   */
  private showLastTwelveMonths(): void {
    const newest = this.allRoutes().reduce(
      (latest, { activity }) =>
        activity.activityStatus !== 'planned' && activity.startDate > latest
          ? activity.startDate
          : latest,
      '',
    );
    const from = new Date(newest);
    if (Number.isNaN(from.getTime())) return;
    from.setFullYear(from.getFullYear() - 1);
    this.filtersService.setDatePreset('custom');
    this.filtersService.setDateFrom(from.toISOString().slice(0, 10));
    this.filtersService.setDateTo('');
  }

  protected onRangeApplied(range: { dateFrom: string; dateTo: string }): void {
    if (range.dateFrom && range.dateTo) {
      const preset = this.matchPreset(range.dateFrom, range.dateTo);
      this.filtersService.setDatePreset(preset);
      this.filtersService.setDateFrom(range.dateFrom);
      this.filtersService.setDateTo(range.dateTo);
    } else {
      this.filtersService.setDatePreset('all');
      this.filtersService.setDateFrom('');
      this.filtersService.setDateTo('');
    }
    this.datePresetOpen.set(false);
  }

  private matchPreset(dateFrom: string, dateTo: string): DatePreset {
    if (!dateFrom && !dateTo) return 'all';
    const now = new Date();
    const today = fmtDate(now);
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const sevenAgo = new Date(now);
    sevenAgo.setDate(sevenAgo.getDate() - 7);
    const thirtyAgo = new Date(now);
    thirtyAgo.setDate(thirtyAgo.getDate() - 30);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const yearStart = new Date(now.getFullYear(), 0, 1);

    if (dateFrom === today && dateTo === today) return 'today';
    if (dateFrom === fmtDate(yesterday) && dateTo === today) return 'yesterday';
    if (dateFrom === fmtDate(sevenAgo) && dateTo === today) return '7d';
    if (dateFrom === fmtDate(thirtyAgo) && dateTo === today) return '30d';
    if (dateFrom === fmtDate(monthStart) && dateTo === today) return 'month';
    if (dateFrom === fmtDate(yearStart) && dateTo === today) return 'year';
    return 'custom';
  }

  protected onNameSearchChange(value: string): void {
    this.filtersService.setNameSearch(value);
  }

  protected readonly sportTypeGroups = computed<
    { category: ActivityCategory; sportTypes: string[] }[]
  >(() => {
    const routes = this.allRoutes();
    const seen = new Set<string>();
    const groups = new Map<ActivityCategory, Set<string>>();
    for (const r of routes) {
      if (seen.has(r.activity.sportType)) {
        continue;
      }
      seen.add(r.activity.sportType);
      const cat = mapSportTypeToCategory(r.activity.sportType);
      if (!groups.has(cat)) {
        groups.set(cat, new Set());
      }
      groups.get(cat)!.add(r.activity.sportType);
    }
    const order: ActivityCategory[] = [
      'ride',
      'run',
      'walk',
      'water',
      'paddling',
      'winter',
      'other',
    ];
    return order
      .filter((cat) => groups.has(cat))
      .map((cat) => ({ category: cat, sportTypes: [...groups.get(cat)!].sort() }));
  });

  protected readonly filteredRoutes = computed(() => {
    const routes = this.allRoutes();
    const sportFilter = this.sportTypeFilter();
    const fromDate = this.filtersService.dateFrom();
    const toDate = this.filtersService.dateTo();
    const search = this.filtersService.nameSearch().toLowerCase().trim();
    const srcFilter = this.mapSourceFilter();
    const trailed = this.trailedActivityIds();
    return routes.filter((r) => {
      if (!matchesMapSource(r, srcFilter, trailed.has(r.activityId))) return false;
      if (sportFilter && !matchesSportFilter(r.activity.sportType, sportFilter)) {
        return false;
      }
      if ((fromDate || toDate) && !matchesDateFilter(r.activity.startDate, fromDate, toDate)) {
        return false;
      }
      if (search && !r.activity.name.toLowerCase().includes(search)) {
        return false;
      }
      return true;
    });
  });

  /** Where the user has really been. The map's filters don't apply. */
  protected readonly recordedRoutes = computed(() => recordedRoutes(this.allRoutes()));
  /** The spot the user asked about with "When was I here?". */
  protected readonly visitSearch = signal<VisitSearch | null>(null);
  protected readonly visits = computed(() => {
    const search = this.visitSearch();
    return search ? findVisits(this.recordedRoutes(), search) : null;
  });

  /** Visits and trail details are shown in the same place, so the later one stays. */
  private readonly trailReplacesVisits = effect(() => {
    if (this.markedTrails.selected()) untracked(() => this.closeVisits());
  });

  protected showVisits(search: VisitSearch): void {
    this.markedTrails.close();
    this.clearSelectedRoute();
    this.closeDetailPanel();
    this.clearSelectedTrail();
    this.visitSearch.set(search);
    this.scheduleEmphasisUpdate();
  }

  protected closeVisits(): void {
    if (!this.visitSearch()) return;
    this.visitSearch.set(null);
    this.mapComponent?.clearTempMarker();
    this.scheduleEmphasisUpdate();
  }

  /** Routes supplied to the map renderer; sidebar filters remain intact while planning in isolation. */
  private readonly renderedRoutes = computed(() => {
    if (this.trailCreatorService.hideOtherRoutes()) return [];
    const visits = this.visits();
    if (visits) return visits;
    const editingId = this.trailCreatorService.editedActivityId();
    const routes = this.filteredRoutes();
    return editingId ? routes.filter((route) => route.activityId !== editingId) : routes;
  });

  protected readonly visibleRouteCount = computed(() => this.filteredRoutes().length);

  private readonly routeStats = computed(() => {
    const routes = this.filteredRoutes();
    let totalDistanceMeters = 0;
    let totalMovingSeconds = 0;
    let totalPoints = 0;
    let speedSum = 0;
    let speedCount = 0;
    for (const r of routes) {
      totalDistanceMeters += r.activity.distanceMeters ?? 0;
      totalMovingSeconds += r.activity.movingTimeSeconds ?? 0;
      totalPoints += r.coordinates.length;
      const speed = computeSpeed(
        r.activity.averageSpeedMetersPerSecond,
        r.activity.distanceMeters,
        r.activity.movingTimeSeconds,
      );
      if (speed !== undefined) {
        speedSum += speed;
        speedCount++;
      }
    }
    return { totalDistanceMeters, totalMovingSeconds, totalPoints, speedSum, speedCount };
  });

  protected readonly statDistance = computed(() => {
    const { totalDistanceMeters } = this.routeStats();
    if (totalDistanceMeters === 0) {
      return '0 km';
    }
    return formatAggregateDistance(totalDistanceMeters);
  });

  protected readonly statMovingTime = computed(() => {
    const { totalMovingSeconds } = this.routeStats();
    return totalMovingSeconds === 0 ? '0h 0m' : formatDurationHours(totalMovingSeconds);
  });

  protected readonly statAvgSpeed = computed(() => {
    const { speedSum, speedCount } = this.routeStats();
    if (speedCount === 0) {
      return '—';
    }
    return formatSpeed(speedSum / speedCount);
  });

  protected readonly visiblePointCount = computed(() => this.routeStats().totalPoints);

  protected readonly autoFilterTriggered = signal(false);

  protected readonly autoFilterHintBanner = computed<string | null>(() => {
    if (this.autoFilterHintDismissed()) {
      return null;
    }
    if (!this.autoFilterTriggered()) {
      return null;
    }
    return 'Showing your latest 12 months for better performance. You can change the date range in the filter below.';
  });

  protected readonly performanceWarning = computed<string | null>(() => {
    if (this.perfWarningDismissed()) {
      return null;
    }
    const routes = this.visibleRouteCount();
    const points = this.visiblePointCount();
    if (routes >= ROUTES_WARN_THRESHOLD) {
      return `Showing ${routes.toLocaleString()} routes with ${points.toLocaleString()} GPS points. The map may be slow. Try filtering by activity type or date range.`;
    }
    if (points >= POINTS_WARN_THRESHOLD) {
      return `Showing ${points.toLocaleString()} GPS points across ${routes.toLocaleString()} routes. The map may be slow. Try filtering by activity type or date range.`;
    }
    return null;
  });

  protected readonly selectedActivityId = computed(
    () => this.activityIdParam() ?? this.selectedMapRoute()?.activityId ?? null,
  );
  protected readonly hasBasemapError = computed(
    () => this.basemapErrorParam() || this.mapBasemapError(),
  );

  /** Saved places as exposed to templates/markers (newest-first, from the service signal). */
  protected readonly savedPlaces = computed(() => this.savedPlacesService.places());
  protected readonly selectedRouteGeometry = signal<
    import('../storage/storage.models').RouteGeometryRecord | null
  >(null);

  protected readonly detailPanelRoute = computed<
    | (import('../storage/storage.models').ActivityRouteRecord & {
        coordinates: [number, number][];
        elevations?: number[];
        cumulativeDistances?: number[];
      })
    | null
  >(() => {
    const geom = this.selectedRouteGeometry();
    const route = this.selectedRoute()?.route;
    const selected = this.selectedRoute();
    if (!route || !selected) {
      return null;
    }
    const base = {
      activityId: route.activityId,
      providerActivityId: route.providerActivityId,
      simplifiedCoordinates: route.simplifiedCoordinates,
      simplifiedPointCount: route.simplifiedPointCount,
      pointCount: route.pointCount,
      bounds: route.bounds,
      syncedAt: route.syncedAt,
      updatedAt: route.updatedAt,
    };
    if (geom) {
      return {
        ...base,
        coordinates: geom.coordinates,
        elevations: geom.elevations,
        cumulativeDistances: geom.cumulativeDistances,
      };
    }
    // Planned routes have no `route_geometry` record; feed their own coordinates so the detail
    // panel's mini-map still renders the route (no elevation is available for them).
    if (selected.activityId.startsWith('planned:')) {
      return { ...base, coordinates: selected.coordinates ?? [] };
    }
    return null;
  });

  protected readonly selectedRoute = computed<MapRouteFeature | null>(() => {
    const activityId = this.selectedActivityId();
    if (activityId) {
      return this.allRoutes().find((r) => r.activityId === activityId) ?? null;
    }
    return this.selectedMapRoute();
  });

  protected readonly mapSourceFilter = signal<Set<MapSource>>(new Set());

  protected onSourceFilterChange(filter: Set<MapSource>): void {
    this.mapSourceFilter.set(filter);
    this.scheduleEmphasisUpdate();
    this.tryRenderRoutes('source-filter');
  }

  protected onSportTypeChange(value: string): void {
    this.filtersService.setSportTypeFilter(value);
    this.filterMenuOpen.set(false);
  }

  protected onCategoryFilterChange(category: ActivityCategory): void {
    this.filtersService.setSportTypeFilter('__cat__' + category);
    this.filterMenuOpen.set(false);
  }

  protected toggleFilterMenu(): void {
    this.filterMenuOpen.update((v) => !v);
  }

  protected closeFilterMenu(): void {
    this.filterMenuOpen.set(false);
  }

  protected readonly noRouteActivity = computed(() => {
    const activityId = this.selectedActivityId();
    if (!activityId) {
      return false;
    }
    if (!this.dataLoaded()) return false;
    return (
      this.allRoutes().length > 0 && !this.allRoutes().some((r) => r.activityId === activityId)
    );
  });

  protected readonly noRouteActivityName = computed(() => {
    return this.selectedActivityId() ?? 'Unknown';
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.retryDestroyed.set(true);
      if (this.creatorMode() || this.startingCreator) this.exitCreatorMode();
    });
    this.loadRoutes().then(() => this.restorePanelState());
    void this.savedPlacesService.load();
    void this.trailsService.load();
    globalThis.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (!target?.closest('.toolbar-select') && !target?.closest('app-date-range-picker')) {
        this.filterMenuOpen.set(false);
        this.datePresetOpen.set(false);
      }
    });
    this.dataRefresh.refresh$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(async () => {
      this.routesLoading.set(true);
      await this.loadRoutes();
      this.tryRenderRoutes('refresh');
      this.scheduleEmphasisUpdate();
    });
    effect(() => {
      this.dataLoaded();
      this.mapReady();
      this.leftPanelView();
      const filtered = this.filteredRoutes();
      this.renderedRoutes();
      if (this.dataLoaded() && this.mapReady()) {
        this.tryRenderRoutes('effect');
      }
      if (this.allRoutes().length > 0 && filtered.length === 0) {
        this.closeFilterMenu();
        this.datePresetOpen.set(false);
      }
    });
    effect(() => {
      this.filtersService.nameSearch();
      this.filtersService.sportTypeFilter();
      this.filtersService.dateFrom();
      this.filtersService.dateTo();
      this.dataLoaded();
      this.scheduleEmphasisUpdate();
    });
    effect(() => {
      const route = this.selectedRoute();
      if (route && !this.selectedRouteGeometry()) {
        this.fetchFullGeometryForRoute(route);
      }
    });
    // Capture placeId/from from URL into pending signals. Once consumed by the fly-to effect
    // below, pendingPlaceId is set to null so the URL params are never re-processed on subsequent
    // signal changes. We intentionally do NOT navigate to clear the URL params here — doing so
    // from within a constructor effect can race with the component's async initialization and
    // cause the component to be destroyed/re-created before the fly-to completes.
    effect(() => {
      const placeId = this.placeIdParam();
      const from = this.fromParam();
      if (placeId) {
        this.placeNavigationActive.set(true);
        this.pendingPlaceId.set(placeId);
        this.pendingPlaceSource.set(from);
      }
    });
    // Drive the fly-to logic from pending signals so it works regardless of URL state
    effect(() => {
      const placeId = this.pendingPlaceId();
      const from = this.pendingPlaceSource();
      const places = this.savedPlacesService.places();
      const ready = this.mapReady();
      if (!placeId) return;
      const found = places.find((p) => p.id === placeId);
      if (found && ready) {
        this.selectedPlaceId.set(found.id);
        this.leftPanelView.set(from === 'all' ? 'all' : 'places');
        // focusSavedPlace handles map-not-ready internally with a retry loop.
        this.mapComponent?.focusSavedPlace(found);
        // Clear pending so we don't re-fly on every signal change
        this.pendingPlaceId.set(null);
        this.pendingPlaceSource.set(null);
      }
    });
    // Auto-select trail from URL param (navigated from Logbook trail row)
    effect(() => {
      const trailId = this.trailIdParam();
      const trails = this.trailsService.trails();
      const ready = this.mapReady();
      const loaded = this.dataLoaded();
      if (!trailId || !ready || !loaded) return;
      const exists = trails.some((t) => t.id === trailId);
      if (exists) {
        this.selectTrail(trailId);
        // Navigate clean URL after processing
        this.router.navigate(['/map'], { queryParams: {}, replaceUrl: true });
      }
    });
  }

  ngAfterViewInit(): void {
    this.mapReady.set(true);
    this.tryRenderRoutes('ngAfterViewInit');
    this.scheduleRenderRetry();
  }

  protected selectTrail(trailId: string): void {
    this.closeVisits();
    this.selectedTrailId.set(trailId);
    this.selectedMapRoute.set(null);
    this.selectedRouteGeometry.set(null);
    this.detailPanelOpen.set(true);
    void this.loadSelectedTrailGeometry(trailId);
    // Fit map to ALL routes in the trail (collective bounds)
    const trail = this.trailsService.trails().find((t) => t.id === trailId);
    if (trail) {
      const trailRoutes = this.allRoutes().filter((r) => trail.activityIds.includes(r.activityId));
      if (trailRoutes.length > 0) {
        // Compute collective bounds from all member routes
        const allCoords = trailRoutes.flatMap((r) => r.coordinates);
        const trailActivityIds = new Set(trailRoutes.map((r) => r.activityId));
        // Assign each stage a distinct color (T-139) so consecutive stages are
        // distinguishable even when they share an activity category.
        const stageColors = this.computeStageColors(trail.activityIds);
        // Set emphasis/hide non-trail routes via the renderer's emphasis mechanism.
        // This stores the state; syncRouteSource applies it when the map source exists.
        this.routeRendererService.setEmphasis(trailActivityIds, null, stageColors);
        // Fit the map to trail bounds. The map may not be fully initialized yet
        // (MapLibreMapComponent.ngAfterViewInit is async), so retry until the
        // route renderer has a map reference and the style is loaded.
        if (allCoords.length > 0) {
          this.fitToTrailBoundsWithRetry(allCoords);
        }
      }
    }
  }

  /**
   * Builds a stable per-stage color map for a trail's activities, indexed by
   * each activity's position in the trail's chronological `activityIds`. Only
   * activities that have a rendered route are included, since the renderer only
   * colors features it actually draws.
   */
  private computeStageColors(activityIds: string[]): Map<string, string> {
    const renderedIds = new Set(this.allRoutes().map((r) => r.activityId));
    const colors = new Map<string, string>();
    let stageIndex = 0;
    for (const id of activityIds) {
      if (!renderedIds.has(id)) {
        continue;
      }
      colors.set(id, stageColor(stageIndex));
      stageIndex++;
    }
    return colors;
  }

  /**
   * Fits the map to the given coordinates, retrying until the route renderer's
   * map reference is available and the style is loaded. This handles the race
   * where selectTrail runs before MapLibreMapComponent's async ngAfterViewInit
   * has finished creating the map instance.
   *
   * Stops as soon as `fitToRoute` reports a fit was scheduled; otherwise each
   * retry would re-trigger `map.fitBounds` and keep restarting the animation.
   */
  private fitToTrailBoundsWithRetry(coords: [number, number][], attempt = 0): void {
    if (attempt >= 100) return; // ~3 seconds max
    const scheduled = this.routeRendererService.fitToRoute(coords);
    if (scheduled) {
      return;
    }
    setTimeout(() => this.fitToTrailBoundsWithRetry(coords, attempt + 1), 30);
  }

  /** State preserved when user drills from trail panel into an activity. */
  private readonly trailViewState = signal<{
    scrollTop: number;
    selectedActivityId: string | null;
  } | null>(null);

  /** When an activity was opened from a trail, show "Back to <trail name>". */
  protected readonly trailBackLabel = computed<string | null>(() => {
    const state = this.trailViewState();
    if (!state) return null;
    const trail = this.trailsService
      .trails()
      .find((t) => t.activityIds.includes(state.selectedActivityId ?? ''));
    return trail?.name ?? null;
  });

  /** Called when user clicks an itinerary item in the trail panel. */
  protected onTrailSelectActivity(route: MapRouteFeature): void {
    // Preserve scroll position of the trail panel
    const el = document.querySelector('.tdp-body');
    this.trailViewState.set({
      scrollTop: el?.scrollTop ?? 0,
      selectedActivityId: route.activityId,
    });
    // Show ONLY this activity's route on the map, hiding all other trail routes
    this.routeRendererService.setEmphasis(new Set([route.activityId]), route.activityId);
    // Set drill-down BEFORE onPanelSelectRoute so it knows this is a trail drill-down
    this.trailDrillDownActive.set(true);
    // Select the route on the main map
    this.onPanelSelectRoute(route);
  }

  /** Called when the user closes the activity overlay opened from a trail. */
  protected onCloseDrillDown(): void {
    this.trailDrillDownActive.set(false);
    this.clearSelectedRoute();
    // Restore trail emphasis (show all trail routes again) and re-fit the map
    const trailId = this.selectedTrailId();
    if (trailId) {
      const trail = this.trailsService.trails().find((t) => t.id === trailId);
      if (trail) {
        const trailActivityIds = new Set(trail.activityIds);
        const stageColors = this.computeStageColors(trail.activityIds);
        this.routeRendererService.setEmphasis(trailActivityIds, null, stageColors);
        const trailRoutes = this.allRoutes().filter((r) =>
          trail.activityIds.includes(r.activityId),
        );
        const allCoords = trailRoutes.flatMap((r) => r.coordinates);
        if (allCoords.length > 0) {
          this.fitToTrailBoundsWithRetry(allCoords);
        }
      }
    }
  }

  /** Called when user clicks "Back to Trail" in the activity detail panel. */
  protected onBackToTrail(): void {
    const state = this.trailViewState();
    if (!state) return;
    // Re-select the trail
    const trailId = this.trailsService
      .trails()
      .find((t) => t.activityIds.includes(state.selectedActivityId ?? ''))?.id;
    if (trailId) {
      this.selectTrail(trailId);
      // Restore scroll position after the panel re-renders
      setTimeout(() => {
        const el = document.querySelector('.tdp-body');
        if (el) el.scrollTop = state.scrollTop;
      }, 0);
    }
    this.trailViewState.set(null);
    this.trailDrillDownActive.set(false);
    this.clearSelectedRoute();
  }

  protected clearSelectedTrail(): void {
    this.selectedTrailId.set(null);
    this.selectedTrailGeometry.set(null);
    this.routeRendererService.clearEmphasis();
    this.trailViewState.set(null);
  }

  protected getSidebarTrail(trailId: string): SidebarTrailItem | undefined {
    return this.sidebarTrailItems().find((t) => t.trail.id === trailId);
  }

  private async loadSelectedTrailGeometry(trailId: string): Promise<void> {
    const trail = this.trailsService.trails().find((item) => item.id === trailId);
    if (!trail) {
      this.selectedTrailGeometry.set(null);
      return;
    }
    const geometries = await Promise.all(
      trail.activityIds.map((activityId) => this.repositories.routeGeometry.get(activityId)),
    );
    if (this.selectedTrailId() !== trailId) return;

    const elevations: number[] = [];
    const cumulativeDistances: number[] = [];
    const coordinates: [number, number][] = [];
    let offset = 0;
    for (const geometry of geometries) {
      if (!geometry?.elevations?.length || !geometry.cumulativeDistances) continue;
      for (let index = 0; index < geometry.elevations.length; index++) {
        elevations.push(geometry.elevations[index]);
        cumulativeDistances.push((geometry.cumulativeDistances[index] ?? 0) + offset);
      }
      offset += geometry.cumulativeDistances[geometry.cumulativeDistances.length - 1] ?? 0;
      coordinates.push(...(geometry.coordinates ?? []));
    }
    this.selectedTrailGeometry.set(elevations.length ? {
      activityId: trailId, providerActivityId: '', coordinates, elevations, cumulativeDistances,
      syncedAt: '', updatedAt: '',
    } : null);
  }

  protected async onEditTrail(trail: TrailRecord): Promise<void> {
    const allActivities = this.allRoutes().map((route) => route.activity);
    const members = trail.activityIds
      .map((id) => allActivities.find((activity) => activity.id === id))
      .filter((activity): activity is NonNullable<typeof activity> => !!activity);
    const result = await this.dialog.open(CreateTrailDialog, {
      ...formDialogs.trail,
      data: { activities: members, allActivities, suggestedName: trail.name, trail },
    }).afterClosed().toPromise();
    if (!result) return;
    try {
      if (result.name !== trail.name) await this.trailsService.rename(trail.id, result.name);
      const nextIds = new Set(result.activityIds);
      for (const id of trail.activityIds.filter((id) => !nextIds.has(id))) await this.trailsService.removeFromTrail(trail.id, id);
      const previousIds = new Set(trail.activityIds);
      for (const id of result.activityIds.filter((id: string) => !previousIds.has(id))) await this.trailsService.addToTrail(trail.id, id);
      this.dataRefresh.emitRefresh();
      this.toastService.show(`Trail "${result.name}" updated.`);
    } catch { this.toastService.show('Failed to update Trail.'); }
  }

  protected async onDeleteTrail(trail: TrailRecord): Promise<void> {
    const confirmed = await this.confirmService.confirm({
      title: 'Delete Trail?', message: 'This removes the grouping only. Activities will remain in your library.',
      confirmLabel: 'Delete Trail', danger: true,
    });
    if (!confirmed) return;
    try {
      await this.trailsService.remove(trail.id);
      this.dataRefresh.emitRefresh();
      this.toastService.show(`Trail "${trail.name}" deleted.`);
      this.closeDetailPanel();
      this.clearSelectedTrail();
    } catch { this.toastService.show('Failed to delete trail.'); }
  }

  protected async onExportTrailGpx(trail: TrailRecord): Promise<void> {
    const activities = this.allRoutes().map((route) => route.activity);
    const segments = trail.activityIds.flatMap((id) => {
      const activity = activities.find((item) => item.id === id);
      return activity ? [{ name: activity.name, startDate: activity.startDate, activityId: activity.id }] : [];
    });
    const result = await this.gpxExportService.exportTrail(trail.name, segments);
    if (!result.success) this.toastService.show(result.reason);
  }

  protected openTrailInLogbook(trail: TrailRecord): void {
    this.router.navigate(['/logbook'], { queryParams: { trailId: trail.id } });
  }

  private async loadRoutes(): Promise<void> {
    try {
      const [activities, activityRoutes, plannedRoutes] = await Promise.all([
        this.repositories.activities.list(),
        this.repositories.activityRoutes.list(),
        this.repositories.plannedRoutes.list(),
      ]);

      const activityRecordsById = new Map(activities.map((a) => [a.id, a]));

      const routes: MapRouteFeature[] = [];

      for (const routeRecord of activityRoutes) {
        const activity = activityRecordsById.get(routeRecord.activityId);
        if (!activity || activity.routeSyncStatus !== 'route_synced') {
          continue;
        }
        const coords =
          (routeRecord as any).simplifiedCoordinates ?? (routeRecord as any).coordinates ?? [];
        routes.push({
          activityId: routeRecord.activityId,
          activity,
          route: routeRecord,
          coordinates: coords,
          name: activity.name,
          fullGeometryId: routeRecord.activityId,
        });
      }

      this.plannedRoutesCache.set(plannedRoutes);

      // Planned routes: synthesise MapRouteFeature-shaped records so they reuse the existing
      // render path. The pseudo-ActivityRecord / ActivityRouteRecord carry only the fields the
      // renderer and detail card read (id, name, category, coordinates, bounds, pointCount).
      // `activityId` is prefixed `planned:` so click handlers can branch on it (T-214).
      for (const planned of plannedRoutes) {
        const pseudoActivity = plannedRouteToActivityRecord(planned);
        const pseudoRoute = {
          activityId: planned.id,
          providerActivityId: planned.id,
          simplifiedCoordinates: planned.coordinates,
          simplifiedPointCount: planned.pointCount,
          pointCount: planned.pointCount,
          bounds: planned.bounds,
          syncedAt: planned.createdAt,
          updatedAt: planned.updatedAt,
        };
        routes.push({
          activityId: planned.id,
          activity: pseudoActivity,
          route: pseudoRoute,
          coordinates: planned.coordinates,
          name: planned.name,
          fullGeometryId: undefined,
        });
      }

      this.allRoutes.set(routes);
      this.dataLoaded.set(true);

      const totalPoints = routes.reduce((sum, r) => sum + (r.route.pointCount ?? 0), 0);
      if (
        totalPoints > POINTS_WARN_THRESHOLD / 2 &&
        this.filtersService.datePreset() === 'all' &&
        !this.filtersService.userInteracted
      ) {
        this.showLastTwelveMonths();
        this.autoFilterHighlight.set(true);
        setTimeout(() => this.autoFilterHighlight.set(false), 6_500);
        const settings = await this.repositories.settings.getOrCreateDefault();
        const count = settings.autoFilterHintCount ?? 0;
        if (count < 4) {
          this.autoFilterTriggered.set(true);
        }
      }
    } catch {
    } finally {
      this.tryRenderRoutes('finally');
      this.scheduleRenderRetry();
      this.routesLoading.set(false);
    }
  }

  private tryRenderRoutes(source?: string): void {
    const src = source ?? 'unknown';
    logger.trace(
      `tryRenderRoutes from ${src}: dataLoaded=${this.dataLoaded()}, mapReady=${this.mapReady()}, mapComp=${!!this.mapComponent}, filteredRoutes=${this.filteredRoutes().length}`,
    );
    if (!this.dataLoaded() || !this.mapReady()) {
      logger.trace(`tryRenderRoutes from ${src}: SKIP (not ready)`);
      return;
    }
    const mapComp = this.mapComponent;
    if (!mapComp) {
      logger.trace(`tryRenderRoutes from ${src}: SKIP (no mapComp)`);
      return;
    }
    // When the Places tab is active, clear route data from the map so only saved-place markers
    // are visible. Routes re-render automatically when switching to Activities or All.
    if (this.leftPanelView() === 'places' && !this.visitSearch()) {
      this.routeRendererService.clearRoutes();
      return;
    }
    const routes = this.renderedRoutes();
    const selectId = this.selectedActivityId();
    mapComp.renderRouteFeatures(routes, selectId ?? undefined);
  }

  protected onRoutesRendered(): void {
    setTimeout(() => this.routesRendered.set(true), 500);
  }

  protected onMapIdle(): void {
    this.filterLoading.set(false);
  }

  private scheduleRenderRetry(): void {
    if (this.dataLoaded() && this.mapReady()) {
      return;
    }
    if (this.renderRetryCount >= this.MAX_RENDER_RETRIES) {
      return;
    }
    this.renderRetryCount++;
    setTimeout(() => {
      if (this.retryDestroyed()) {
        return;
      }
      if (this.dataLoaded() && this.mapReady()) {
        logger.trace('scheduleRenderRetry: condition met, calling tryRenderRoutes');
        this.tryRenderRoutes('retry');
      } else {
        logger.trace(
          `scheduleRenderRetry: retry ${this.renderRetryCount}/${this.MAX_RENDER_RETRIES}, still waiting. dataLoaded=${this.dataLoaded()}, mapReady=${this.mapReady()}`,
        );
        this.scheduleRenderRetry();
      }
    }, 100);
  }

  protected formatSportType = formatSportType;
  protected formatCategory = formatCategory;
  protected mapSportTypeToCategory = mapSportTypeToCategory;
  protected readonly formatDurationHours = formatDurationHours;
  protected readonly formatDate = formatDate;
  protected readonly formatDateShort = formatDateShort;
  protected readonly formatDistance = formatDistance;
  protected readonly sportTypeEmojiFromString = sportTypeEmojiFromString;

  protected showBasemapError(): void {
    this.mapBasemapError.set(true);
  }

  protected retryBasemapLoad(): void {
    this.mapBasemapError.set(false);
  }

  protected async dismissAutoFilterHint(): Promise<void> {
    this.autoFilterHintDismissed.set(true);
    const settings = await this.repositories.settings.getOrCreateDefault();
    await this.repositories.settings.put({
      ...settings,
      autoFilterHintCount: (settings.autoFilterHintCount ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    });
  }

  protected dismissPerformanceWarning(): void {
    this.perfWarningDismissed.set(true);
  }

  protected selectRoute(route: MapRouteFeature): void {
    // Suppress route selection while the Trail Creator is active — clicks on the map (including
    // existing route lines) must not steal focus from the in-progress drawing.
    if (this.creatorMode()) return;
    this.selectedRouteGeometry.set(null);
    this.selectedMapRoute.set(route);
    if (this.selectedActivityId()) {
      this.router.navigate(['/map'], { queryParams: {}, replaceUrl: true });
    }
    this.fetchFullGeometryForRoute(route);
    this.scheduleEmphasisUpdate();
  }

  /**
   * Confirms and deletes a planned route by id and refreshes the map. Shared by the left-panel list
   * and the activity detail panel's delete action.
   */
  private async confirmAndDeletePlannedRoute(id: string, name: string): Promise<void> {
    const confirmed = await this.confirmService.confirm({
      title: 'Delete this planned route?',
      message: `"${name}" will be permanently deleted.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    try {
      if (id.startsWith('planned:')) {
        await this.repositories.plannedRoutes.delete(id);
      } else {
        await this.repositories.plannedRoutes.removeImportedPlan(id);
      }
      this.toastService.show(`"${name}" was deleted.`);
      // If the deleted route was selected, clear it so the map and panels reset.
      if (this.selectedRoute()?.activityId === id) {
        this.clearSelectedRoute();
      }
      this.dataRefresh.emitRefresh();
    } catch {
      this.toastService.show('Could not delete the planned route. Please try again.');
    }
  }

  /** Deletes a planned route from the left-panel list (after confirmation) and refreshes the map. */
  protected async onDeletePlannedRouteFromPanel(route: MapRouteFeature): Promise<void> {
    if (this.creatorMode()) {
      this.toastService.show('Finish planning before deleting a route.');
      return;
    }
    await this.confirmAndDeletePlannedRoute(route.activityId, route.activity.name);
  }

  /** GPX export of a planned route. Delegates to GpxExportService, which builds a single-segment
   *  GPX from the route coordinates. */
  protected async exportPlannedRouteGpx(route: PlannedRouteRecord): Promise<void> {
    try {
      await this.gpxExportService.exportPlannedRoute(route);
    } catch {
      this.toastService.show('Could not export the GPX file. Please try again.');
    }
  }

  /** User clicked "Edit route" on the activity card: opens the node editor for that route. */
  protected async onEditPlannedRoute(route: MapRouteFeature): Promise<void> {
    if (this.creatorMode() || this.startingCreator) {
      this.toastService.show('Finish planning before editing another route.');
      return;
    }
    const planned = this.plannedRoutesCache().find((r) => r.id === route.activityId);
    if (!planned) {
      // Imported activities marked as planned are not Trail Creator routes; convert them on edit.
      if (route.activity.activityStatus !== 'planned') {
        this.toastService.show('Could not find the planned route to edit.');
        return;
      }
      this.clearSelectedRoute();
      this.closeDetailPanel();
      this.clearSelectedTrail();
      await this.enterImportedPlannedEdit(route);
      return;
    }
    this.clearSelectedRoute();
    // Close the right-side detail panel (and any trail selection) so the editor has the full map.
    this.closeDetailPanel();
    this.clearSelectedTrail();
    await this.enterEditMode(planned);
  }

  /**
   * Opens the node editor for an imported activity marked as planned. Seeds the session with a
   * synthetic {@link PlannedRouteRecord} built from the activity's geometry (full
   * `route_geometry` when available, else the map feature's coordinates). Saving persists it as a
   * Trail Creator planned route and deletes the original imported activity (see
   * {@link onCreatorSave}); cancelling leaves the imported activity untouched.
   */
  private async enterImportedPlannedEdit(route: MapRouteFeature): Promise<void> {
    let coordinates = route.coordinates as [number, number][];
    let heights: number[] | undefined;
    if (route.fullGeometryId) {
      const geometry = await this.repositories.routeGeometry.get(route.fullGeometryId);
      if (geometry && geometry.coordinates.length >= 2) {
        coordinates = geometry.coordinates as [number, number][];
        heights = geometry.elevations;
      }
    }
    if (coordinates.length < 2) {
      this.toastService.show('This route has no editable geometry.');
      return;
    }
    // Imported tracks often carry thousands of recorded points, which makes the node editor
    // unusable. Simplify geometry-aware: corners stay draggable, straight runs collapse — the
    // user can re-add nodes where needed.
    const track = simplifyTrackForEditing(coordinates, heights);
    coordinates = track.coordinates;
    const activity = route.activity;
    const now = new Date().toISOString();
    const seed: PlannedRouteRecord = {
      // Fresh `planned:` id — the record is persisted as a new Trail Creator route on save,
      // distinct from the imported activity it was converted from.
      id: `planned:${generateId()}`,
      name: activity.name,
      elevations: track.elevations,
      plannedDate: fmtDate(new Date(activity.startDate)),
      coordinates,
      sportType: activity.sportType,
      activityCategory: activity.activityCategory,
      distanceMeters: computeRouteDistanceMeters(coordinates),
      pointCount: coordinates.length,
      bounds: calculateBounds(coordinates) as PlannedRouteRecord['bounds'],
      createdAt: now,
      updatedAt: now,
    };
    await this.enterEditMode(seed, activity.id);
  }

  /** User clicked "Edit route" in the activity detail panel menu: opens the node editor. */
  protected onEditDetailPanelRoute(): void {
    const route = this.selectedRoute();
    if (route) {
      this.onEditPlannedRoute(route);
    }
  }

  // ── Trail Creator ─────────────────────────────────────────────────────────
  //
  // MapPage is the orchestrator: it owns the creatorMode signal, delegates drawing to
  // TrailDrawController and persistence to TrailCreatorService. No Dexie or Terra Draw code
  // lives here — the controller and service own those concerns respectively.

  /** Toggles the Trail Creator on. Initialises the draw controller against the live map and
   *  auto-starts point-to-point drawing — the only mode in v2.0.0. */
  protected async enterCreatorMode(): Promise<void> {
    await this.startCreator();
  }

  private async startCreator(route?: PlannedRouteRecord, importedId: string | null = null): Promise<void> {
    if (this.creatorMode() || this.startingCreator || this.destroyRef.destroyed) return;
    const map = this.mapComponent?.getMapInstance();
    if (!map || !this.mapComponent?.styleReady()) {
      this.toastService.show('Map is not ready yet — try again in a moment.');
      return;
    }
    this.startingCreator = true;
    this.closeVisits();
    this.markedTrails.close();
    try {
      const [, fetchElevation] = await Promise.all([
        this.trailDrawController.init(map),
        this.repositories.settings.get().then(settings => settings?.fetchElevationData ?? true).catch(() => {
          this.toastService.show('Could not load preferences. Elevation lookup is off for this route.');
          return false;
        }),
      ]);
      if (this.destroyRef.destroyed) {
        this.trailDrawController.teardown();
        return;
      }
      this.trailCreatorService.setFetchElevationData(fetchElevation);
      if (route) this.trailCreatorService.beginEdit(route, importedId);
      else this.trailCreatorService.begin('linestring');
      const sport = route?.sportType ?? 'Ride';
      this.creatorSportType.set(sport);
      await this.applyRoutingProfileForSport(sport);
      if (this.destroyRef.destroyed) return;
      if (route) {
        this.trailDrawController.startEdit(route.coordinates, route.waypointIndices);
        if (!route.waypointIndices && this.trailCreatorService.routingEnabled()) {
          this.trailDrawController.setRoutingEnabled(true);
        }
      } else {
        this.trailDrawController.start('linestring');
      }
      this.panelBeforeCreator = this.panelExpanded();
      this.panelExpanded.set(false);
      this.creatorMode.set(true);
      this.registerCreatorKeyHandler();
    } catch {
      this.exitCreatorMode();
      this.toastService.show('Could not start the Trail Creator. Please try again.');
    } finally {
      this.startingCreator = false;
    }
  }

  protected readonly creatorDate = computed(() => {
    const route = this.trailCreatorService.editingRoute();
    return route ? route.plannedDate || fmtDate(new Date(route.createdAt)) : '';
  });

  private hasDraftChanges(): boolean {
    return this.creatorMode() && (this.trailCreatorService.geometryChanged() ||
      !!this.creatorPanel?.detailsChanged());
  }

  async canLeaveCreator(): Promise<boolean> {
    if (this.trailCreatorService.saving() || this.confirmingDiscard) return false;
    if (!this.hasDraftChanges()) return true;
    this.confirmingDiscard = true;
    try {
      return await this.confirmService.confirm({
        title: 'Discard the route in progress?',
        message: 'Your unsaved drawing will be lost.',
        confirmLabel: 'Discard',
        danger: true,
      });
    } finally {
      this.confirmingDiscard = false;
    }
  }

  protected async onCreatorCancel(): Promise<void> {
    if (await this.canLeaveCreator()) this.exitCreatorMode();
  }

  /** Exits creator mode: stops drawing, drops in-progress geometry, restores map behaviour. */
  protected exitCreatorMode(): void {
    this.trailDrawController.teardown();
    this.unregisterCreatorKeyHandler();
    this.trailCreatorService.reset();
    this.highlightedPoint.set(null);
    if (this.panelBeforeCreator !== null) this.panelExpanded.set(this.panelBeforeCreator);
    this.panelBeforeCreator = null;
    this.creatorMode.set(false);
  }

  /**
   * Opens the node editor for an existing planned route: loads its LineString into Terra Draw's
   * Select mode so nodes are visible and draggable, and double-clicking the route inserts a node.
   * The edited coordinates stream into {@link TrailCreatorService} in real time and are persisted
   * when the user saves from the panel.
   */
  protected async enterEditMode(route: PlannedRouteRecord, importedId: string | null = null): Promise<void> {
    await this.startCreator(route, importedId);
  }

  /** Dragging the floating creator panel must not pan the map underneath it. */
  protected onCreatorPanelDragStarted(): void {
    this.mapComponent?.getMapInstance()?.dragPan.disable();
  }

  /** Re-enable map panning once the panel drag gesture finishes. */
  protected onCreatorPanelDragEnded(): void {
    this.mapComponent?.getMapInstance()?.dragPan.enable();
  }

  /**
   * Installs a window-level Esc listener that cancels the creator. Registered on enter and removed
   * on exit so it is only active while the creator is open. `Escape` reaches the listener even when
   * Terra Draw's own canvas has pointer focus.
   */
  private registerCreatorKeyHandler(): void {
    if (this.creatorKeyCleanup) return;
    const renderer = this.renderer;
    const remove = renderer.listen('window', 'keydown', (event: KeyboardEvent) => {
      if (!this.creatorMode() || this.trailCreatorService.saving() || this.confirmingDiscard) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' &&
          !(event.target instanceof HTMLInputElement) && !this.isNativeEnterControl(event.target)) {
        event.preventDefault();
        if (event.shiftKey) this.onCreatorRedo();
        else this.onCreatorUndo();
        return;
      }
      if (event.key === 'Escape') {
        // The map has already used the key to close a menu or leave full screen.
        if (event.defaultPrevented) return;
        if (this.trailCreatorService.addingRoutePoint()) {
          this.trailCreatorService.setAddingRoutePoint(false);
          event.preventDefault();
          return;
        }
        event.preventDefault();
        void this.onCreatorCancel();
        return;
      }
      // Enter finishes the in-progress route (the panel's "press Enter to finish" hint). Terra Draw's
      // own keyboard handling is bound to the map canvas, which never has focus in this app, so the
      // host routes the key to the draw controller instead.
      //
      // Single-line text inputs (the route-name field) are deliberately NOT excluded: their own
      // (keydown.enter) submit handler fires independently and wins when a name is typed, while an
      // empty field falls through here so Enter still finishes the drawing. Controls with a native
      // Enter behaviour we must preserve (button/link activation, select opening, multiline text)
      // are excluded so keyboard accessibility is unaffected.
      if (event.key === 'Enter' && !this.isNativeEnterControl(event.target)) {
        if (this.trailDrawController.finish()) {
          event.preventDefault();
        }
      }
    });
    const removeUnload = renderer.listen('window', 'beforeunload', (event: BeforeUnloadEvent) => {
      if (this.hasDraftChanges() || this.trailCreatorService.saving()) event.preventDefault();
    });
    this.creatorKeyCleanup = () => {
      remove();
      removeUnload();
    };
  }

  /** Whether an Enter keydown targets a control whose native Enter behaviour must win. */
  private isNativeEnterControl(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return (
      tag === 'BUTTON' ||
      tag === 'A' ||
      tag === 'SELECT' ||
      tag === 'TEXTAREA' ||
      target.isContentEditable
    );
  }

  private unregisterCreatorKeyHandler(): void {
    this.creatorKeyCleanup?.();
    this.creatorKeyCleanup = null;
  }

  /** User clicked Undo. Removes the last node of the in-progress route (one per click); the
   *  controller's change event refreshes the service coordinates and canUndo state. */
  protected onCreatorUndo(): void {
    this.trailDrawController.undo();
  }

  /** User clicked Clear: removes the drawn track from the map and resets the service state. */
  protected async onCreatorClear(): Promise<void> {
    if (!(await this.confirmService.confirm({
      title: 'Clear this drawing?',
      message: 'All points in the current drawing will be removed.',
      confirmLabel: 'Clear',
      danger: true,
    }))) return;
    this.trailDrawController.clear();
    this.trailCreatorService.clear();
  }

  /** Hides or restores the persisted-route renderer while the active route stays visible in Terra Draw. */
  protected onCreatorHideOtherRoutesChange(hidden: boolean): void {
    this.trailCreatorService.setHideOtherRoutes(hidden);
  }

  /** Toggle continuous point placement at the end of the route. */
  protected onCreatorAddRoutePoint(): void {
    this.trailDrawController.toggleAddingRoutePoints();
  }

  /** Only a live drawing uses undo to remove its latest click. */
  protected onCreatorRemoveRoutePoint(index: number): void {
    if (
      !this.trailCreatorService.isRoutePointEditing() &&
      index === this.trailCreatorService.routePoints().length - 1
    ) {
      this.trailDrawController.undo();
      return;
    }
    this.trailDrawController.removeRouteWaypoint(index);
  }

  /** Applies the panel's routing toggle while keeping MapPage as the UI/state orchestrator. */
  protected onCreatorRoutingEnabledChange(enabled: boolean): void {
    this.trailDrawController.setRoutingEnabled(enabled);
  }

  protected async onFetchElevationDataChange(enabled: boolean): Promise<void> {
    this.trailCreatorService.setFetchElevationData(enabled);
    try {
      const settings = await this.repositories.settings.getOrCreateDefault();
      await this.repositories.settings.put({
        ...settings,
        fetchElevationData: enabled,
        updatedAt: new Date().toISOString(),
      });
    } catch {
      this.toastService.show('Elevation preference changed for this route only. Could not save the setting.');
    }
  }

  /** Applies and remembers an explicit routing-profile choice for the selected sport. */
  protected onCreatorRoutingProfileChange(profile: RoutingProfileId): void {
    this.trailDrawController.setRoutingProfile(profile);
    void this.routingPreferences
      .saveProfileForSportType(this.creatorSportType(), profile)
      .catch((err) => logger.warn('Could not save routing profile preference:', err));
  }

  /** Restores a saved profile override whenever the route's selected sport type changes. */
  protected async onCreatorSportTypeChange(sportType: string): Promise<void> {
    this.creatorSportType.set(sportType);
    await this.applyRoutingProfileForSport(sportType);
  }

  private async applyRoutingProfileForSport(sportType: string): Promise<void> {
    const fallback = this.routingService.profileForSportType(sportType);
    try {
      const profile = await this.routingPreferences.profileForSportType(sportType, fallback);
      // A newer sport selection may have completed while settings were being read.
      if (this.creatorSportType() === sportType) {
        this.trailDrawController.setRoutingProfile(profile);
      }
    } catch (err) {
      logger.warn('Could not load routing profile preference:', err);
      if (this.creatorSportType() === sportType) {
        this.trailDrawController.setRoutingProfile(fallback);
      }
    }
  }

  /** User clicked Save in the panel. Delegates persistence to the service. */
  protected async onCreatorSave(input: {
    name: string;
    sportType: string;
    date: string;
  }): Promise<void> {
    // Read this before save(), which resets the editing state on success.
    const wasEditing = this.trailCreatorService.isEditing();
    if (!this.creatorMode() || this.trailCreatorService.saving() || this.trailCreatorService.routingPendingSegments()) return;
    try {
      const saved = await this.trailCreatorService.save(input);
      if (saved) {
        this.toastService.show(wasEditing ? `"${saved.name}" was updated.` : `"${saved.name}" was saved.`);
        this.exitCreatorMode();
      }
    } catch {
      this.toastService.show('Could not save the planned route. Please try again.');
    }
  }

  private fetchFullGeometryForRoute(route: MapRouteFeature): void {
    // Planned routes have no `route_geometry` record — build a synthetic geometry from the stored
    // coordinates + elevation profile so the activity card and detail panel render the chart via
    // the same path as real activities. Records saved without elevation simply show no chart.
    if (route.activityId.startsWith('planned:')) {
      this.setPlannedRouteGeometry(route);
      return;
    }
    if (route.fullGeometryId) {
      this.repositories.routeGeometry.get(route.fullGeometryId).then((geom) => {
        if (geom) {
          this.selectedRouteGeometry.set(geom);
        } else {
          const oldCoords = (route.route as any).coordinates;
          const oldElevations = (route.route as any).elevations;
          const oldDistances = (route.route as any).cumulativeDistances;
          if (oldCoords && oldCoords.length > 0) {
            this.selectedRouteGeometry.set({
              activityId: route.fullGeometryId!,
              providerActivityId: '',
              coordinates: oldCoords,
              elevations: oldElevations,
              cumulativeDistances: oldDistances,
              syncedAt: '',
              updatedAt: '',
            });
          } else {
            this.selectedRouteGeometry.set(null);
          }
        }
      });
    } else {
      this.selectedRouteGeometry.set(null);
    }
  }

  /**
   * Builds a synthetic {@link RouteGeometryRecord} for a planned route from its stored coordinates
   * and (optional) elevation profile, so the shared activity card / detail-panel rendering paths
   * display the route and elevation chart without any planned-route-specific component.
   */
  private setPlannedRouteGeometry(route: MapRouteFeature): void {
    const planned = this.plannedRoutesCache().find((r) => r.id === route.activityId);
    if (!planned || !planned.coordinates || planned.coordinates.length < 2) {
      this.selectedRouteGeometry.set(null);
      return;
    }
    const elevations =
      planned.elevations?.length === planned.coordinates.length ? planned.elevations : undefined;
    this.selectedRouteGeometry.set({
      activityId: planned.id,
      providerActivityId: planned.id,
      coordinates: planned.coordinates,
      elevations,
      cumulativeDistances: computeCumulativeDistancesMeters(planned.coordinates),
      syncedAt: planned.createdAt,
      updatedAt: planned.updatedAt,
    });
  }

  protected clearSelectedRoute(): void {
    this.selectedMapRoute.set(null);
    this.selectedRouteGeometry.set(null);
    this.routeRendererService.deselectRoute();
    this.routeRendererService.clearHoverPoint();
    this.router.navigate(['/map'], { queryParams: {}, replaceUrl: true });
    this.scheduleEmphasisUpdate();
  }

  protected onElevationHover(position: { lng: number; lat: number } | null): void {
    if (position) {
      this.routeRendererService.showHoverPoint(position.lng, position.lat);
    } else {
      this.routeRendererService.clearHoverPoint();
    }
  }

  protected clearSelectedActivity(): void {
    this.selectedMapRoute.set(null);
    this.selectedRouteGeometry.set(null);
    this.routeRendererService.deselectRoute();
    this.router.navigate(['/map']);
    this.scheduleEmphasisUpdate();
  }

  protected clearAllFilters(): void {
    this.filtersService.clearAll();
    this.mapSourceFilter.set(new Set());
    this.scheduleEmphasisUpdate();
    this.tryRenderRoutes('clear-filters');
    const totalPoints = this.allRoutes().reduce((sum, r) => sum + (r.route.pointCount ?? 0), 0);
    if (totalPoints > POINTS_WARN_THRESHOLD / 2) {
      this.showLastTwelveMonths();
    }
  }

  protected syncActivities(): void {
    void this.bridge.startStravaSync();
  }

  protected async downloadDetailGpx(route: MapRouteFeature): Promise<void> {
    // Planned routes have no `route_geometry` record, so they export straight from the coordinates
    // stored on the planned route itself.
    if (route.activityId.startsWith('planned:')) {
      const planned = this.plannedRoutesCache().find((r) => r.id === route.activityId);
      if (planned) {
        await this.exportPlannedRouteGpx(planned);
      } else {
        this.toastService.show('Could not export the planned route GPX.');
      }
      return;
    }
    const result = await this.gpxExportService.exportActivity(route.activity);
    if (!result.success) {
      this.toastService.show(result.reason);
    }
  }

  protected navigateToMapDetail(route: MapRouteFeature): void {
    this.detailPanelOpen.set(true);
  }

  protected closeDetailPanel(): void {
    this.detailPanelOpen.set(false);
    this.detailPanelExpanded.set(false);
  }

  protected async onRenameActivity(route: MapRouteFeature): Promise<void> {
    const a = route.activity;
    const ref = this.dialog.open(EditActivityDialog, {
      ...formDialogs.edit,
      data: {
        currentName: a.name,
        currentSportType: a.sportType,
        currentActivityStatus: a.activityStatus ?? 'completed',
      },
    });
    const result = await ref.afterClosed().toPromise();
    if (!result) return;
    if (
      result.name === a.name &&
      result.sportType === a.sportType &&
      result.activityStatus === (a.activityStatus ?? 'completed')
    )
      return;
    await this.repositories.activities.updateMetadata(a.id, {
      name: result.name,
      sportType: result.sportType,
      activityStatus: result.activityStatus,
    });
    this.dataRefresh.emitRefresh();
  }

  protected openOnStravaFromCard(route: MapRouteFeature): void {
    this.openOnStrava(new MouseEvent('click'), route.activity);
  }

  protected navigateToActivity(activity: import('../storage/storage.models').ActivityRecord): void {
    this.toastService.show(`Viewing activities for "${activity.name}"`);
    this.router.navigate(['/logbook'], { queryParams: { focusActivityId: activity.id } });
  }

  protected openOnStrava(
    event: MouseEvent,
    activity: import('../storage/storage.models').ActivityRecord,
  ): void {
    event.stopPropagation();
    this.bridge.openExternal(`https://www.strava.com/activities/${activity.providerActivityId}`);
  }

  protected onPanelSelectRoute(route: MapRouteFeature): void {
    // Only the visits are drawn while they are listed, so another route needs the full map back.
    if (!this.visits()?.some((visit) => visit.activityId === route.activityId)) this.closeVisits();
    // Planned routes behave like any other route here: they open the standard activity card /
    // detail panel (Strava actions hidden, GPX export handled from their stored coordinates).
    // When a sidebar activity is selected while a trail is open (and NOT in drill-down mode),
    // close the trail panel so only the activity detail is shown standalone.
    if (this.selectedTrailId() && !this.trailDrillDownActive()) {
      this.selectedTrailId.set(null);
      this.trailDrillDownActive.set(false);
    }
    this.hoveredActivityId.set(null);
    this.selectedRouteGeometry.set(null);
    this.selectedMapRoute.set(route);
    this.fetchFullGeometryForRoute(route);
    this.routeRendererService.selectRoute(route.activityId);
    this.routeRendererService.fitToRoute(route.coordinates, route.route.bounds);
    if (this.selectedActivityId()) {
      this.router.navigate(['/map'], { queryParams: {}, replaceUrl: true });
    }
    this.scheduleEmphasisUpdate();
  }

  protected onPanelHoverRoute(route: MapRouteFeature | null): void {
    this.hoveredActivityId.set(route?.activityId ?? null);
  }

  /** Centers the map on a saved place and opens its marker popup. */
  protected onSelectPlace(place: import('../storage/storage.models').SavedPlaceRecord): void {
    this.selectedPlaceId.set(place.id);
    this.mapComponent?.focusSavedPlace(place);
  }

  /**
   * Removes a saved place after a destructive confirmation. Triggered from the places-panel
   * overflow menu and from a saved-marker popup. Preserves the current map position.
   */
  protected async onRemovePlace(
    place: import('../storage/storage.models').SavedPlaceRecord,
  ): Promise<void> {
    const confirmed = await this.confirmService.confirm({
      title: 'Remove saved place?',
      message: `This will remove "${place.name}" from your saved places.`,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!confirmed) {
      return;
    }
    await this.savedPlacesService.remove(place.id);
    if (this.selectedPlaceId() === place.id) {
      this.selectedPlaceId.set(null);
    }
  }

  /** Persists the new coordinates when a saved-place marker is dragged to a new position. */
  protected async onMarkerRepositioned(event: {
    id: string;
    latitude: number;
    longitude: number;
  }): Promise<void> {
    await this.savedPlacesService.reposition(event.id, event.latitude, event.longitude);
  }

  /** Stores the selected search result and surfaces whether it is already saved. */
  protected async onSearchResultSelected(payload: SearchSelectedPayload): Promise<void> {
    this.selectedSearchResult.set(payload.result);
    const alreadySaved = await this.savedPlacesService.isAlreadySaved(payload.result);
    this.mapComponent?.selectedResultSaved.set(alreadySaved);
  }

  /**
   * Opens the save-place name dialog for the selected search result and, on confirmation,
   * persists it. A duplicate (already-saved) result is surfaced as saved instead of re-created.
   */
  protected async onSavePlaceRequested(result: GeocodeResult): Promise<void> {
    const alreadySaved = await this.savedPlacesService.findDuplicate({
      providerId: result.providerId,
      latitude: result.center[1],
      longitude: result.center[0],
    });
    if (alreadySaved) {
      this.mapComponent?.selectedResultSaved.set(true);
      this.selectedPlaceId.set(alreadySaved.id);
      this.mapComponent?.focusSavedPlace(alreadySaved);
      return;
    }

    const data: SavePlaceDialogData = {
      mode: 'create',
      suggestedName: result.providerName ?? result.label,
      secondaryLabel: result.secondaryLabel,
    };
    const ref = this.dialog.open(SavePlaceDialog, {
      ...formDialogs.place,
      data,
    });
    const confirmed = await ref.afterClosed().toPromise();
    if (!confirmed) {
      return;
    }

    try {
      // GeocodeResult.center is [lng, lat].
      const saved = await this.savedPlacesService.save({
        name: confirmed.name,
        notes: confirmed.notes,
        latitude: result.center[1],
        longitude: result.center[0],
        providerName: result.providerName,
        secondaryLabel: result.secondaryLabel,
        providerId: result.providerId,
      });
      if (saved) {
        this.selectedPlaceId.set(saved.id);
        this.mapComponent?.selectedResultSaved.set(true);
      } else {
        // A concurrent save produced a duplicate — surface the existing one.
        this.mapComponent?.selectedResultSaved.set(true);
      }
    } catch {
      this.toastService.show('Could not save place. Please try again.');
    }
  }

  /**
   * Saves a place from the right-click context menu flow. Reverse-geocodes the clicked
   * coordinates for a default name, shows the save dialog, and persists on confirmation.
   */
  protected async onSavePlaceFromContextMenu(event: {
    longitude: number;
    latitude: number;
  }): Promise<void> {
    const { longitude, latitude } = event;
    let suggestedName = `Place at ${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
    let secondaryLabel: string | undefined;

    // Attempt reverse geocoding for a better default name — non-blocking.
    try {
      const reverseResult = await this.geocodingService.reverse(latitude, longitude);
      if (reverseResult) {
        suggestedName = reverseResult.providerName ?? reverseResult.label;
        secondaryLabel = reverseResult.secondaryLabel;
      }
    } catch {
      // Fall through with the coordinate-based name.
    }

    const data: SavePlaceDialogData = {
      mode: 'create',
      suggestedName,
      secondaryLabel,
    };
    const ref = this.dialog.open(SavePlaceDialog, {
      ...formDialogs.place,
      data,
    });
    const confirmed = await ref.afterClosed().toPromise();
    if (!confirmed) {
      this.mapComponent?.clearTempMarker();
      return;
    }

    try {
      const saved = await this.savedPlacesService.save({
        name: confirmed.name,
        notes: confirmed.notes,
        latitude,
        longitude,
        source: 'map-context-menu',
      });
      if (saved) {
        this.mapComponent?.clearTempMarker();
        this.selectedPlaceId.set(saved.id);
        this.toastService.show('Place saved');
      } else {
        // Near-duplicate — still allow saving in MVP (§10).
        const savedAnyways = await this.savedPlacesService.save({
          name: confirmed.name,
          notes: confirmed.notes,
          latitude,
          longitude,
          source: 'map-context-menu',
        });
        if (savedAnyways) {
          this.mapComponent?.clearTempMarker();
          this.selectedPlaceId.set(savedAnyways.id);
          this.toastService.show('Place saved');
        }
      }
    } catch {
      this.toastService.show('The place could not be saved. Try again.');
      // Keep the dialog and temp marker open so the user can retry or cancel.
    }
  }

  /**
   * Opens the edit dialog for an existing saved place and persists the new name/notes. The map
   * marker popup/secondary label update automatically via the shared `savedPlaces` signal.
   */
  protected async onEditPlace(
    place: import('../storage/storage.models').SavedPlaceRecord,
  ): Promise<void> {
    const data: SavePlaceDialogData = {
      mode: 'edit',
      suggestedName: place.name,
      suggestedNotes: place.notes,
      secondaryLabel: place.secondaryLabel,
    };
    const ref = this.dialog.open(SavePlaceDialog, {
      ...formDialogs.place,
      data,
    });
    const confirmed = await ref.afterClosed().toPromise();
    if (!confirmed) {
      return;
    }
    try {
      await this.savedPlacesService.update(place.id, {
        name: confirmed.name,
        notes: confirmed.notes,
      });
    } catch {
      this.toastService.show('Could not update place. Please try again.');
    }
  }

  protected onPanelExpandedChange(expanded: boolean): void {
    if (this.creatorMode()) this.panelBeforeCreator = null;
    this.panelExpanded.set(expanded);
    this.persistPanelState(expanded);
  }

  protected async onDownloadPanelGpx(routes: MapRouteFeature[]): Promise<void> {
    const activities = routes.map((r) => r.activity);
    if (activities.length === 0) {
      return;
    }
    const count = await this.gpxExportService.buildZip(
      new (await import('jszip')).default(),
      activities,
    );
    if (count.exported === 0) {
      this.toastService.show('No GPS routes available for the displayed activities.');
      return;
    }
    if (count.exported > 10) {
      const confirmed = await this.confirmService.confirm({
        title: `Download ${count.exported} GPX ${count.exported === 1 ? 'file' : 'files'} as zip?`,
        message: `${count.skipped} ${count.skipped === 1 ? 'activity' : 'activities'} skipped (no route).`,
        confirmLabel: 'Download',
        danger: false,
      });
      if (!confirmed) {
        return;
      }
    }
    await this.gpxExportService.exportActivitiesAsZip(activities);
  }

  private async restorePanelState(): Promise<void> {
    if (this.panelLoaded) {
      return;
    }
    this.panelLoaded = true;
    const settings = await this.repositories.settings.getOrCreateDefault();
    if (this.creatorMode()) this.panelBeforeCreator = settings.mapExplorerPanelExpanded ?? true;
    else this.panelExpanded.set(settings.mapExplorerPanelExpanded ?? true);
    this.panelReady.set(true);
  }

  private async persistPanelState(expanded: boolean): Promise<void> {
    const settings = await this.repositories.settings.getOrCreateDefault();
    await this.repositories.settings.put({
      ...settings,
      mapExplorerPanelExpanded: expanded,
      updatedAt: new Date().toISOString(),
    });
  }

  protected onPanelVisibleOnMapChange(enabled: boolean): void {
    this.panelVisibleOnMap.set(enabled);
  }

  protected onViewportChanged(bounds: [[number, number], [number, number]]): void {
    this.panelViewportBounds.set(bounds);
  }

  private scheduleEmphasisUpdate(): void {
    if (this.emphasisTimeout) {
      clearTimeout(this.emphasisTimeout);
    }
    this.emphasisTimeout = setTimeout(() => this.updateEmphasis(), 50);
  }

  private updateEmphasis(): void {
    if (!this.dataLoaded()) {
      return;
    }
    // When a trail is selected, preserve trail emphasis — don't let the
    // filter-based emphasis logic override it. The trail emphasis is set
    // by selectTrail() and cleared by clearSelectedTrail().
    if (this.selectedTrailId()) {
      return;
    }
    const selectedId = this.selectedRoute()?.activityId ?? null;
    const visits = this.visits();
    if (visits) {
      // Only the visits are drawn. Fade them only to bring out a selected one.
      if (selectedId) {
        this.routeRendererService.setEmphasis(new Set(visits.map((r) => r.activityId)), selectedId);
      } else this.routeRendererService.clearEmphasis();
      return;
    }
    const filtered = this.filteredRoutes();

    if (filtered.length === this.allRoutes().length && !selectedId) {
      this.routeRendererService.clearEmphasis();
      return;
    }

    this.filterLoading.set(filtered.length > 0);
    const matchingIds = new Set(filtered.map((r) => r.activityId));
    this.routeRendererService.setEmphasis(matchingIds, selectedId);
  }
}
