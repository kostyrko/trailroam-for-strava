import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SpeedLegendComponent } from './speed-legend.component';

describe('SpeedLegendComponent', () => {
  let fixture: ComponentFixture<SpeedLegendComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [SpeedLegendComponent] });
    fixture = TestBed.createComponent(SpeedLegendComponent);
    fixture.detectChanges();
  });

  it('renders the Slower/Faster labels and the gradient rect', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Slower');
    expect(text).toContain('Faster');
    const rect = fixture.nativeElement.querySelector('rect') as SVGRectElement;
    expect(rect).toBeTruthy();
    expect(rect.getAttribute('fill')).toMatch(/^url\(#speed-grad-\d+\)$/);
  });

  it('uses the default tdp- class prefix', () => {
    const wrapper = fixture.nativeElement.querySelector('.tdp-speed-legend');
    expect(wrapper).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.tdp-legend-gradient')).toBeTruthy();
  });

  it('honours a custom class prefix', () => {
    fixture.componentRef.setInput('classPrefix', '');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.tdp-speed-legend')).toBeFalsy();
    const wrapper = fixture.nativeElement.firstChild as HTMLElement;
    expect(wrapper.className).toBe('speed-legend');
    expect(fixture.nativeElement.querySelector('.legend-gradient')).toBeTruthy();
  });

  it('produces a unique gradient id per instance', () => {
    const second = TestBed.createComponent(SpeedLegendComponent);
    second.detectChanges();
    const idA = (fixture.nativeElement.querySelector('linearGradient') as Element).getAttribute('id');
    const idB = (second.nativeElement.querySelector('linearGradient') as Element).getAttribute('id');
    expect(idA).not.toBe(idB);
  });
});
