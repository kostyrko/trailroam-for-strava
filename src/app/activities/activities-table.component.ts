import { MenuKeysDirective } from '../shared/menu-keys.directive';
import { Component, input, output } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { IconComponent } from '../shared/icon.component';
import { RouteSparklineComponent } from './route-sparkline.component';
import {
  computeSpeed,
  formatDate,
  formatDateShort,
  formatDistance,
  formatDuration,
  formatDurationHours,
  formatSpeed,
} from '../shared/formatters';
import { formatSportType } from '../shared/activity-category';
import { sportTypeEmoji } from '../shared/activity-display';
import type { ActivityRecord, TrailRecord } from '../storage/storage.models';
import type { DisplayGroup, SortColumn } from './activities-page.component';
import { CATEGORY_COLORS } from '../shared/filters.service';

export interface TableMenuToggle {
  event: MouseEvent;
  id: string;
}

export interface RemoveFromTrailRequest {
  activityId: string;
  trail: TrailRecord;
}

/** Presentational activities/trails table. Hosts own state, navigation, and mutations. */
@Component({
  selector: 'app-activities-table',
  imports: [MenuKeysDirective, IconComponent, RouteSparklineComponent, NgTemplateOutlet],
  templateUrl: './activities-table.component.html',
  styleUrl: './activities-table.component.scss',
})
export class ActivitiesTableComponent {
  protected readonly sortColumns: readonly SortColumn[] = [
    'date', 'name', 'source', 'status', 'type', 'distance', 'speed', 'time', 'route',
  ];
  readonly groups = input.required<readonly DisplayGroup[]>();
  readonly allPageSelected = input(false);
  readonly selectionCount = input(0);
  readonly expandedTrailIds = input<ReadonlySet<string>>(new Set());
  readonly selectedIds = input<ReadonlySet<string>>(new Set());
  readonly selectedActivityId = input<string | undefined>();
  readonly highlightActivityId = input<string | null>(null);
  readonly routesCacheFilled = input(false);
  readonly routeCoordinates = input<ReadonlyMap<string, [number, number][]>>(new Map());
  readonly openMenuId = input<string | null>(null);
  readonly menuStyle = input<Record<string, string>>({});
  readonly trailedActivityById = input<ReadonlyMap<string, TrailRecord>>(new Map());
  readonly sortColumn = input.required<SortColumn>();
  readonly sortDirection = input.required<-1 | 1>();

  readonly sort = output<SortColumn>();
  readonly toggleSelectAll = output<void>();
  readonly toggleTrail = output<string>();
  readonly selectTrail = output<TrailRecord>();
  readonly viewTrailOnMap = output<TrailRecord>();
  readonly toggleMenu = output<TableMenuToggle>();
  readonly editTrail = output<TrailRecord>();
  readonly deleteTrail = output<TrailRecord>();
  readonly selectActivity = output<ActivityRecord>();
  readonly toggleSelection = output<string>();
  readonly viewActivityOnMap = output<ActivityRecord>();
  readonly removeFromTrail = output<RemoveFromTrailRequest>();
  readonly openOnStrava = output<ActivityRecord>();
  readonly downloadGpx = output<ActivityRecord>();
  readonly editActivity = output<ActivityRecord>();
  readonly deleteActivity = output<ActivityRecord>();
  readonly retryRouteSync = output<ActivityRecord>();
  readonly dragOver = output<DragEvent>();
  readonly dragLeave = output<DragEvent>();
  readonly drop = output<DragEvent>();

  protected readonly formatDate = formatDate;
  protected readonly formatDateShort = formatDateShort;
  protected readonly formatDistance = formatDistance;
  protected readonly formatDuration = formatDuration;
  protected readonly formatDurationHours = formatDurationHours;
  protected readonly formatSpeed = formatSpeed;
  protected readonly computeSpeed = computeSpeed;
  protected readonly formatSportType = formatSportType;
  protected readonly sportTypeEmoji = sportTypeEmoji;

  protected getRouteCoords(activityId: string): [number, number][] | null {
    return this.routeCoordinates().get(activityId) ?? null;
  }

  protected sortIndicator(column: SortColumn): string {
    return this.sortColumn() !== column ? '' : this.sortDirection() === 1 ? ' ▲' : ' ▼';
  }

  protected routeStatusLabel(status: string): string {
    const labels: Record<string, string> = {
      route_synced: 'Route', no_route: 'No route', empty_route: 'Empty route',
      route_failed: 'Failed', invalid_coordinates: 'Invalid coords', skipped: 'Skipped', fetching: 'Fetching…',
    };
    return labels[status] ?? '—';
  }

  protected categoryTagBg(category: string): string {
    const color = CATEGORY_COLORS[category as keyof typeof CATEGORY_COLORS];
    return color ? `${color}22` : '#eef5f0';
  }

  protected categoryTagFg(category: string): string {
    return CATEGORY_COLORS[category as keyof typeof CATEGORY_COLORS] ?? '#314b3f';
  }

  protected emitMenu(event: MouseEvent, id: string): void {
    this.toggleMenu.emit({ event, id });
  }

}
