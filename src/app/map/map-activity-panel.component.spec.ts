import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { OverlayContainer } from '@angular/cdk/overlay';
import { MapActivityPanelComponent, type SidebarTrailItem } from './map-activity-panel.component';
import { matchesMapSource } from './map-source-filter';
import type { MapRouteFeature } from './mock-routes';

/** Builds a `MapRouteFeature` for a planned route (as synthesised by the map page). */
function plannedRoute(): MapRouteFeature {
  return {
    activityId: 'planned:abc',
    name: 'Morning Loop',
    activity: {
      id: 'planned:abc',
      provider: 'local',
      providerActivityId: 'planned:abc',
      name: 'Morning Loop',
      sportType: 'Ride',
      activityCategory: 'ride',
      startDate: '2026-01-15T10:00:00.000Z',
      distanceMeters: 1234,
      movingTimeSeconds: 3600,
      activityStatus: 'planned',
      hasRoute: true,
      routeSyncStatus: 'route_synced',
      importedAt: '2026-01-15T10:00:00.000Z',
      updatedAt: '2026-01-15T10:00:00.000Z',
    } as unknown as MapRouteFeature['activity'],
    route: {} as MapRouteFeature['route'],
    coordinates: [],
  } as MapRouteFeature;
}

/** Builds a `MapRouteFeature` for a normal Strava activity. */
function stravaRoute(): MapRouteFeature {
  return {
    activityId: 'strava:1',
    name: 'Ride home',
    activity: {
      id: 'strava:1',
      provider: 'strava',
      providerActivityId: '1',
      name: 'Ride home',
      sportType: 'Ride',
      activityCategory: 'ride',
      startDate: '2026-01-10T10:00:00.000Z',
      distanceMeters: 5000,
      movingTimeSeconds: 1200,
      activityStatus: 'completed',
      hasRoute: true,
      routeSyncStatus: 'route_synced',
      importedAt: '2026-01-10T10:00:00.000Z',
      updatedAt: '2026-01-10T10:00:00.000Z',
    } as unknown as MapRouteFeature['activity'],
    route: {} as MapRouteFeature['route'],
    coordinates: [],
  } as MapRouteFeature;
}

describe('matchesMapSource', () => {
  it('draws trail members only for All or selections including Trail', () => {
    const route = plannedRoute();
    expect(matchesMapSource(route, new Set(), true)).toBe(true);
    expect(matchesMapSource(route, new Set(['planned']), true)).toBe(false);
    expect(matchesMapSource(route, new Set(['trail']), true)).toBe(true);
    expect(matchesMapSource(route, new Set(['trail']), false)).toBe(false);
  });
});

