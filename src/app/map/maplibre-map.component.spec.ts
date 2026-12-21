import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { type Map } from 'maplibre-gl';
import { OPENFREEMAP_BASEMAP_PROVIDER, type ResolvedBasemapProvider } from './basemap-provider';
import { BasemapProviderService } from './basemap-provider.service';
import { MapLibreMapComponent } from './maplibre-map.component';
import { MapLibreService } from './maplibre.service';
import { type MapRouteFeature } from './mock-routes';
import {
  HEATMAP_SOURCE_ID,
  HOVER_POINT_SOURCE_ID,
  ROUTES_POINTS_SOURCE_ID,
  ROUTES_SOURCE_ID,
  RouteRendererService,
} from './route-renderer.service';
import { StravaHeatmapService } from './strava-heatmap.service';
import { StravaHeatmapAuthService } from '../extension/strava-heatmap-auth.service';
import type { SavedPlaceRecord } from '../storage/storage.models';

function makePopupMock() {
  return {
    isOpen: vi.fn().mockReturnValue(false),
    openOn: vi.fn(),
    remove: vi.fn(),
    setDOMContent: vi.fn().mockReturnThis(),
    getElement: vi.fn().mockReturnValue(document.createElement('div')),
  };
}

function makeMarkerMock() {
  const popup = makePopupMock();
  const el = document.createElement('div');
  return {
    setLngLat: vi.fn().mockReturnThis(),
    setPopup: vi.fn().mockReturnThis(),
    addTo: vi.fn().mockReturnThis(),
    on: vi.fn(),
    off: vi.fn(),
    getElement: vi.fn().mockReturnValue(el),
    getPopup: vi.fn().mockReturnValue(popup),
    setDraggable: vi.fn().mockReturnThis(),
    remove: vi.fn(),
    togglePopup: vi.fn(),
  };
}

vi.mock('maplibre-gl', () => {
  const NavigationControl = vi.fn();
  const ScaleControl = vi.fn();
  const Marker = vi.fn(function () {
    return makeMarkerMock();
  });
  const Popup = vi.fn(function () {
    return makePopupMock();
  });
  return {
    default: { NavigationControl, ScaleControl, Marker, Popup },
    NavigationControl,
    ScaleControl,
    Marker,
    Popup,
  };
});

