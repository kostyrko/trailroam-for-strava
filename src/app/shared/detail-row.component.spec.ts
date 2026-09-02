import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DetailRowComponent } from './detail-row.component';

describe('DetailRowComponent', () => {
  let fixture: ComponentFixture<DetailRowComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [DetailRowComponent] });
    fixture = TestBed.createComponent(DetailRowComponent);
    fixture.componentRef.setInput('icon', 'gauge');
    fixture.componentRef.setInput('label', 'Max Speed');
    fixture.componentRef.setInput('value', '32.1 km/h');
    fixture.detectChanges();
  });

  it('renders the supplied icon, label, and value', () => {
    expect(fixture.nativeElement.querySelector('.detail-label')?.textContent).toContain('Max Speed');
    expect(fixture.nativeElement.querySelector('.detail-value')?.textContent).toContain('32.1 km/h');
    expect(fixture.nativeElement.querySelector('.detail-icon app-icon')).toBeTruthy();
  });
});
