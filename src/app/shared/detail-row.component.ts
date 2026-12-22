import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { IconComponent } from './icon.component';

/** Presentational icon/label/value row for activity detail cards. */
@Component({
  selector: 'app-detail-row',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="detail-icon" aria-hidden="true">
      <app-icon [name]="icon()" [size]="16" strokeWidth="2" />
    </span>
    <span class="detail-label">{{ label() }}</span>
    <span class="detail-spacer"></span>
    <span class="detail-value">{{ value() }}</span>
  `,
})
export class DetailRowComponent {
  readonly icon = input.required<string>();
  readonly label = input.required<string>();
  readonly value = input.required<string>();
}
