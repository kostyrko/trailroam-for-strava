import {
  AfterViewInit,
  Directive,
  ElementRef,
  EventEmitter,
  inject,
  Input,
  NgZone,
  OnDestroy,
  Output,
} from '@angular/core';

/**
 * Movement threshold (px) a pointer must travel before a press becomes a drag. Below this the
 * press is treated as a plain click, so interactive children (e.g. header buttons) keep working.
 */
const DRAG_THRESHOLD_PX = 4;

/** Clamped final position of the panel, in px relative to its positioning container. */
export interface DraggablePosition {
  left: number;
  top: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Makes the host element a floating, draggable window within its positioned ancestor
 * (`offsetParent` — for the Trail Creator this is the map container). The host must be positioned
 * (`absolute`/`fixed`/`relative`) so `left`/`top` updates take effect.
 *
 * - Drags start only from the optional {@link dragHandle} selector; without one the whole host is
 *   the handle. When a handle selector is configured but no element matches (e.g. a collapsed
 *   panel without a header), dragging is disabled entirely so the body stays fully interactive.
 * - Uses Pointer Events. Once the drag threshold is crossed the handle captures the pointer, so
 *   the panel keeps following the cursor even when it leaves the handle mid-drag, while a plain
 *   click on a child control (header buttons, selects) still fires normally.
 * - Movement is clamped so the panel can never leave the visible container.
 * - When {@link dragStorageKey} is set the position is restored on init and persisted on drag end;
 *   a stored position that has fallen outside the container (resize, monitor change) is pulled
 *   back inside. The container is observed so browser resizes re-clamp automatically.
 *
 * Emits {@link dragStarted}/{@link dragEnded} so hosts can disable map panning while dragging and
 * re-enable it afterwards. All position updates are written directly to the DOM outside the Angular
 * zone, so dragging never triggers change detection.
 */
@Directive({
  selector: '[appDraggable]',
  standalone: true,
})
export class DraggableDirective implements AfterViewInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly ngZone = inject(NgZone);

  /** Optional CSS selector restricting drags to a single handle inside the host. */
  @Input() dragHandle = '';

  /**
   * localStorage key used to persist the panel position. Empty disables persistence (and
   * auto-positioning — the element keeps whatever placement CSS gives it).
   */
  @Input() dragStorageKey = '';

  /** Default distance (px) from the container's right edge, used when no stored position exists. */
  @Input() dragDefaultRight = 24;

  /** Default distance (px) from the container's top edge, used when no stored position exists. */
  @Input() dragDefaultTop = 24;

  /** Emitted once a real drag begins (threshold crossed). Hosts disable map panning here. */
  @Output() readonly dragStarted = new EventEmitter<void>();

  /** Emitted when a drag ends, with the final clamped position. Hosts re-enable map panning here. */
  @Output() readonly dragEnded = new EventEmitter<DraggablePosition>();

  private activePointerId: number | null = null;
  private startX = 0;
  private startY = 0;
  private baseLeft = 0;
  private baseTop = 0;
  private dragging = false;
  private positioned = false;
  private bodyCursor = '';
  private resizeObserver: ResizeObserver | null = null;

  private readonly onHostPointerDown = (event: PointerEvent): void => this.handlePointerDown(event);
  private readonly onWindowMove = (event: PointerEvent): void => this.handlePointerMove(event);
  private readonly onWindowUp = (event: PointerEvent): void => this.handlePointerEnd(event);
  private readonly onWindowCancel = (event: PointerEvent): void => this.handlePointerEnd(event);
  private readonly onWindowResize = (): void => this.relocate();

