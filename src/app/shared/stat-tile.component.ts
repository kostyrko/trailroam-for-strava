import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Presentational value/label tile whose caller retains ownership of layout classes. */
@Component({
  selector: 'app-stat-tile',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './stat-tile.component.scss',
  template: `
    <span class="value" [class]="valueClass()">{{ value() }}{{ unit() ? ' ' + unit() : '' }}</span>
    <span class="label" [class]="labelClass()">{{ label() }}</span>
  `,
})
export class StatTileComponent {
  readonly value = input.required<string>();
  readonly label = input.required<string>();
  readonly unit = input<string>();
  /** Allows an adopter to retain its existing stylesheet contract during migration. */
  readonly valueClass = input('stat-tile__value');
  /** Allows an adopter to retain its existing stylesheet contract during migration. */
  readonly labelClass = input('stat-tile__label');
}
