import { TestBed } from '@angular/core/testing';
import type { MapRouteFeature } from './mock-routes';
import { VisitsCardComponent } from './visits-card.component';

const visit = (id: string, startDate: string) =>
  ({ activityId: id, activity: { id, name: `Ride ${id}`, sportType: 'Ride', startDate, distanceMeters: 12000 } }) as MapRouteFeature;

function create(visits: MapRouteFeature[], placeName?: string) {
  const fixture = TestBed.createComponent(VisitsCardComponent);
  fixture.componentRef.setInput('search', { longitude: 19, latitude: 50, radiusMeters: 50, placeName });
  fixture.componentRef.setInput('visits', visits);
  fixture.detectChanges();
  return fixture;
}

describe('VisitsCardComponent', () => {
  it('counts the visits and opens the chosen one', () => {
    const visits = [visit('2', '2026-05-02T08:00:00Z'), visit('1', '2024-03-01T08:00:00Z')];
    const fixture = create(visits, 'Old mill');
    const chosen = vi.fn();
    fixture.componentInstance.selectVisit.subscribe(chosen);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Old mill');
    expect(text).toContain('2 times');
    expect(text).toMatch(/First on .*2024.*last on .*2026/);
    fixture.nativeElement.querySelectorAll('.visits-card__item')[1].click();
    expect(chosen).toHaveBeenCalledWith(visits[1]);
  });

  it('says so when nothing passed the spot', () => {
    expect(create([]).nativeElement.textContent).toContain('None of your recorded activities passed within 50 m');
  });
});
