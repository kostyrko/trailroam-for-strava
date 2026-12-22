import { TestBed } from '@angular/core/testing';
import { ActivitiesTableComponent } from './activities-table.component';
import type { ActivityRecord } from '../storage/storage.models';
import type { DisplayGroup } from './activities-page.component';

const activity: ActivityRecord = {
  id: 'strava:1', provider: 'strava', providerActivityId: '1', name: 'Morning ride',
  sportType: 'Ride', activityCategory: 'ride', startDate: '2026-05-01T08:00:00Z',
  distanceMeters: 1000, movingTimeSeconds: 300, totalElevationGainMeters: 0,
  hasRoute: true, routeSyncStatus: 'route_synced', importedAt: '2026-05-01T08:00:00Z',
  updatedAt: '2026-05-01T08:00:00Z',
};

describe('ActivitiesTableComponent', () => {
  it('renders a supplied row and emits selection intent', () => {
    TestBed.configureTestingModule({ imports: [ActivitiesTableComponent] });
    const fixture = TestBed.createComponent(ActivitiesTableComponent);
    fixture.componentRef.setInput('groups', [{ kind: 'single', activity }] satisfies DisplayGroup[]);
    fixture.componentRef.setInput('sortColumn', 'date');
    fixture.componentRef.setInput('sortDirection', -1);
    const selected = vi.fn();
    fixture.componentInstance.selectActivity.subscribe(selected);

    fixture.detectChanges();
    const table = fixture.nativeElement.querySelector('table');
    expect(getComputedStyle(table).borderCollapse).toBe('collapse');
    (fixture.nativeElement.querySelector('.activity-row') as HTMLTableRowElement).click();

    expect(fixture.nativeElement.textContent).toContain('Morning ride');
    expect(selected).toHaveBeenCalledWith(activity);
  });

  it('shows a track indicator in place of the map action and keeps the menu available', () => {
    const fixture = TestBed.createComponent(ActivitiesTableComponent);
    const workout = { ...activity, hasRoute: false, routeSyncStatus: 'no_route' } as const;
    fixture.componentRef.setInput('groups', [{ kind: 'single', activity: workout }] satisfies DisplayGroup[]);
    fixture.componentRef.setInput('sortColumn', 'date');
    fixture.componentRef.setInput('sortDirection', -1);
    fixture.detectChanges();

    const actions: HTMLElement = fixture.nativeElement.querySelector('.activity-actions-cell');
    expect(actions.querySelector('[aria-label="No recorded track"] svg path')).toBeTruthy();
    expect(actions.querySelector('.map-nav-btn')).toBeNull();
    expect(actions.querySelector('button[aria-label="More actions"]')).toBeTruthy();
  });
});
