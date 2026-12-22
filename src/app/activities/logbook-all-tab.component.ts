import { ListboxTriggerDirective } from '../shared/listbox-trigger.directive';
import { Component, input, output } from '@angular/core';
import { IconComponent } from '../shared/icon.component';
import { formatDateShort, formatDistance, formatDuration } from '../shared/formatters';
import { sportTypeEmoji } from '../shared/activity-display';
import type { ActivityRecord, SavedPlaceRecord } from '../storage/storage.models';
import type { AllLogbookRow } from './activities-page.component';

/** Presentational merged Activities/Places tab. */
@Component({
  selector: 'app-logbook-all-tab',
  imports: [ListboxTriggerDirective, IconComponent],
  templateUrl: './logbook-all-tab.component.html',
  styleUrl: './logbook-tabs.scss',
})
export class LogbookAllTabComponent {
  readonly rows = input.required<readonly AllLogbookRow[]>();
  readonly totalRowCount = input(0);
  readonly sortColumn = input<'date' | 'name'>('date');
  readonly sortDirection = input<-1 | 1>(-1);
  readonly currentPage = input(1);
  readonly totalPages = input(1);
  readonly pageNumbers = input<readonly (number | string)[]>([]);
  readonly pageSize = input(25);
  readonly pageSizeMenuOpen = input(false);
  readonly pageSizeOptions = input<readonly number[]>([]);

  readonly sort = output<'date' | 'name'>();
  readonly selectActivity = output<ActivityRecord>();
  readonly viewActivityOnMap = output<ActivityRecord>();
  readonly selectPlace = output<SavedPlaceRecord>();
  readonly pageChange = output<number>();
  readonly pageSizeChange = output<number>();
  readonly pageSizeMenuToggle = output<void>();
  readonly pageSizeMenuClose = output<void>();

  protected readonly formatDateShort = formatDateShort;
  protected readonly formatDistance = formatDistance;
  protected readonly formatDuration = formatDuration;
  protected readonly sportTypeEmoji = sportTypeEmoji;

  protected sortIndicator(column: 'date' | 'name'): string {
    return this.sortColumn() !== column ? '' : this.sortDirection() === 1 ? ' ▲' : ' ▼';
  }
}
