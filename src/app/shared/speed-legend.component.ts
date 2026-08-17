import { Component, input, computed, ChangeDetectionStrategy } from '@angular/core';

/**
 * "Slower → Faster" route speed-colour legend with a fixed 5-stop gradient.
 *
 * Used by the activity/trail detail mini-maps and the logbook trail detail. The {@link classPrefix}
 * input controls the emitted wrapper/gradient class names (e.g. "tdp-" or "") so each adopting
 * component's existing SCSS keeps matching, and the SVG gradient id is unique per instance to avoid
 * `<linearGradient id>` collisions when several legends render on the same page.
 */
@Component({
  selector: 'app-speed-legend',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div [class]="wrapperClass()" aria-label="Route speed legend">
      <span>Slower</span>
      <svg [class]="gradientClass()" width="80" height="8" aria-hidden="true">
        <defs>
          <linearGradient [attr.id]="gradientId" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="#3b82c4" />
            <stop offset="25%" stop-color="#78c679" />
            <stop offset="50%" stop-color="#1f6f50" />
            <stop offset="75%" stop-color="#d9a23d" />
            <stop offset="100%" stop-color="#b8433a" />
          </linearGradient>
        </defs>
        <rect width="80" height="8" rx="4" [attr.fill]="'url(#' + gradientId + ')'" />
      </svg>
      <span>Faster</span>
    </div>
  `,
})
export class SpeedLegendComponent {
  /** Prefix for the wrapper/gradient class names. Defaults to the trail-detail-panel convention. */
  readonly classPrefix = input<string>('tdp-');

  /** Unique SVG gradient id for this instance. */
  readonly gradientId = `speed-grad-${nextId()}`;

  readonly wrapperClass = computed(() => `${this.classPrefix()}speed-legend`);
  readonly gradientClass = computed(() => `${this.classPrefix()}legend-gradient`);
}

let counter = 0;
function nextId(): number {
  counter += 1;
  return counter;
}
