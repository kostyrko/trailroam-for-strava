import { injectDialogDismissal } from '../shared/dialog-dismissal';
import { Component, Inject, computed, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { FormsModule } from '@angular/forms';
import type { ActivityRecord, TrailRecord } from '../storage/storage.models';
import { sportTypeEmoji } from '../shared/activity-display';
import { mapSportTypeToCategory } from '../shared/activity-category';
import { CATEGORY_COLORS } from '../shared/filters.service';
import { formatDistance, formatDuration, formatDate, formatDateShort } from '../shared/formatters';

export interface CreateTrailDialogData {
  /** Activities initially selected for the trail (chronologically sorted). */
  activities: ActivityRecord[];
  /** All activities available for adding more (optional — omit to disable "Add more"). */
  allActivities?: ActivityRecord[];
  suggestedName: string;
  /** When set, the dialog runs in edit mode for an existing trail. */
  trail?: TrailRecord;
}

export interface CreateTrailDialogResult {
  name: string;
  /** The filtered list of activity IDs after the user has added/removed. */
  activityIds: string[];
  /** Present when editing an existing trail. */
  trailId?: string;
}

function categoryColor(cat: string): string {
  return CATEGORY_COLORS[cat as keyof typeof CATEGORY_COLORS] ?? '#63746a';
}

@Component({
  selector: 'app-create-trail-dialog',
  standalone: true,
  imports: [MatDialogModule, FormsModule],
  templateUrl: './create-trail-dialog.component.html',
  styleUrl: './create-trail-dialog.component.scss',
})
export class CreateTrailDialog {
  protected name: string;
  protected readonly activities = signal<ActivityRecord[]>([]);
  protected readonly pickerOpen = signal(false);
  protected readonly pickerQuery = signal('');

  protected readonly sportTypeEmoji = sportTypeEmoji;
  protected readonly formatDate = formatDate;
  protected readonly formatDateShort = formatDateShort;
  protected readonly formatDistance = formatDistance;
  protected readonly formatDuration = formatDuration;

  protected readonly totalDistance = computed(() =>
    this.activities().reduce((s, a) => s + (a.distanceMeters ?? 0), 0),
  );
  protected readonly totalDuration = computed(() =>
    this.activities().reduce((s, a) => s + (a.movingTimeSeconds ?? 0), 0),
  );

  /** Activities from the full list that are not yet selected, filtered by search query. */
  protected readonly availableActivities = computed(() => {
    const all = this.data.allActivities ?? [];
    const selectedIds = new Set(this.activities().map((a) => a.id));
    const q = this.pickerQuery().toLowerCase().trim();
    return all.filter((a) => {
      if (selectedIds.has(a.id)) return false;
      if (q && !a.name.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  protected readonly dismiss = injectDialogDismissal(() =>
    this.name !== this.data.suggestedName ||
    this.activities().length !== this.data.activities.length ||
    this.activities().some((activity, i) => activity.id !== this.data.activities[i]?.id),
  );

  constructor(
    @Inject(MAT_DIALOG_DATA) protected readonly data: CreateTrailDialogData,
    private readonly dialogRef: MatDialogRef<CreateTrailDialog, CreateTrailDialogResult>,
  ) {
    this.name = data.suggestedName;
    this.activities.set([...data.activities]);
  }

  protected catBg(a: ActivityRecord): string {
    const cat = mapSportTypeToCategory(a.sportType);
    return categoryColor(cat) + '20'; // 12% opacity
  }
  protected catFg(a: ActivityRecord): string {
    const cat = mapSportTypeToCategory(a.sportType);
    return categoryColor(cat);
  }

  protected onRemoveActivity(activityId: string): void {
    this.activities.update((list) => list.filter((a) => a.id !== activityId));
  }

  protected onAddActivity(activity: ActivityRecord): void {
    this.activities.update((list) => [...list, activity]);
    // Keep the picker open so the user can add more
  }

  protected onSave(): void {
    const trimmed = this.name.trim();
    if (!trimmed || this.activities().length < 2) return;
    this.dialogRef.close({
      name: trimmed,
      activityIds: this.activities().map((a) => a.id),
      trailId: this.data.trail?.id,
    });
  }

}
