import { Component, ElementRef, computed, inject, input, linkedSignal, output, viewChild } from '@angular/core';
import { IconComponent } from '../shared/icon.component';
import { StatTileComponent } from '../shared/stat-tile.component';
import { ElevationProfileComponent } from './elevation-profile.component';
import { trailFacts, trailName, trailStats } from './marked-trail-details';
import type { ProgressSummary } from './marked-trail-progress';
import { trailMarkUrl } from './trail-mark';
import type { MarkedTrail } from './trail-packs';

/** Details of a clicked marked trail. Docked beside the map, so that the trail itself stays in sight. */
@Component({
  selector: 'app-marked-trail-card',
  imports: [ElevationProfileComponent, IconComponent, StatTileComponent],
  templateUrl: './marked-trail-card.component.html',
  styleUrl: './marked-trail-card.component.scss',
  host: { '(document:keydown.escape)': 'onEscape($event)' },
})
export class MarkedTrailCardComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly title = viewChild.required<ElementRef<HTMLElement>>('title');

  /** The trails that share the clicked path. */
  readonly trails = input.required<MarkedTrail[]>();
  readonly selectedId = input.required<number>();
  /** Null while the trail is compared with the user's activities. */
  readonly progress = input<ProgressSummary | null>(null);

  readonly selectTrail = output<number>();
  readonly showWhole = output<void>();
  readonly close = output<void>();

  protected readonly trail = computed(() => this.trails().find(({ i }) => i === this.selectedId()) ?? this.trails()[0]);
  protected readonly others = computed(() => this.trails().filter((trail) => trail !== this.trail()));
  /** Trails start at their lower end. */
  protected readonly back = linkedSignal({ source: this.trail, computation: () => false });
  protected readonly stats = computed(() => trailStats(this.trail(), this.back()));
  protected readonly facts = computed(() => trailFacts(this.trail()));
  protected readonly profile = computed(() => {
    const { prof } = this.trail();
    if (!prof || prof.length < 3) return null;
    return this.back() ? [...prof].reverse() : prof;
  });
  protected readonly meters = computed(() => (this.trail().km ?? 0) * 1000);

  protected readonly name = trailName;
  protected readonly markUrl = trailMarkUrl;

  protected open(trail: MarkedTrail): void {
    this.selectTrail.emit(trail.i);
    // The pressed button goes away, so the focus moves to what it opened.
    this.title().nativeElement.focus();
    this.host.querySelector('.trail-card__body')!.scrollTop = 0;
  }

  protected onEscape(event: Event): void {
    // Dialogs and menus above the map close first.
    if (!event.defaultPrevented && !document.querySelector('.cdk-overlay-container [role="dialog"]')) this.close.emit();
  }
}
