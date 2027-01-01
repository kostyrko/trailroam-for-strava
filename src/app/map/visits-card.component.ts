import { Component, computed, input, output } from '@angular/core';
import { sportTypeEmojiFromString } from '../shared/activity-display';
import { formatDate, formatDistance } from '../shared/formatters';
import { IconComponent } from '../shared/icon.component';
import type { MapRouteFeature } from './mock-routes';
import type { VisitSearch } from './visits';

/** Lists the activities that passed a spot the user asked about. */
@Component({
  selector: 'app-visits-card',
  imports: [IconComponent],
  templateUrl: './visits-card.component.html',
  styleUrl: './visits-card.component.scss',
})
export class VisitsCardComponent {
  readonly search = input.required<VisitSearch>();
  /** Matching activities, newest first. */
  readonly visits = input.required<MapRouteFeature[]>();
  readonly selectedActivityId = input<string | null>(null);

  readonly selectVisit = output<MapRouteFeature>();
  readonly close = output<void>();

  protected readonly summary = computed(() => {
    const visits = this.visits();
    if (visits.length === 0) return '';
    const last = formatDate(visits[0].activity.startDate);
    if (visits.length === 1) return `Once, on ${last}`;
    const first = formatDate(visits[visits.length - 1].activity.startDate);
    return `${visits.length} times. First on ${first}, last on ${last}`;
  });
  protected readonly radius = computed(() => {
    const meters = this.search().radiusMeters;
    return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
  });

  protected readonly formatDate = formatDate;
  protected readonly formatDistance = formatDistance;
  protected readonly sportEmoji = sportTypeEmojiFromString;
}
