import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { MarkedTrailCardComponent } from './marked-trail-card.component';
import type { MarkedTrail } from './trail-packs';

const bronka: MarkedTrail = {
  i: 1, c: 'green', name: 'Droga Bronka Czecha', km: 14.9, up: 880, down: 510, min: 350, back: 325, prof: [1049, 667, 1421], t: [],
};
const border: MarkedTrail = { i: 2, c: 'green', name: '<img src=x>', km: 107, t: [] };

describe('MarkedTrailCardComponent', () => {
  function setup(trails = [bronka, border]) {
    const fixture = TestBed.createComponent(MarkedTrailCardComponent);
    fixture.componentRef.setInput('trails', trails);
    fixture.componentRef.setInput('selectedId', trails[0].i);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const button = (text: string) =>
      Array.from(element.querySelectorAll('button')).find(({ textContent }) => textContent!.includes(text))!;
    return { fixture, element, button };
  }

  it('offers the other trails of the path, with names as plain text', () => {
    const { fixture, element, button } = setup();
    const select = vi.fn();
    fixture.componentInstance.selectTrail.subscribe(select);
    expect(element.querySelector('h2')!.textContent).toBe('Droga Bronka Czecha');
    expect(element.querySelector('img')).toBeNull();
    button('<img src=x>').click();
    expect(select).toHaveBeenCalledWith(2);
  });

  it('turns the numbers and the profile round, and starts from the lower end for the next trail', () => {
    const { fixture, element, button } = setup();
    expect(element.textContent).toContain('From the lower end, 1049 m');
    button('Show way back').click();
    fixture.detectChanges();
    expect(element.textContent).toContain('From the higher end, 1421 m');
    expect(element.textContent).toContain('5 h 25 min');
    fixture.componentRef.setInput('trails', [{ ...bronka, i: 3 }]);
    fixture.componentRef.setInput('selectedId', 3);
    fixture.detectChanges();
    expect(element.textContent).toContain('From the lower end');
  });

  it('shows progress once it is known', () => {
    const { fixture, element } = setup();
    expect(element.querySelector('[role="status"]')!.textContent).toContain('Checking');
    fixture.componentRef.setInput('progress', { text: '32% done', detail: '4.7 km in 2 activities', share: 0.32 });
    fixture.detectChanges();
    expect(element.querySelector('[role="status"]')!.textContent).toContain('32% done');
    expect(element.querySelector<HTMLElement>('.trail-card__bar div')!.style.width).toBe('32%');
  });

  it('closes on Escape, unless something above it used the key', () => {
    const { fixture } = setup();
    const close = vi.fn();
    fixture.componentInstance.close.subscribe(close);
    const used = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    used.preventDefault();
    document.dispatchEvent(used);
    expect(close).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).toHaveBeenCalledOnce();
  });
});
