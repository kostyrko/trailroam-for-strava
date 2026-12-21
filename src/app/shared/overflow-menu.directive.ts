import { MenuKeysDirective } from './menu-keys.directive';
import {
  Directive,
  signal,
  output,
  inject,
  ElementRef,
  DestroyRef,
} from '@angular/core';

/**
 * Open/close state for an overflow ("more actions") menu with outside-click dismissal.
 *
 * Attach to the element that wraps both the trigger button and the dropdown. The directive owns
 * the {@link menuOpen} signal and a document-level capture-phase click listener that closes the
 * menu when a click lands outside the host element.
 *
 * Bind the trigger's `(click)` to {@link toggle}; read {@link menuOpen} in an `@if` to show the
 * dropdown. Call {@link close} after a menu item fires its action.
 *
 * ```html
 * <div class="my-menu" appOverflowMenu #m="appOverflowMenu">
 *   <button (click)="m.toggle($event)">⋯</button>
 *   @if (m.menuOpen()) { <ul>…</ul> }
 * </div>
 * ```
 *
 * For a per-row menu, apply the directive to each row's wrapper.
 */
@Directive({
  selector: '[appOverflowMenu]',
  standalone: true,
  hostDirectives: [MenuKeysDirective],
  exportAs: 'appOverflowMenu',
})
export class OverflowMenuDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroyRef = inject(DestroyRef);

  /** Whether the menu is currently open. */
  readonly menuOpen = signal(false);

  /** Emitted when the menu closes (outside click or explicit {@link close}). */
  readonly closed = output<void>();

  constructor() {
    globalThis.addEventListener('click', this.onDocumentClick, true);
    this.destroyRef.onDestroy(() =>
      globalThis.removeEventListener('click', this.onDocumentClick, true),
    );
  }

  /** Toggle the menu. Bind to the trigger's `(click)`; stops propagation so the document capture
   *  listener does not immediately re-close the menu. */
  toggle(event: MouseEvent): void {
    event.stopPropagation();
    this.menuOpen.update((v) => !v);
  }

  /** Close the menu and emit {@link closed}. Call after a menu item action. */
  close(): void {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    this.closed.emit();
  }

  private readonly onDocumentClick = (event: MouseEvent): void => {
    if (!this.menuOpen()) return;
    const target = event.target as Node | null;
    if (target && this.host.contains(target)) return;
    this.menuOpen.set(false);
    this.closed.emit();
  };
}
