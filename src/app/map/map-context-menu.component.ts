import { Component, ElementRef, afterNextRender, computed, inject, input, output } from '@angular/core';
import { IconComponent } from '../shared/icon.component';

/** At least as large as the open menu. */
const MENU_WIDTH = 190;
const MENU_HEIGHT = 90;

/**
 * A lightweight custom context menu for the map. Renders a small popup near the
 * pointer position with actions like "Add place". Closes on action, click-outside,
 * or Escape — the parent is responsible for all of those triggers.
 */
@Component({
  selector: 'app-map-context-menu',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './map-context-menu.component.html',
  styleUrl: './map-context-menu.component.scss',
})
export class MapContextMenuComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  /** Horizontal pixel position (relative to the viewport). */
  readonly x = input.required<number>();
  /** Vertical pixel position (relative to the viewport). */
  readonly y = input.required<number>();

  /** Near the right or bottom edge the menu moves back into the window. */
  protected readonly left = computed(() => Math.min(this.x(), window.innerWidth - MENU_WIDTH - 8));
  protected readonly top = computed(() => Math.min(this.y(), window.innerHeight - MENU_HEIGHT - 8));

  constructor() {
    afterNextRender(() => this.items()[0]?.focus({ preventScroll: true }));
  }

  /** Emitted when the user clicks "Add place". */
  readonly addPlace = output<void>();

  /** False while planning a route, when the map is taken up by the drawing. */
  readonly canShowVisits = input(true);
  /** Emitted when the user asks which activities passed this spot. */
  readonly showVisits = output<void>();

  protected onKey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = this.items();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    items[(items.indexOf(event.target as HTMLElement) + step + items.length) % items.length]?.focus();
  }

  private items(): HTMLElement[] {
    return Array.from(this.host.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  }
}
