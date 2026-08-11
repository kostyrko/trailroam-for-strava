import { Component, input, output, signal, DestroyRef, inject } from '@angular/core';
import { IconComponent } from '../shared/icon.component';
import type { PlannedRouteRecord } from '../storage/storage.models';
import { formatSportType } from '../shared/activity-category';
import { sportTypeEmojiFromString } from '../shared/activity-display';
import { formatDistance, formatDate } from '../shared/formatters';

/**
 * Compact read-only card shown over the map when a saved planned route is selected. Mirrors the
 * shape of {@link ActivityCardComponent} but tailored to planned routes: no Strava link, no
 * elevation profile (planned routes have no DEM elevation in MVP), and a Delete action.
 *
 * The "Edit" action is a stub for v2.1 — see `docs/v2.0.0-trail-creator-plan.md` roadmap.
 */
@Component({
  selector: 'app-planned-route-card',
  imports: [IconComponent],
  templateUrl: './planned-route-card.component.html',
  styleUrl: './planned-route-card.component.scss',
})
export class PlannedRouteCardComponent {
  readonly route = input.required<PlannedRouteRecord>();

  readonly close = output<void>();
  readonly downloadGpx = output<PlannedRouteRecord>();
  readonly delete = output<PlannedRouteRecord>();
  /** Stub for v2.1 — emits when the user clicks Edit so the host can show a "coming soon" notice. */
  readonly edit = output<PlannedRouteRecord>();

  protected readonly menuOpen = signal(false);

  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    globalThis.addEventListener('click', this.closeMenuOnOutsideClick);
    this.destroyRef.onDestroy(() =>
      globalThis.removeEventListener('click', this.closeMenuOnOutsideClick),
    );
  }

  private readonly closeMenuOnOutsideClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;
    if (!target?.closest('.planned-card-menu') && !target?.closest('.planned-card-dropdown')) {
      this.menuOpen.set(false);
    }
  };

  protected readonly formatSportType = formatSportType;
  protected readonly sportTypeEmojiFromString = sportTypeEmojiFromString;
  protected readonly formatDistance = formatDistance;
  protected readonly formatDate = formatDate;

  protected toggleMenu(event: MouseEvent): void {
    event.stopPropagation();
    this.menuOpen.update((v) => !v);
  }

  protected onDownloadGpx(event: MouseEvent): void {
    event.stopPropagation();
    this.menuOpen.set(false);
    this.downloadGpx.emit(this.route());
  }

  protected onDelete(event: MouseEvent): void {
    event.stopPropagation();
    this.menuOpen.set(false);
    this.delete.emit(this.route());
  }

  protected onEdit(event: MouseEvent): void {
    event.stopPropagation();
    this.menuOpen.set(false);
    this.edit.emit(this.route());
  }
}
