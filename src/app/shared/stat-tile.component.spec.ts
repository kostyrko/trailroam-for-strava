import { ComponentFixture, TestBed } from '@angular/core/testing';
import { StatTileComponent } from './stat-tile.component';

describe('StatTileComponent', () => {
  let fixture: ComponentFixture<StatTileComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [StatTileComponent] });
    fixture = TestBed.createComponent(StatTileComponent);
    fixture.componentRef.setInput('value', '12.3 km');
    fixture.componentRef.setInput('label', 'Distance');
  });

  it('renders its value and label with the caller-supplied classes', () => {
    fixture.componentRef.setInput('valueClass', 'metric-value');
    fixture.componentRef.setInput('labelClass', 'metric-label');
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.metric-value')?.textContent).toContain('12.3 km');
    expect(fixture.nativeElement.querySelector('.value.metric-value')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.label.metric-label')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.metric-label')?.textContent).toContain('Distance');
  });
});
