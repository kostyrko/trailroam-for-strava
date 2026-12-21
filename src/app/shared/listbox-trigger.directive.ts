import { Directive, ElementRef, inject, input, output, signal } from '@angular/core';

let nextListbox = 0;

/** The trigger keeps focus so the existing blur-to-close behaviour also works with keys. */
@Directive({
  selector: '[appListboxTrigger]',
  exportAs: 'appListboxTrigger',
  host: {
    role: 'combobox',
    'aria-haspopup': 'listbox',
    '[attr.aria-expanded]': 'expanded()',
    '[attr.aria-controls]': 'expanded() ? id : null',
    '[attr.aria-activedescendant]': 'expanded() ? activeId() : null',
    '(click)': 'activeId.set(null)',
    '(keydown)': 'onKey($event)',
  },
})
export class ListboxTriggerDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly expanded = input.required<boolean>({ alias: 'appListboxTrigger' });
  readonly closeListbox = output<void>();
  readonly id = 'listbox-' + nextListbox++;
  readonly activeId = signal<string | null>(null);

  onKey(event: KeyboardEvent): void {
    const key = event.key;
    if (key === 'Escape' && this.expanded()) {
      event.stopPropagation();
      this.closeListbox.emit();
      return;
    }
    const choose = key === 'Enter' || key === ' ';
    if (!choose && !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    if (!this.expanded()) {
      this.activeId.set(null);
      this.host.click();
      return;
    }

    const options = Array.from(this.host.querySelectorAll<HTMLElement>('[role="option"]'));
    if (!options.length) return;
    const active = options.findIndex((item) => item.classList.contains('keyboard-active'));
    const selected = options.findIndex((item) => item.classList.contains('active'));
    const current = active >= 0 ? active : Math.max(0, selected);
    if (choose) {
      options[current].click();
      return;
    }
    const direction = key === 'ArrowUp' ? -1 : 1;
    const index =
      key === 'Home'
        ? 0
        : key === 'End'
          ? options.length - 1
          : (current + direction + options.length) % options.length;
    options[active]?.classList.remove('keyboard-active');
    const option = options[index];
    option.id = this.id + '-' + index;
    option.classList.add('keyboard-active');
    this.activeId.set(option.id);
    option.scrollIntoView({ block: 'nearest' });
  }
}
