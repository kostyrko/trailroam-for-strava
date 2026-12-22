import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PlannedRouteCardComponent } from './planned-route-card.component';
import type { PlannedRouteRecord } from '../storage/storage.models';

function makeRoute(overrides: Partial<PlannedRouteRecord> = {}): PlannedRouteRecord {
  const now = '2026-01-15T10:00:00.000Z';
  return {
    id: 'planned:abc',
    name: 'Morning Loop',
    coordinates: [
      [19.9, 50.05],
      [19.91, 50.06],
    ],
    sportType: 'Ride',
    activityCategory: 'ride',
    distanceMeters: 1234.5,
    pointCount: 2,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('PlannedRouteCardComponent', () => {
  let fixture: ComponentFixture<PlannedRouteCardComponent>;
  let component: PlannedRouteCardComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PlannedRouteCardComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(PlannedRouteCardComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('route', makeRoute());
    fixture.detectChanges();
  });

  it('renders the route name, sport type, date, distance, and point count', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Morning Loop');
    expect(text).toContain('Ride');
    expect(text).toMatch(/1\.23\s*km/);
    expect(text).toContain('2');
  });

  it('shows a "Planned" badge to distinguish from real activities', () => {
    expect((fixture.nativeElement as HTMLElement).textContent).toMatch(/planned/i);
  });

  describe('actions', () => {
    function exportButton(): HTMLButtonElement {
      const buttons = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
      );
      return buttons.find((b) => /export gpx/i.test(b.textContent ?? ''))!;
    }

    function openMenu(): void {
      const trigger = (fixture.nativeElement as HTMLElement).querySelector(
        '.planned-card-menu-trigger',
      ) as HTMLButtonElement;
      trigger.click();
      fixture.detectChanges();
    }

    function menuItem(label: RegExp): HTMLButtonElement {
      return Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
          '.planned-card-dropdown-item',
        ),
      ).find((b) => label.test(b.textContent ?? ''))!;
    }

    it('emits downloadGpx with the route when Export GPX is clicked', () => {
      const spy = vi.spyOn(component.downloadGpx, 'emit');

      exportButton().click();

      expect(spy).toHaveBeenCalledOnce();
      expect(spy.mock.calls[0][0].id).toBe('planned:abc');
    });

    it('emits delete with the route when the visible Delete button is clicked', () => {
      const spy = vi.spyOn(component.delete, 'emit');

      const deleteBtn = Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
      ).find((b) => /delete/i.test(b.textContent ?? ''))!;
      deleteBtn.click();

      expect(spy).toHaveBeenCalledOnce();
      expect(spy.mock.calls[0][0].id).toBe('planned:abc');
    });

    it('emits edit (the v2.1 stub) when Edit is clicked', () => {
      const spy = vi.spyOn(component.edit, 'emit');

      openMenu();
      menuItem(/edit/i).click();

      expect(spy).toHaveBeenCalledOnce();
    });

    it('emits close when the close button is clicked', () => {
      const spy = vi.spyOn(component.close, 'emit');

      (
        (fixture.nativeElement as HTMLElement).querySelector(
          '.planned-card-icon-btn',
        ) as HTMLButtonElement
      ).click();

      expect(spy).toHaveBeenCalledOnce();
    });
  });
});
