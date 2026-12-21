import { TestBed } from '@angular/core/testing';
import { LogbookAllTabComponent } from './logbook-all-tab.component';

describe('LogbookAllTabComponent', () => {
  it('selects either row for details and only requests the map from the map button', () => {
    const fixture = TestBed.createComponent(LogbookAllTabComponent);
    const select = vi.fn();
    fixture.componentInstance.selectActivity.subscribe(select);
    const viewMap = vi.fn();
    fixture.componentInstance.viewActivityOnMap.subscribe(viewMap);
    const ride = { id: '1', name: 'Ride', startDate: '2026-05-01', sportType: 'Ride', hasRoute: true };
    const workout = { ...ride, id: '2', name: 'Workout', hasRoute: false };
    fixture.componentRef.setInput('rows', [
      { kind: 'activity', activity: workout },
      { kind: 'activity', activity: ride },
    ]);
    fixture.componentRef.setInput('totalRowCount', 2);
    fixture.detectChanges();

    const table: HTMLElement = fixture.nativeElement;
    const [withoutTrack, withTrack] = table.querySelectorAll<HTMLElement>('tbody tr');
    expect(withoutTrack.querySelector('button')).toBeNull();
    const indicator = withoutTrack.querySelector<HTMLElement>('[aria-label="No recorded track"]')!;
    expect(indicator.querySelector('svg path')).toBeTruthy();
    withoutTrack.click();
    expect(select).toHaveBeenCalledExactlyOnceWith(workout);
    withTrack.click();
    expect(select).toHaveBeenNthCalledWith(2, ride);
    expect(viewMap).not.toHaveBeenCalled();

    withTrack.querySelector<HTMLButtonElement>('button[aria-label="View Ride on map"]')!.click();
    expect(viewMap).toHaveBeenCalledExactlyOnceWith(ride);
    expect(select).toHaveBeenCalledTimes(2);
  });
});
