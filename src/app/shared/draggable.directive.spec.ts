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

@Component({
  standalone: true,
  imports: [DraggableDirective],
  template: `
    <div appDraggable dragHandle=".drag-handle" class="target">
      <div class="drag-handle">Handle</div>
      <button type="button" class="body-btn">Body</button>
    </div>
  `,
})
class HandleHostComponent {}

@Component({
  standalone: true,
  imports: [DraggableDirective],
  template: `<div appDraggable dragHandle=".missing-handle" class="target"></div>`,
})
class MissingHandleHostComponent {}

@Component({
  standalone: true,
  imports: [DraggableDirective],
  template: `<div appDraggable dragStorageKey="test.drag" class="target"></div>`,
})
class StorageHostComponent {}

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

/** Mocks the layout surface the directive reads so tests do not depend on real layout. */
function mockLayout(
  host: HTMLElement,
  container: HTMLElement,
  containerSize: { width: number; height: number },
  hostSize: { width: number; height: number },
): void {
  Object.defineProperty(host, 'offsetParent', { value: container });
  Object.defineProperty(host, 'offsetWidth', { value: hostSize.width });
  Object.defineProperty(host, 'offsetHeight', { value: hostSize.height });
  Object.defineProperty(container, 'clientWidth', { value: containerSize.width });
  Object.defineProperty(container, 'clientHeight', { value: containerSize.height });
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

describe('DraggableDirective floating panel', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('starts dragging only from the configured handle, leaving the body interactive', () => {
    TestBed.configureTestingModule({ imports: [HandleHostComponent] });
    const fixture = TestBed.createComponent(HandleHostComponent);
    fixture.detectChanges();
    const host = fixture.debugElement.query(By.directive(DraggableDirective))
      .nativeElement as HTMLElement;
    const handle = host.querySelector('.drag-handle') as HTMLElement;
    const body = host.querySelector('.body-btn') as HTMLElement;

    // Dragging from the body must not move the panel (the button stays clickable).
    dispatchPointer(body, 'pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 60, clientY: 40 });
    expect(host.classList.contains('draggable--dragging')).toBe(false);
    expect(host.style.left).toBe('');
    dispatchPointer(window, 'pointerup', { pointerId: 1 });

    // Dragging from the handle moves the panel.
    dispatchPointer(handle, 'pointerdown', { button: 0, pointerId: 2, clientX: 0, clientY: 0 });
    dispatchPointer(window, 'pointermove', { pointerId: 2, clientX: 60, clientY: 40 });
    expect(host.classList.contains('draggable--dragging')).toBe(true);
    expect(host.style.left).toBe('60px');
    dispatchPointer(window, 'pointerup', { pointerId: 2 });
  });

  it('disables dragging entirely when the configured handle is absent (e.g. collapsed)', () => {
    TestBed.configureTestingModule({ imports: [MissingHandleHostComponent] });
    const fixture = TestBed.createComponent(MissingHandleHostComponent);
    fixture.detectChanges();
    const host = fixture.debugElement.query(By.directive(DraggableDirective))
      .nativeElement as HTMLElement;

    dispatchPointer(host, 'pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 60, clientY: 40 });
    dispatchPointer(window, 'pointerup', { pointerId: 1 });

    expect(host.classList.contains('draggable--dragging')).toBe(false);
    expect(host.style.left).toBe('');
  });

  it('emits dragStarted when the threshold is crossed and dragEnded on release', () => {
    TestBed.configureTestingModule({ imports: [TestHostComponent] });
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    const host = fixture.debugElement.query(By.directive(DraggableDirective))
      .nativeElement as HTMLElement;
    const directive = fixture.debugElement
      .query(By.directive(DraggableDirective))
      .injector.get(DraggableDirective);
    const started = vi.fn();
    const ended = vi.fn();
    directive.dragStarted.subscribe(started);
    directive.dragEnded.subscribe(ended);

    dispatchPointer(host, 'pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 50, clientY: 20 });
    expect(started).toHaveBeenCalledTimes(1);
    expect(host.classList.contains('draggable--dragging')).toBe(true);

    dispatchPointer(window, 'pointerup', { pointerId: 1 });
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledWith({ left: 50, top: 20 });
    expect(host.classList.contains('draggable--dragging')).toBe(false);
  });

  it('does not emit dragStarted for a plain click', () => {
    TestBed.configureTestingModule({ imports: [TestHostComponent] });
    const fixture = TestBed.createComponent(TestHostComponent);
    fixture.detectChanges();
    const host = fixture.debugElement.query(By.directive(DraggableDirective))
      .nativeElement as HTMLElement;
    const directive = fixture.debugElement
      .query(By.directive(DraggableDirective))
      .injector.get(DraggableDirective);
    const started = vi.fn();
    directive.dragStarted.subscribe(started);

    dispatchPointer(host, 'pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    dispatchPointer(window, 'pointerup', { pointerId: 1 });
    expect(started).not.toHaveBeenCalled();
  });

  it('persists the final clamped position to localStorage when the drag ends', () => {
    TestBed.configureTestingModule({ imports: [StorageHostComponent] });
    const fixture = TestBed.createComponent(StorageHostComponent);
    fixture.detectChanges();
    const host = fixture.debugElement.query(By.directive(DraggableDirective))
      .nativeElement as HTMLElement;
    Object.defineProperty(host, 'offsetWidth', { value: 200 });
    Object.defineProperty(host, 'offsetHeight', { value: 100 });

    dispatchPointer(host, 'pointerdown', { button: 0, pointerId: 1, clientX: 0, clientY: 0 });
    dispatchPointer(window, 'pointermove', { pointerId: 1, clientX: 60, clientY: 40 });
    dispatchPointer(window, 'pointerup', { pointerId: 1 });

    expect(JSON.parse(window.localStorage.getItem('test.drag')!)).toEqual({ left: 60, top: 40 });
  });

  it('restores a stored position and clamps it back inside the container on init', () => {
    // Simulate a position saved on a bigger display (or before a resize/monitor change).
    window.localStorage.setItem('test.drag', JSON.stringify({ left: 5000, top: 999 }));

    TestBed.configureTestingModule({ imports: [StorageHostComponent] });
    const fixture = TestBed.createComponent(StorageHostComponent);
    fixture.detectChanges();
    const host = fixture.debugElement.query(By.directive(DraggableDirective))
      .nativeElement as HTMLElement;

    const container = document.createElement('div');
    mockLayout(host, container, { width: 500, height: 400 }, { width: 200, height: 100 });

    // Re-clamp (as a resize or the container observer would) now that layout is measurable.
    window.dispatchEvent(new Event('resize'));

    expect(host.style.left).toBe('300px'); // clamp(5000, 0, 500 - 200)
    expect(host.style.top).toBe('300px'); // clamp(999, 0, 400 - 100)
  });

  it('uses the configured default position when nothing is stored', () => {
    window.localStorage.removeItem('test.drag');

    TestBed.configureTestingModule({ imports: [StorageHostComponent] });
    const fixture = TestBed.createComponent(StorageHostComponent);
    fixture.detectChanges();
    const host = fixture.debugElement.query(By.directive(DraggableDirective))
      .nativeElement as HTMLElement;

    const container = document.createElement('div');
    mockLayout(host, container, { width: 500, height: 400 }, { width: 200, height: 100 });

    window.dispatchEvent(new Event('resize'));

    // Default: 24px from the right edge (500 - 200 - 24 = 276) and 24px from the top.
    expect(host.style.left).toBe('276px');
    expect(host.style.top).toBe('24px');
  });
});
