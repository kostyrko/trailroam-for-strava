import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { DraggableDirective } from './draggable.directive';

@Component({
  standalone: true,
  imports: [DraggableDirective],
  template: `<div appDraggable class="target"></div>`,
})
class TestHostComponent {}

function dispatchPointer(target: EventTarget, type: string, init: PointerEventInit = {}): void {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, ...init }));
}

/** A minimal DOMRect-shaped stub (only the fields the directive reads). */
function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('DraggableDirective', () => {
  let fixture: ComponentFixture<TestHostComponent>;
  let host: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TestHostComponent],
    }).compileComponents();
    fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    host = fixture.debugElement.query(By.directive(DraggableDirective))
      .nativeElement as HTMLElement;
  });

  it('leaves the element in place for a plain click (no movement)', () => {
    dispatchPointer(host, 'pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    dispatchPointer(window, 'pointerup', { pointerId: 1 });

    expect(host.style.left).toBe('');
    expect(host.style.top).toBe('');
    expect(host.classList.contains('draggable--dragging')).toBe(false);
  });

  it('ignores non-primary pointer buttons', () => {
    dispatchPointer(host, 'pointerdown', { button: 2, pointerId: 1, clientX: 10, clientY: 10 });
    dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 60, clientY: 30 });
    dispatchPointer(window, 'pointerup', { pointerId: 1 });

    expect(host.style.left).toBe('');
    expect(host.style.top).toBe('');
  });

  it('moves the element by the pointer delta and toggles the dragging class', () => {
    Object.defineProperty(host, 'getBoundingClientRect', { value: () => rect(100, 50, 200, 40) });
    Object.defineProperty(host, 'offsetWidth', { value: 200 });
    Object.defineProperty(host, 'offsetHeight', { value: 40 });

    dispatchPointer(host, 'pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 60, clientY: 30 });

    // Converted from the rendered rect to explicit pixels, then shifted by the pointer delta.
    expect(host.classList.contains('draggable--dragging')).toBe(true);
    expect(host.style.left).toBe('150px'); // 100 + (60 - 10)
    expect(host.style.top).toBe('70px'); // 50 + (30 - 10)

    dispatchPointer(window, 'pointerup', { pointerId: 1 });
    expect(host.classList.contains('draggable--dragging')).toBe(false);
  });

  it('clamps the element inside its offset parent', () => {
    const parent = document.createElement('div');
    Object.defineProperty(parent, 'clientWidth', { value: 250 });
    Object.defineProperty(parent, 'clientHeight', { value: 80 });
    Object.defineProperty(host, 'offsetParent', { value: parent });
    Object.defineProperty(host, 'getBoundingClientRect', { value: () => rect(0, 0, 200, 40) });
    Object.defineProperty(host, 'offsetWidth', { value: 200 });
    Object.defineProperty(host, 'offsetHeight', { value: 40 });

    dispatchPointer(host, 'pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    // Drag far beyond the parent bounds — the position must stop at the parent's edges.
    dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 500, clientY: 500 });

    expect(host.style.left).toBe('50px'); // parent width 250 - host width 200
    expect(host.style.top).toBe('40px'); // parent height 80 - host height 40
  });
});