  ngAfterViewInit(): void {
    this.host.addEventListener('pointerdown', this.onHostPointerDown);

    if (this.dragStorageKey) {
      // Keep the panel inside its (possibly smaller) container when the map area is resized, and
      // re-home the default position once the container has a size. ResizeObserver covers the
      // container (window resize, sidebar collapse/expand); a window listener is kept as a fallback
      // so a viewport resize always re-clamps.
      window.addEventListener('resize', this.onWindowResize);
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => this.relocate());
        this.resizeObserver.observe(this.host);
        const container = this.host.offsetParent;
        if (container) this.resizeObserver.observe(container);
      }
      this.relocate();
    }
  }

  ngOnDestroy(): void {
    this.host.removeEventListener('pointerdown', this.onHostPointerDown);
    window.removeEventListener('pointermove', this.onWindowMove);
    window.removeEventListener('pointerup', this.onWindowUp);
    window.removeEventListener('pointercancel', this.onWindowCancel);
    window.removeEventListener('resize', this.onWindowResize);
    this.resizeObserver?.disconnect();
    if (this.dragging) {
      // The host (MapPage) disables map panning while dragging; if the panel is torn down mid-drag
      // (e.g. Esc exits the creator), notify it so panning is restored.
      this.dragging = false;
      this.activePointerId = null;
      document.body.style.cursor = this.bodyCursor;
      this.host.classList.remove('draggable--dragging');
      this.host.style.userSelect = '';
      this.ngZone.run(() => this.dragEnded.emit(this.currentPosition()));
    }
  }

  private currentPosition(): DraggablePosition {
    return { left: this.currentLeft(), top: this.currentTop() };
  }

  // ── Pointer handling ────────────────────────────────────────────────────────────────────────

  private handlePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.activePointerId !== null) return;

    // When a handle is configured, drags may only start on it. If it is not present (e.g. the
    // panel is collapsed and has no header), dragging is disabled so the body stays interactive.
    if (this.dragHandle) {
      const handle = this.host.querySelector<HTMLElement>(this.dragHandle);
      if (!handle || !handle.contains(event.target as Node)) return;
      handle.style.touchAction = 'none';
    }

    this.activePointerId = event.pointerId;
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.baseLeft = this.currentLeft();
    this.baseTop = this.currentTop();
    this.dragging = false;

    window.addEventListener('pointermove', this.onWindowMove);
    window.addEventListener('pointerup', this.onWindowUp);
    window.addEventListener('pointercancel', this.onWindowCancel);
  }

  private handlePointerMove(event: PointerEvent): void {
    if (event.pointerId !== this.activePointerId) return;
    const dx = event.clientX - this.startX;
    const dy = event.clientY - this.startY;
    if (!this.dragging) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      this.beginDrag();
    }
    this.moveTo(this.baseLeft + dx, this.baseTop + dy);
    event.preventDefault();
  }

  private handlePointerEnd(event: PointerEvent): void {
    if (event.pointerId !== this.activePointerId) return;

    if (this.dragging) {
      const left = this.currentLeft();
      const top = this.currentTop();
      this.persistPosition(left, top);
      this.host.classList.remove('draggable--dragging');
      document.body.style.cursor = this.bodyCursor;
      this.host.style.userSelect = '';
      this.releasePointerCapture();
      this.ngZone.run(() => this.dragEnded.emit({ left, top }));
    }

    this.dragging = false;
    this.activePointerId = null;
    window.removeEventListener('pointermove', this.onWindowMove);
    window.removeEventListener('pointerup', this.onWindowUp);
    window.removeEventListener('pointercancel', this.onWindowCancel);
  }

  /** Threshold crossed: raise the window, grab the pointer and notify the host (map panning off). */
  private beginDrag(): void {
    this.dragging = true;
    this.bodyCursor = document.body.style.cursor;
    document.body.style.cursor = 'grabbing';
    this.host.style.userSelect = 'none';
    this.host.classList.add('draggable--dragging');
    this.capturePointer();
    this.ngZone.run(() => this.dragStarted.emit());
  }

  /** Applies the clamped new position relative to the drag origin. */
  private moveTo(left: number, top: number): void {
    const container = this.host.offsetParent as HTMLElement | null;
    const maxLeft = container
      ? Math.max(0, container.clientWidth - this.host.offsetWidth)
      : Infinity;
    const maxTop = container
      ? Math.max(0, container.clientHeight - this.host.offsetHeight)
      : Infinity;
    this.applyPosition(clamp(left, 0, maxLeft), clamp(top, 0, maxTop));
  }

  // ── Positioning / persistence ───────────────────────────────────────────────────────────────

  /**
   * Initial placement (restored or default) or, once placed, a corrective clamp after the container
   * resizes. Only runs when persistence is enabled; otherwise the element keeps its CSS placement.
   */
  private relocate(): void {
    if (this.dragging) return;
    if (!this.dragStorageKey) return;
    const container = this.host.offsetParent as HTMLElement | null;
    if (!container || container.clientWidth <= 0) return; // not laid out yet; observer retries

    const maxLeft = Math.max(0, container.clientWidth - this.host.offsetWidth);
    const maxTop = Math.max(0, container.clientHeight - this.host.offsetHeight);

    if (!this.positioned) {
      const stored = this.readStoredPosition();
      let left = stored?.left;
      let top = stored?.top;
      if (left === undefined || top === undefined) {
        left = Math.max(0, container.clientWidth - this.host.offsetWidth - this.dragDefaultRight);
        top = this.dragDefaultTop;
      }
      // A stored position may fall outside the current container (resize / monitor change); pull it
      // back to the nearest valid position exactly like a resize would.
      this.applyPosition(clamp(left, 0, maxLeft), clamp(top, 0, maxTop));
      this.positioned = true;
    } else {
      // Preserve the user's chosen position, but pull it back if it now falls outside the container.
      const nextLeft = clamp(this.currentLeft(), 0, maxLeft);
      const nextTop = clamp(this.currentTop(), 0, maxTop);
      if (nextLeft !== this.currentLeft() || nextTop !== this.currentTop()) {
        this.applyPosition(nextLeft, nextTop);
      }
    }
  }

  private applyPosition(left: number, top: number): void {
    this.host.style.left = `${Math.round(left)}px`;
    this.host.style.top = `${Math.round(top)}px`;
    this.host.style.right = 'auto';
    this.host.style.bottom = 'auto';
  }

  /** Current rendered left, converting from the bounding rect when no explicit pixel value is set. */
  private currentLeft(): number {
    const raw = parseFloat(this.host.style.left);
    if (!Number.isNaN(raw)) return raw;
    const rect = this.host.getBoundingClientRect();
    const parent = this.host.offsetParent as HTMLElement | null;
    return Math.round(rect.left - (parent?.getBoundingClientRect().left ?? 0));
  }

  /** Current rendered top, converting from the bounding rect when no explicit pixel value is set. */
  private currentTop(): number {
    const raw = parseFloat(this.host.style.top);
    if (!Number.isNaN(raw)) return raw;
    const rect = this.host.getBoundingClientRect();
    const parent = this.host.offsetParent as HTMLElement | null;
    return Math.round(rect.top - (parent?.getBoundingClientRect().top ?? 0));
  }

  private readStoredPosition(): { left: number; top: number } | null {
    try {
      const raw = window.localStorage.getItem(this.dragStorageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { left?: unknown; top?: unknown };
      if (
        typeof parsed.left !== 'number' ||
        !Number.isFinite(parsed.left) ||
        typeof parsed.top !== 'number' ||
        !Number.isFinite(parsed.top)
      ) {
        return null;
      }
      return { left: parsed.left, top: parsed.top };
    } catch {
      return null;
    }
  }

  private persistPosition(left: number, top: number): void {
    if (!this.dragStorageKey) return;
    try {
      window.localStorage.setItem(this.dragStorageKey, JSON.stringify({ left, top }));
    } catch {
      // localStorage can throw (private mode, quota); persistence is best-effort.
    }
  }

  // ── Pointer capture ─────────────────────────────────────────────────────────────────────────

  /** The handle owns pointer capture so moves keep arriving even when the cursor leaves it. */
  private capturePointer(): void {
    try {
      const handle = this.dragHandle
        ? (this.host.querySelector<HTMLElement>(this.dragHandle) ?? this.host)
        : this.host;
      if (this.activePointerId !== null && typeof handle.setPointerCapture === 'function') {
        handle.setPointerCapture(this.activePointerId);
      }
    } catch {
      // Pointer capture is an enhancement; ignore environments that do not support it.
    }
  }

  private releasePointerCapture(): void {
    try {
      const handle = this.dragHandle
        ? (this.host.querySelector<HTMLElement>(this.dragHandle) ?? this.host)
        : this.host;
      if (
        this.activePointerId !== null &&
        typeof handle.releasePointerCapture === 'function' &&
        typeof handle.hasPointerCapture === 'function' &&
        handle.hasPointerCapture(this.activePointerId)
      ) {
        handle.releasePointerCapture(this.activePointerId);
      }
    } catch {
      // no-op
    }
  }
}
