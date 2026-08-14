import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { OverlayContainer } from '@angular/cdk/overlay';
import { MapActivityPanelComponent } from './map-activity-panel.component';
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
