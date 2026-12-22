import { TestBed } from '@angular/core/testing';
import { LogbookPlacesTabComponent } from './logbook-places-tab.component';
import { LogbookAllTabComponent } from './logbook-all-tab.component';
import type { SavedPlaceRecord } from '../storage/storage.models';

const place: SavedPlaceRecord = {
  id: 'place:1', name: 'Main Square', notes: '', latitude: 50.06, longitude: 19.94,
  createdAt: '2026-05-01T08:00:00Z', updatedAt: '2026-05-01T08:00:00Z',
};

describe('Logbook tab components', () => {
  it('renders a place and emits selection intent', () => {
    TestBed.configureTestingModule({ imports: [LogbookPlacesTabComponent] });
    const fixture = TestBed.createComponent(LogbookPlacesTabComponent);
    fixture.componentRef.setInput('places', [place]);
    fixture.componentRef.setInput('totalPlaceCount', 1);
    const selected = vi.fn();
    fixture.componentInstance.selectPlace.subscribe(selected);
    fixture.detectChanges();
    const table = fixture.nativeElement.querySelector('table');
    expect(getComputedStyle(table).borderCollapse).toBe('collapse');

    (fixture.nativeElement.querySelector('.logbook-place-row') as HTMLTableRowElement).click();
    expect(fixture.nativeElement.textContent).toContain('Main Square');
    expect(selected).toHaveBeenCalledWith(place);
  });

  it('renders a merged activity row', () => {
    TestBed.configureTestingModule({ imports: [LogbookAllTabComponent] });
    const fixture = TestBed.createComponent(LogbookAllTabComponent);
    fixture.componentRef.setInput('rows', [{
      kind: 'place', place, ts: new Date(place.createdAt).getTime(),
    }]);
    fixture.componentRef.setInput('totalRowCount', 1);
    fixture.detectChanges();
    const table = fixture.nativeElement.querySelector('table');
    expect(getComputedStyle(table).borderCollapse).toBe('collapse');

    expect(fixture.nativeElement.querySelector('.logbook-all-row--place')).toBeTruthy();
  });
});
