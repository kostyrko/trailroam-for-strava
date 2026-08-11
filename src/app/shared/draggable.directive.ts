import { Directive, ElementRef, HostListener, inject } from '@angular/core';

/**
 * Movement threshold (px) a pointer must travel before a press becomes a drag. Below this the
 * press is treated as a plain click, so interactive children (e.g. toolbar buttons) keep working.
 */
const DRAG_THRESHOLD_PX = 4;

/**
 * Makes the host element draggable by click-and-drag within its positioned ancestor
 * (`offsetParent`). The host must be positioned (`absolute`/`fixed`/`relative`) so `left`/`top`
 * updates take effect.
 *
 * On the first real drag the element's placement is converted from any transform/edge-based CSS
 * (e.g. `left: 50%; transform: translateX(-50%); bottom: 16px`) into explicit pixel `left`/`top`,
 * then each pointer move repositions it, clamped to the offset parent so it cannot be dragged out
 * of its container. Pointer capture is not used and a drag threshold is enforced, so plain clicks
 * on child controls (buttons, selects) still fire normally.
 */
@Directive({
  selector: '[appDraggable]',
  standalone: true,
})
export class DraggableDirective {
  private readonly host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  private activePointerId: number | null = null;
  private startX = 0;
  private startY = 0;
  private originLeft = 0;
  private originTop = 0;
  private dragging = false;

  @HostListener('pointerdown', ['$event'])
  onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.activePointerId !== null) return;
    this.activePointerId = event.pointerId;
    this.startX = event.clientX;
    this.startY = event.clientY;
    window.addEventListener('pointermove', this.onWindowPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerUp);
  }

  private readonly onWindowPointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    const dx = event.clientX - this.startX;
    const dy = event.clientY - this.startY;
    if (!this.dragging) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      this.beginDrag();
    }
    this.moveTo(this.originLeft + dx, this.originTop + dy);
    event.preventDefault();
  };

  private readonly onWindowPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.finishDrag();
  };

  /**
   * Converts the current rendered placement to explicit pixel `left`/`top` and records the drag
   * origin. Called once, when the pointer has moved past the click threshold.
   */
  private beginDrag(): void {
    const rect = this.host.getBoundingClientRect();
    const parent = this.host.offsetParent as HTMLElement | null;
    const parentRect = parent?.getBoundingClientRect();

    this.host.style.bottom = 'auto';
    this.host.style.transform = '';
    this.host.style.left = `${Math.round(rect.left - (parentRect?.left ?? 0))}px`;
    this.host.style.top = `${Math.round(rect.top - (parentRect?.top ?? 0))}px`;

    this.originLeft = parseFloat(this.host.style.left) || 0;
    this.originTop = parseFloat(this.host.style.top) || 0;
    this.dragging = true;
    this.host.classList.add('draggable--dragging');
  }

  /** Applies the clamped new position relative to the drag origin. */
  private moveTo(left: number, top: number): void {
    const parent = this.host.offsetParent as HTMLElement | null;
    const maxLeft = parent ? Math.max(0, parent.clientWidth - this.host.offsetWidth) : Infinity;
    const maxTop = parent ? Math.max(0, parent.clientHeight - this.host.offsetHeight) : Infinity;

    this.host.style.left = `${clamp(left, 0, maxLeft)}px`;
    this.host.style.top = `${clamp(top, 0, maxTop)}px`;
  }

  private finishDrag(): void {
    this.activePointerId = null;
    if (this.dragging) {
      this.dragging = false;
      this.host.classList.remove('draggable--dragging');
    }
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerUp);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
