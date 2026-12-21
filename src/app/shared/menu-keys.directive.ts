import { Directive, ElementRef, inject } from '@angular/core';

/** A menu wrapper contains its toggle button followed by the open menu. */
@Directive({
  selector: '[appMenuKeys]',
  host: { '(keydown)': 'onKey($event)' },
})
export class MenuKeysDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  onKey(event: KeyboardEvent): void {
    const trigger = this.host.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]');
    const menu = this.host.querySelector<HTMLElement>('[role="menu"]');
    if (!trigger || !menu) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      trigger.click();
      trigger.focus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:enabled'),
    );
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const current = items.findIndex((item) => item === event.target);
    const backwards = event.key === 'ArrowUp';
    if (event.key === 'Home' || event.key === 'End' || current < 0) {
      items[backwards || event.key === 'End' ? items.length - 1 : 0].focus();
    } else {
      items[(current + (backwards ? -1 : 1) + items.length) % items.length].focus();
    }
  }
}