function makeSavedPlace(overrides: Partial<SavedPlaceRecord> = {}): SavedPlaceRecord {
  return {
    id: 'place:1',
    name: 'Test Place',
    latitude: 50.0614,
    longitude: 19.9372,
    createdAt: '2026-05-01T00:00:00.000Z',
    updatedAt: '2026-05-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeMockRoute(overrides: Partial<MapRouteFeature> = {}): MapRouteFeature {
  return {
    activityId: 'test:1',
    activity: {
      id: 'test:1',
      provider: 'strava',
      providerActivityId: '1',
      name: 'Test Ride',
      sportType: 'Ride',
      activityCategory: 'ride',
      startDate: '2024-01-01T00:00:00Z',
      distanceMeters: 10000,
      movingTimeSeconds: 1800,
      elapsedTimeSeconds: 2000,
      totalElevationGainMeters: 350,
      hasRoute: true,
      routeSyncStatus: 'route_synced',
      sourceUrl: 'https://www.strava.com/activities/1',
      importedAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    },
    route: {
      activityId: 'test:1',
      providerActivityId: '1',
      simplifiedCoordinates: [
        [19.9, 50.05],
        [19.91, 50.06],
      ],
      simplifiedPointCount: 2,
      pointCount: 2,
      bounds: { west: 19.9, south: 50.05, east: 19.91, north: 50.06 },
      syncedAt: '2024-01-01T00:00:00Z',
      updatedAt: '2024-01-01T00:00:00Z',
    },
    coordinates: [
      [19.9, 50.05],
      [19.91, 50.06],
    ],
    name: 'Test Ride',
    ...overrides,
  };
}

describe('MapLibreMapComponent', () => {
  let createMap: ReturnType<typeof vi.fn>;
  let getSelectedProvider: ReturnType<typeof vi.fn>;
  let once: ReturnType<typeof vi.fn>;
  let renderRoutes: ReturnType<typeof vi.fn>;
  let selectRoute: ReturnType<typeof vi.fn>;
  let fitToRoute: ReturnType<typeof vi.fn>;
  let mapFlyTo: ReturnType<typeof vi.fn>;
  let mapFitBounds: ReturnType<typeof vi.fn>;
  let mapGetZoom: ReturnType<typeof vi.fn>;
  let mockRenderer: Record<string, any>;
  let stravaHeatmap: {
    init: ReturnType<typeof vi.fn>;
    ensureOverlay: ReturnType<typeof vi.fn>;
    setSport: ReturnType<typeof vi.fn>;
    setOpacity: ReturnType<typeof vi.fn>;
    setVisible: ReturnType<typeof vi.fn>;
  };
  let stravaAuth: {
    authState: ReturnType<typeof vi.fn>;
    ensureAuth: ReturnType<typeof vi.fn>;
    openStravaLogin: ReturnType<typeof vi.fn>;
    markNotReady: ReturnType<typeof vi.fn>;
  };
  /** Map event-name -> handler captured from `map.on(...)`, for dispatching in tests. */
  let mapOnHandlers: globalThis.Map<string, (...args: unknown[]) => void>;
  let remove: ReturnType<typeof vi.fn>;
  let resolvedProvider: ResolvedBasemapProvider;
  let fixture: ComponentFixture<MapLibreMapComponent>;

  beforeEach(() => {
    resolvedProvider = {
      config: OPENFREEMAP_BASEMAP_PROVIDER,
      style: OPENFREEMAP_BASEMAP_PROVIDER.styleUrl!,
    };
    getSelectedProvider = vi.fn().mockReturnValue(resolvedProvider);
    once = vi.fn();
    remove = vi.fn();
    renderRoutes = vi.fn();
    selectRoute = vi.fn();
    fitToRoute = vi.fn();
    mapFlyTo = vi.fn();
    mapFitBounds = vi.fn();
    mapGetZoom = vi.fn().mockReturnValue(8);
    mockRenderer = {
      renderRoutes,
      selectRoute,
      fitToRoute,
      init: vi.fn(),
      updateRoutes: vi.fn(),
      clearRoutes: vi.fn(),
      deselectRoute: vi.fn(),
      clearHoverPoint: vi.fn(),
      showHoverPoint: vi.fn(),
      clearEmphasis: vi.fn(),
      setEmphasis: vi.fn(),
    };
    stravaHeatmap = {
      init: vi.fn(),
      ensureOverlay: vi.fn(),
      setSport: vi.fn(),
      setOpacity: vi.fn(),
      setVisible: vi.fn(),
    };
    stravaAuth = {
      authState: vi.fn().mockReturnValue('ready'),
      ensureAuth: vi.fn().mockResolvedValue('ready'),
      openStravaLogin: vi.fn(),
      markNotReady: vi.fn().mockResolvedValue(undefined),
    };
    mapOnHandlers = new globalThis.Map();
    createMap = vi.fn().mockResolvedValue({
      once,
      on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
        // Record handlers so tests can dispatch them (e.g. the 'error' listener).
        mapOnHandlers.set(event, handler);
      }),
      remove,
      addControl: vi.fn(),
      isStyleLoaded: () => true,
      getSource: vi.fn().mockReturnValue(undefined),
      addSource: vi.fn(),
      addLayer: vi.fn(),
      setStyle: vi.fn(),
      flyTo: mapFlyTo,
      fitBounds: mapFitBounds,
      getZoom: mapGetZoom,
    } as unknown as Map);

    TestBed.configureTestingModule({
      imports: [MapLibreMapComponent],
      providers: [
        {
          provide: MapLibreService,
          useValue: { createMap },
        },
        {
          provide: BasemapProviderService,
          useValue: { getSelectedProvider },
        },
        {
          provide: RouteRendererService,
          useValue: mockRenderer,
        },
        { provide: StravaHeatmapService, useValue: stravaHeatmap },
        { provide: StravaHeatmapAuthService, useValue: stravaAuth },
      ],
    });
  });

  it('should initialize MapLibre in the map container', async () => {
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const container = fixture.nativeElement.querySelector('.map-container') as HTMLElement;
    expect(getSelectedProvider).toHaveBeenCalled();
    expect(createMap).toHaveBeenCalledWith(container, resolvedProvider);
  });

  it('should render routes and select activity via renderRouteFeatures', async () => {
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const routes = [makeMockRoute()];
    fixture.componentInstance.renderRouteFeatures(routes, 'test:1');

    expect(renderRoutes).toHaveBeenCalledOnce();
    expect(selectRoute).toHaveBeenCalledWith('test:1');
    expect(fitToRoute).toHaveBeenCalledWith(routes[0].coordinates, routes[0].route.bounds);
  });

  it('clears other routes while planning and restores them without touching the draft', async () => {
    TestBed.overrideProvider(RouteRendererService, { useValue: new RouteRendererService() });
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const component = fixture.componentInstance;
    const map = component.getMapInstance()!;
    const sources = new globalThis.Map<string, { setData: ReturnType<typeof vi.fn> }>();
    const routeIds = [ROUTES_SOURCE_ID, ROUTES_POINTS_SOURCE_ID, HEATMAP_SOURCE_ID];
    const draft = { setData: vi.fn() };
    sources.set('trailroam-routed-preview', draft);
    for (const id of [...routeIds, HOVER_POINT_SOURCE_ID]) sources.set(id, { setData: vi.fn() });
    Object.assign(map, { getSource: (id: string) => sources.get(id), setFilter: vi.fn() });

    const routes = [makeMockRoute(), makeMockRoute({ activityId: 'test:2' })];
    component.renderRouteFeatures(routes);
    component.renderRouteFeatures([]);
    for (const id of [...routeIds, HOVER_POINT_SOURCE_ID]) {
      expect(sources.get(id)!.setData).toHaveBeenLastCalledWith({
        type: 'FeatureCollection', features: [],
      });
    }

    component.renderRouteFeatures(routes);
    for (const id of routeIds) {
      expect(sources.get(id)!.setData.mock.lastCall![0].features).toHaveLength(2);
    }
    expect(draft.setData).not.toHaveBeenCalled();
  });

  it('does not replay a queued route render after routes are hidden', async () => {
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.componentInstance.renderRouteFeatures([makeMockRoute()]);
    fixture.componentInstance.renderRouteFeatures([]);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(renderRoutes).not.toHaveBeenCalled();
  });

  it('should emit selected routes from the renderer callback', async () => {
    const routeSelected = vi.fn();
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.componentInstance.routeSelected.subscribe(routeSelected);
    fixture.detectChanges();
    await fixture.whenStable();

    const routes = [makeMockRoute()];
    fixture.componentInstance.renderRouteFeatures(routes);

    const rendererCallback = renderRoutes.mock.calls[0][1];
    rendererCallback(routes[0]);

    expect(routeSelected).toHaveBeenCalledWith(routes[0]);
  });

  it('should call fitToRoute via flyToBounds', async () => {
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.componentInstance.flyToBounds(
      [
        [19.9, 50.05],
        [19.91, 50.06],
      ],
      { west: 19.9, south: 50.05, east: 19.91, north: 50.06 },
    );

    expect(fitToRoute).toHaveBeenCalledWith(
      [
        [19.9, 50.05],
        [19.91, 50.06],
      ],
      { west: 19.9, south: 50.05, east: 19.91, north: 50.06 },
    );
  });

  it('should ignore flyToBounds with empty coordinates', async () => {
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.componentInstance.flyToBounds([]);

    expect(fitToRoute).not.toHaveBeenCalled();
  });

  it('should flyTo a center point using flyTo with a floor zoom of 13', async () => {
    mapGetZoom.mockReturnValue(8);
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.componentInstance.flyTo([19.945, 50.0647]);

    expect(mapFlyTo).toHaveBeenCalledWith({ center: [19.945, 50.0647], zoom: 13 });
    expect(mapFitBounds).not.toHaveBeenCalled();
  });

  it('should keep the current zoom in flyTo when already above 13', async () => {
    mapGetZoom.mockReturnValue(15);
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.componentInstance.flyTo([19.945, 50.0647]);

    expect(mapFlyTo).toHaveBeenCalledWith({ center: [19.945, 50.0647], zoom: 15 });
  });

  it('should fitBounds in flyTo when bounds are provided', async () => {
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.componentInstance.flyTo([19.945, 50.0647], [19.79, 49.96, 20.21, 50.12]);

    expect(mapFitBounds).toHaveBeenCalledWith([19.79, 49.96, 20.21, 50.12], {
      padding: 80,
      maxZoom: 15,
    });
    expect(mapFlyTo).not.toHaveBeenCalled();
  });

  it('should queue flyTo into pendingReadyTasks when the map is not ready', async () => {
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.componentInstance.flyTo([19.945, 50.0647]);
    expect(mapFlyTo).not.toHaveBeenCalled();

    fixture.detectChanges();
    await fixture.whenStable();
    expect(mapFlyTo).toHaveBeenCalledWith({ center: [19.945, 50.0647], zoom: 13 });
  });

  it('onSearchSelected routes a search result into fitBounds when bbox is present', async () => {
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const native: HTMLElement = fixture.nativeElement;
    (native.querySelector('.map-search-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    const panelDebug = fixture.debugElement.query(By.css('app-map-search-panel'));
    const panel = panelDebug.componentInstance as {
      searchSelected: { emit: (v: unknown) => void };
    };
    panel.searchSelected.emit({
      result: { label: 'Kraków', center: [19.945, 50.0647], bbox: [19.79, 49.96, 20.21, 50.12] },
      kind: 'place',
    });

    expect(mapFitBounds).toHaveBeenCalledWith([19.79, 49.96, 20.21, 50.12], {
      padding: 80,
      maxZoom: 15,
    });
  });

  it('toggleSearchPanel shows and hides the search popover via the button', async () => {
    fixture = TestBed.createComponent(MapLibreMapComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const native: HTMLElement = fixture.nativeElement;
    const searchBtn = native.querySelector('.map-search-btn') as HTMLButtonElement;

    expect(native.querySelector('app-map-search-panel')).toBeNull();
    searchBtn.click();
    fixture.detectChanges();
    expect(native.querySelector('app-map-search-panel')).not.toBeNull();
    searchBtn.click();
    fixture.detectChanges();
    expect(native.querySelector('app-map-search-panel')).toBeNull();
  });

  describe('Strava heatmap dropdown', () => {
    it('opens the dropdown and triggers an auth check on button click', async () => {
      fixture = TestBed.createComponent(MapLibreMapComponent);
      const instance = fixture.componentInstance as any;
      fixture.detectChanges();
      await fixture.whenStable();

      const btn = fixture.nativeElement.querySelector('.map-strava-btn') as HTMLButtonElement;
      expect(btn).toBeTruthy();
      btn.click();
      fixture.detectChanges();

      expect(instance.stravaMenuOpen()).toBe(true);
      expect(stravaAuth.ensureAuth).toHaveBeenCalledTimes(1);
      // Dropdown body renders when open.
      expect(fixture.nativeElement.querySelector('.map-layer-menu')).toBeTruthy();
    });

    it('selecting a sport turns the overlay on and switches the sport', async () => {
      fixture = TestBed.createComponent(MapLibreMapComponent);
      const instance = fixture.componentInstance as any;
      fixture.detectChanges();
      await fixture.whenStable();

      instance.selectStravaSport('ride');
      fixture.detectChanges();

      expect(instance.stravaActiveSport()).toBe('ride');
      expect(stravaHeatmap.setSport).toHaveBeenCalledWith('ride');
      expect(stravaHeatmap.setVisible).toHaveBeenCalledWith(true);
      expect(stravaHeatmap.setOpacity).toHaveBeenCalledTimes(1); // default applied on first activation
      expect(instance.stravaOpacityVisible()).toBe(true);
    });

    it("selecting 'none' turns the overlay off and hides the opacity slider", async () => {
      fixture = TestBed.createComponent(MapLibreMapComponent);
      const instance = fixture.componentInstance as any;
      fixture.detectChanges();
      await fixture.whenStable();

      instance.selectStravaSport('run');
      instance.selectStravaSport('none');
      fixture.detectChanges();

      expect(instance.stravaActiveSport()).toBe('none');
      expect(stravaHeatmap.setVisible).toHaveBeenLastCalledWith(false);
      expect(instance.stravaOpacityVisible()).toBe(false);
    });

    it('the opacity slider drives the raster-opacity value', async () => {
      fixture = TestBed.createComponent(MapLibreMapComponent);
      const instance = fixture.componentInstance as any;
      fixture.detectChanges();
      await fixture.whenStable();

      instance.selectStravaSport('all');
      instance.onStravaOpacityChange('70');

      expect(stravaHeatmap.setOpacity).toHaveBeenLastCalledWith(0.7);
      expect(instance.stravaOpacityValue()).toBe(70);
    });

    it("the login CTA is routed through the auth service's openStravaLogin", async () => {
      fixture = TestBed.createComponent(MapLibreMapComponent);
      const instance = fixture.componentInstance as any;
      fixture.detectChanges();
      await fixture.whenStable();

      instance.onStravaLoginRequested();
      expect(stravaAuth.openStravaLogin).toHaveBeenCalledTimes(1);
    });

    it('renders the login view (not sport list) when auth is not-ready', async () => {
      stravaAuth.authState.mockReturnValue('not-ready');
      fixture = TestBed.createComponent(MapLibreMapComponent);
      fixture.detectChanges();
      await fixture.whenStable();

      const btn = fixture.nativeElement.querySelector('.map-strava-btn') as HTMLButtonElement;
      btn.click();
      // Let the ensureAuth promise + its .finally(checking=false) settle so the
      // spinner clears and the not-ready login view renders.
      await new Promise((r) => setTimeout(r, 0));
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.map-strava-login')).toBeTruthy();
      // Sport rows are absent in the not-ready state.
      expect(
        fixture.nativeElement.querySelectorAll('.map-layer-menu-item').length,
      ).toBe(0);
    });
  });

  describe('Strava tile error handling', () => {
    it('routes a Strava-host tile error to markNotReady, not emitBasemapLoadFailed', async () => {
      const basemapFailed = vi.fn();
      fixture = TestBed.createComponent(MapLibreMapComponent);
      fixture.componentInstance.basemapLoadFailed.subscribe(basemapFailed);
      fixture.detectChanges();
      await fixture.whenStable();

      const errorHandler = mapOnHandlers.get('error')!;
      errorHandler({
        error: {
          message: 'AJAXError: Forbidden (403): https://content-a.strava.com/identified/globalheat/all/hot/8/198/114.png?v=19',
        },
      });

      expect(stravaAuth.markNotReady).toHaveBeenCalledTimes(1);
      expect(basemapFailed).not.toHaveBeenCalled();
    });

    it('still treats a non-Strava tile error as a basemap failure', async () => {
      const basemapFailed = vi.fn();
      fixture = TestBed.createComponent(MapLibreMapComponent);
      fixture.componentInstance.basemapLoadFailed.subscribe(basemapFailed);
      fixture.detectChanges();
      await fixture.whenStable();

      const errorHandler = mapOnHandlers.get('error')!;
      errorHandler({ error: { status: 404, message: 'AJAXError: Not Found (404): https://tiles.openfreemap.org/0/0/0' } });

      expect(basemapFailed).toHaveBeenCalledTimes(1);
      expect(stravaAuth.markNotReady).not.toHaveBeenCalled();
    });

    it('shows the checking state during ensureAuth and clears it after', async () => {
      // Tie ensureAuth's resolution to a controllable promise so we can observe
      // the in-flight checking state.
      let resolveEnsure!: (v: 'ready') => void;
      stravaAuth.ensureAuth.mockReturnValue(
        new Promise<'ready'>((r) => {
          resolveEnsure = r;
        }),
      );
      fixture = TestBed.createComponent(MapLibreMapComponent);
      const instance = fixture.componentInstance as any;
      fixture.detectChanges();
      await fixture.whenStable();

      instance.toggleStravaMenu();
      expect(instance.stravaAuthChecking()).toBe(true);

      resolveEnsure('ready');
      await new Promise((r) => setTimeout(r, 0));
      expect(instance.stravaAuthChecking()).toBe(false);
    });
  });

  describe('saved-place markers', () => {
    it('creates a marker when savedPlaces input has items and showSavedPlaceMarkers is true', async () => {
      fixture = TestBed.createComponent(MapLibreMapComponent);
      fixture.componentRef.setInput('savedPlaces', [makeSavedPlace()]);
      fixture.componentRef.setInput('showSavedPlaceMarkers', true);
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((r) => setTimeout(r, 50));

      const { Marker } = await import('maplibre-gl');
      const MarkerMock = Marker as unknown as ReturnType<typeof vi.fn>;
      expect(MarkerMock).toHaveBeenCalledWith(
        expect.objectContaining({ color: '#1f6f50', draggable: true }),
      );
      const markerInstance = MarkerMock.mock.results.find((r: any) => r.type === 'return')?.value;
      expect(markerInstance).toBeDefined();
      expect(markerInstance.addTo).toHaveBeenCalled();
    });

    it('does not create markers when showSavedPlaceMarkers is false', async () => {
      fixture = TestBed.createComponent(MapLibreMapComponent);
      // The initial effect fires with default inputs (savedPlaces:[], showSavedPlaceMarkers:true),
      // so it schedules a retry but creates no markers (empty list). After setting inputs to
      // non-empty with showSavedPlaceMarkers=false, reconcile should bail out without creating.
      const { Marker } = await import('maplibre-gl');
      const MarkerMock = Marker as unknown as ReturnType<typeof vi.fn>;
      MarkerMock.mockClear();

      fixture.componentRef.setInput('savedPlaces', [makeSavedPlace()]);
      fixture.componentRef.setInput('showSavedPlaceMarkers', false);
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((r) => setTimeout(r, 150)); // let any retry timer fire

      expect(MarkerMock).not.toHaveBeenCalled();
    });

    it('focusSavedPlace flies to the place center and opens popup', async () => {
      fixture = TestBed.createComponent(MapLibreMapComponent);
      fixture.componentRef.setInput('savedPlaces', [makeSavedPlace()]);
      fixture.componentRef.setInput('showSavedPlaceMarkers', true);
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((r) => setTimeout(r, 50));

      fixture.componentInstance.focusSavedPlace(makeSavedPlace());

      expect(mapFlyTo).toHaveBeenCalledWith({ center: [19.9372, 50.0614], zoom: 13 });
    });

    it('emits markerRepositioned on dragend', async () => {
      const place = makeSavedPlace();
      const repositionSpy = vi.fn();
      fixture = TestBed.createComponent(MapLibreMapComponent);
      fixture.componentInstance.markerRepositioned.subscribe(repositionSpy);
      fixture.componentRef.setInput('savedPlaces', [place]);
      fixture.componentRef.setInput('showSavedPlaceMarkers', true);
      fixture.detectChanges();
      await fixture.whenStable();
      await new Promise((r) => setTimeout(r, 150));

      const MarkerMock = (await import('maplibre-gl')).Marker as unknown as ReturnType<
        typeof vi.fn
      >;
      // Find the most recently created marker instance
      const results = MarkerMock.mock.results.filter((r: any) => r.type === 'return');
      expect(results.length).toBeGreaterThanOrEqual(1);
      const markerInstance = results[results.length - 1].value;

      const dragendCall = markerInstance.on.mock.calls.find((c: any) => c[0] === 'dragend');
      expect(dragendCall).toBeDefined();

      markerInstance.getLngLat = vi.fn().mockReturnValue({ lat: 50.1, lng: 20.0 });
      // The dragend handler calls this.ngZone.run(...) which in tests runs synchronously.
      dragendCall[1]();
      expect(repositionSpy).toHaveBeenCalledWith({
        id: place.id,
        latitude: 50.1,
        longitude: 20.0,
      });
    });
  });
});
