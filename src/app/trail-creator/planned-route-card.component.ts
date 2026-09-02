import { Component, input, output } from '@angular/core';
import { IconComponent } from '../shared/icon.component';
import { OverflowMenuDirective } from '../shared/overflow-menu.directive';
import type { PlannedRouteRecord } from '../storage/storage.models';
import { formatSportType } from '../shared/activity-category';
import { sportTypeEmojiFromString } from '../shared/activity-display';
import { formatDistance, formatDate } from '../shared/formatters';
import { StatTileComponent } from '../shared/stat-tile.component';

/**
 * Compact read-only card shown over the map when a saved planned route is selected. Mirrors the
 * shape of {@link ActivityCardComponent} but tailored to planned routes: no Strava link, no
 * elevation profile (planned routes have no DEM elevation in MVP), and a Delete action.
 *
 * The "Edit" action is a stub for v2.1 — see `docs/v2.0.0-trail-creator-plan.md` roadmap.
 */
@Component({
  selector: 'app-planned-route-card',
  imports: [IconComponent, OverflowMenuDirective, StatTileComponent],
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

  protected readonly formatSportType = formatSportType;
  protected readonly sportTypeEmojiFromString = sportTypeEmojiFromString;
  protected readonly formatDistance = formatDistance;
  protected readonly formatDate = formatDate;

  protected onDownloadGpx(): void {
    this.downloadGpx.emit(this.route());
  }

  protected onDelete(): void {
    this.delete.emit(this.route());
  }

  protected onEdit(menu: OverflowMenuDirective): void {
    menu.close();
    this.edit.emit(this.route());
  }
}
