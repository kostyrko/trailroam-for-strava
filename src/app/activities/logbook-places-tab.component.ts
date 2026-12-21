import { MenuKeysDirective } from '../shared/menu-keys.directive';
import { ListboxTriggerDirective } from '../shared/listbox-trigger.directive';
import { Component, input, output } from '@angular/core';
import { IconComponent } from '../shared/icon.component';
import { formatDateShort } from '../shared/formatters';
import type { SavedPlaceRecord } from '../storage/storage.models';

export interface PlaceMenuToggle { event: MouseEvent; id: string; }

/** Presentational Places tab; the Logbook page owns persistence and navigation. */
@Component({
  selector: 'app-logbook-places-tab',
  imports: [MenuKeysDirective, ListboxTriggerDirective, IconComponent],
  templateUrl: './logbook-places-tab.component.html',
  styleUrl: './logbook-tabs.scss',
})
export class LogbookPlacesTabComponent {
  readonly places = input.required<readonly SavedPlaceRecord[]>();
  readonly totalPlaceCount = input(0);
  readonly searchQuery = input('');
  readonly sortColumn = input<'date' | 'name'>('date');
  readonly sortDirection = input<-1 | 1>(-1);
  readonly openMenuId = input<string | null>(null);
  readonly menuStyle = input<Record<string, string>>({});
  readonly currentPage = input(1);
  readonly totalPages = input(1);
  readonly pageNumbers = input<readonly (number | string)[]>([]);
  readonly pageSize = input(25);
  readonly pageSizeMenuOpen = input(false);
  readonly pageSizeOptions = input<readonly number[]>([]);

  readonly searchChange = output<string>();
  readonly sort = output<'date' | 'name'>();
  readonly selectPlace = output<SavedPlaceRecord>();
  readonly toggleMenu = output<PlaceMenuToggle>();
  readonly editPlace = output<SavedPlaceRecord>();
  readonly removePlace = output<SavedPlaceRecord>();
  readonly pageChange = output<number>();
  readonly pageSizeChange = output<number>();
  readonly pageSizeMenuToggle = output<void>();
  readonly pageSizeMenuClose = output<void>();

  protected readonly formatDateShort = formatDateShort;

  protected sortIndicator(column: 'date' | 'name'): string {
    return this.sortColumn() !== column ? '' : this.sortDirection() === 1 ? ' ▲' : ' ▼';
  }
}
