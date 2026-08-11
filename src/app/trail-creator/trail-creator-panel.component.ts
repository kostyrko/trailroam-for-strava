import { Component, Input, Output, EventEmitter, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IconComponent } from '../shared/icon.component';
import {
  formatSportType,
  SPORT_TYPES,
} from '../shared/activity-category';
import { sportTypeEmojiFromString } from '../shared/activity-display';
import { formatDistance, formatDateInput } from '../shared/formatters';

/** Result emitted when the user confirms the form. Mirrors SavePlannedRouteInput on the service. */
export interface TrailCreatorPanelResult {
  name: string;
  sportType: string;
  date: string;
}

const MAX_NAME_LENGTH = 50;

/**
 * Presentational Trail Creator side panel. Shows live route stats (distance, point count) and
 * the save form (name, sport type, planned date). All state flows in through inputs; the form
 * result flows out via {@link saveRequested} when the user confirms.
 *
 * Owns only local UI-only state (name input, sport select, date, error message) — no services,
 * repositories, or controllers. See AGENTS.md "Angular Component Rules".
 */
@Component({
  selector: 'app-trail-creator-panel',
  standalone: true,
  imports: [FormsModule, IconComponent],
  templateUrl: './trail-creator-panel.component.html',
  styleUrl: './trail-creator-panel.component.scss',
})
export class TrailCreatorPanelComponent {
  /** Live route distance in metres. */
  @Input() distanceMeters = 0;

  /** Live point count for the in-progress geometry. */
  @Input() pointCount = 0;

  /** Whether the user has drawn anything yet (drives the empty-state copy). */
  @Input() isDirty = false;

  /** Whether the current geometry is long enough to save (≥ 2 points). */
  @Input() canSave = false;

  /**
   * Emitted when the user clicks the panel's Save button and the form is valid. The host is
   * responsible for calling TrailCreatorService.save with the result.
   */
  @Output() saveRequested = new EventEmitter<TrailCreatorPanelResult>();

  protected readonly MAX_NAME_LENGTH = MAX_NAME_LENGTH;
  protected readonly SPORT_TYPES = SPORT_TYPES;
  protected readonly formatDistance = formatDistance;
  protected readonly formatDateInput = formatDateInput;
  protected readonly formatSportType = formatSportType;
  protected readonly sportTypeEmojiFromString = sportTypeEmojiFromString;

  protected readonly name = signal<string>('');
  protected readonly sportType = signal<string>('Ride');
  /** Planned date as `yyyy-MM-dd`; defaults to today. */
  protected readonly date = signal<string>(formatDateInput(new Date().toISOString()) ?? '');
  protected readonly error = signal<string | null>(null);

  /** Whether the form is valid AND the geometry is savable. Plain getter — `canSave` is an
   *  `@Input` (not a signal), so a `computed()` would not re-evaluate when it changes. */
  protected get canSubmit(): boolean {
    return this.canSave && this.name().trim().length > 0;
  }

  protected onNameInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.name.set(value);
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      this.error.set('Name cannot be empty');
    } else if (value.length > MAX_NAME_LENGTH) {
      this.error.set(`Name must be ${MAX_NAME_LENGTH} characters or fewer`);
    } else {
      this.error.set(null);
    }
  }

  protected onSubmit(): void {
    const trimmed = this.name().trim();
    if (trimmed.length === 0 || trimmed.length > MAX_NAME_LENGTH || !this.canSave) return;
    this.saveRequested.emit({
      name: trimmed,
      sportType: this.sportType(),
      date: this.date(),
    });
  }
}
