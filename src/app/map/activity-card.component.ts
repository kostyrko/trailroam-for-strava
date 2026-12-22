import { Component, input, output } from '@angular/core';
import { ElevationProfileComponent } from './elevation-profile.component';
import { IconComponent } from '../shared/icon.component';
import { OverflowMenuDirective } from '../shared/overflow-menu.directive';
import { type MapRouteFeature } from './mock-routes';
import { type RouteGeometryRecord } from '../storage/storage.models';
import { formatSportType } from '../shared/activity-category';
import { sportTypeEmojiFromString } from '../shared/activity-display';
import { formatDistance, formatDuration, formatDate, formatElevation } from '../shared/formatters';
import { StatTileComponent } from '../shared/stat-tile.component';

@Component({
  selector: 'app-activity-card',
  imports: [ElevationProfileComponent, IconComponent, OverflowMenuDirective, StatTileComponent],
  templateUrl: './activity-card.component.html',
  styleUrl: './activity-card.component.scss',
})
export class ActivityCardComponent {
  readonly route = input.required<MapRouteFeature>();
  readonly geometry = input<RouteGeometryRecord | null>(null);

  readonly close = output<void>();
  readonly viewDetails = output<MapRouteFeature>();
  readonly downloadGpx = output<MapRouteFeature>();
  readonly openStrava = output<MapRouteFeature>();
  readonly rename = output<MapRouteFeature>();
  /** Emitted for planned routes so the host can open the node editor. */
  readonly editRoute = output<MapRouteFeature>();
  readonly elevationHover = output<{ lng: number; lat: number } | null>();

  protected readonly formatSportType = formatSportType;
  protected readonly sportTypeEmoji = sportTypeEmojiFromString;
  protected readonly formatDistance = formatDistance;
  protected readonly formatDuration = formatDuration;
  protected readonly formatDate = formatDate;
  protected readonly formatElevation = formatElevation;

  protected onDownloadGpx(menu: OverflowMenuDirective): void {
    menu.close();
    this.downloadGpx.emit(this.route());
  }

  protected onOpenStrava(menu: OverflowMenuDirective): void {
    menu.close();
    this.openStrava.emit(this.route());
  }

  protected onEditRoute(menu: OverflowMenuDirective): void {
    menu.close();
    this.editRoute.emit(this.route());
  }

  protected onRename(): void {
    this.rename.emit(this.route());
  }
}