describe('MapActivityPanelComponent', () => {
  let fixture: ComponentFixture<MapActivityPanelComponent>;
  let component: MapActivityPanelComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [MapActivityPanelComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(MapActivityPanelComponent);
    component = fixture.componentInstance;
  });

  function render(routes: MapRouteFeature[]): void {
    fixture.componentRef.setInput('routes', routes);
    fixture.detectChanges();
  }

  function setTrail(): void {
    const first = stravaRoute();
    first.coordinates = [[12, 50]];
    const second = plannedRoute();
    second.coordinates = [[17, 52]];
    const firstDate = first.activity.startDate;
    const lastDate = second.activity.startDate;
    fixture.componentRef.setInput('trails', [
      {
        trail: {
          id: 'trail:1',
          name: 'Two rides',
          activityIds: [first.activityId, second.activityId],
          createdAt: lastDate,
          updatedAt: lastDate,
        },
        memberActivities: [first, second],
        totalDistanceMeters: 6234,
        totalMovingSeconds: 4800,
        firstDate,
        lastDate,
      },
    ] satisfies SidebarTrailItem[]);
  }

  it('filters trails separately from standalone sources and supports combined selections', () => {
    setTrail();
    render([plannedRoute(), stravaRoute()]);
    const select = (label: string) => {
      const buttons = fixture.debugElement.queryAll(By.css('.panel-source-chip'));
      buttons.find((b) => b.nativeElement.textContent.includes(label))!.nativeElement.click();
      fixture.detectChanges();
    };
    const names = () =>
      fixture.debugElement
        .queryAll(By.css('.panel-item-name'))
        .map((item) => item.nativeElement.textContent.trim());

    select('Planned');
    expect(names()).toEqual(['Morning Loop']);
    select('Trail');
    expect(names()).toEqual(['Morning Loop', 'Two rides']);
    select('Planned');
    expect(names()).toEqual(['Two rides']);
    select('All');
    expect(names()).toHaveLength(3);
  });

  it('shows a trail only when a member is in view while Visible on map is enabled', () => {
    setTrail();
    render([]);
    const toggle = fixture.nativeElement.querySelector('.panel-visibility-toggle input');
    const trail = () => fixture.nativeElement.querySelector('app-trail-list-item');

    toggle.click();
    fixture.detectChanges();
    expect(trail()).toBeTruthy(); // Bounds are not available yet.

    fixture.componentRef.setInput('viewBounds', [
      [16, 51],
      [18, 53],
    ]);
    fixture.detectChanges();
    expect(trail()).toBeTruthy();

    fixture.componentRef.setInput('viewBounds', [
      [14, 51],
      [15, 52],
    ]);
    fixture.detectChanges();
    expect(trail()).toBeNull();

    toggle.click();
    fixture.detectChanges();
    expect(trail()).toBeTruthy();
  });

  it('renders a more-actions menu only for planned routes', () => {
    render([stravaRoute(), plannedRoute()]);

    const items = fixture.debugElement.queryAll(By.css('.panel-item'));
    const menuTriggers = fixture.debugElement.queryAll(By.css('.panel-item-menu-trigger'));

    expect(items.length).toBe(2);
    expect(menuTriggers.length).toBe(1);
  });

  it('emits deleteRoute with the route when Delete is chosen from the menu', () => {
    const deleteSpy = vi.spyOn(component.deleteRoute, 'emit');
    const selectSpy = vi.spyOn(component.selectRoute, 'emit');
    render([plannedRoute()]);

    const trigger = fixture.debugElement.query(By.css('.panel-item-menu-trigger'))
      .nativeElement as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();

    // The dropdown renders through the CDK overlay (attached to the global overlay container) so
    // it is never clipped by the scrollable list.
    const overlayContainer = TestBed.inject(OverlayContainer);
    const container = overlayContainer.getContainerElement();
    const deleteItem = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => /delete/i.test(b.textContent ?? ''),
    )!;
    deleteItem.click();

    expect(deleteSpy).toHaveBeenCalledOnce();
    expect((deleteSpy.mock.calls[0][0] as MapRouteFeature).activityId).toBe('planned:abc');
    expect(selectSpy).not.toHaveBeenCalled();
  });

  it('emits editRoute with the route when Edit route is chosen from the menu', () => {
    const editSpy = vi.spyOn(component.editRoute, 'emit');
    const selectSpy = vi.spyOn(component.selectRoute, 'emit');
    render([plannedRoute()]);

    const trigger = fixture.debugElement.query(By.css('.panel-item-menu-trigger'))
      .nativeElement as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();

    const overlayContainer = TestBed.inject(OverlayContainer);
    const container = overlayContainer.getContainerElement();
    const editItem = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      /edit route/i.test(b.textContent ?? ''),
    )!;
    editItem.click();

    expect(editSpy).toHaveBeenCalledOnce();
    expect((editSpy.mock.calls[0][0] as MapRouteFeature).activityId).toBe('planned:abc');
    expect(selectSpy).not.toHaveBeenCalled();
  });

  it('shows the date for normal activities (no actions menu)', () => {
    render([stravaRoute()]);

    const dates = fixture.debugElement.queryAll(By.css('.panel-item-date'));
    const menuTriggers = fixture.debugElement.queryAll(By.css('.panel-item-menu-trigger'));

    expect(dates.length).toBe(1);
    expect(menuTriggers.length).toBe(0);
  });
});
