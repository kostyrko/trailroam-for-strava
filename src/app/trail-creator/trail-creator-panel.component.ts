import {
  Component,
  HostBinding,
  Input,
  Output,
  EventEmitter,
  signal,
  computed,
  effect,
  input,
  afterRenderEffect,
  ViewChild,
  viewChild,
  ElementRef,
  output,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { IconComponent } from '../shared/icon.component';
import { formatSportType, SPORT_TYPES } from '../shared/activity-category';
import { sportTypeEmojiFromString } from '../shared/activity-display';
import { ElevationProfileComponent } from '../map/elevation-profile.component';
import { formatDistance, formatElevation, fmtDate } from '../shared/formatters';
import {
  BUSY_RETRY_DELAYS_SECONDS,
  ROUTING_TIMEOUT_SECONDS,
  type RoutingProfileId,
} from './routing/routing.models';

/** Result emitted when the user confirms the form. Mirrors SavePlannedRouteInput on the service. */
export interface TrailCreatorPanelResult {
  name: string;
  sportType: string;
  date: string;
}

const MAX_NAME_LENGTH = 50;

/**
 * Presentational Trail Creator side panel. Reorganizes the creator session into three progressive
 * states — empty (onboarding), drawing (live stats + contextual undo/clear), ready-to-save (form +
 * primary Save) — so information appears in the order the user needs it. The panel can also collapse
 * to a compact distance pill to keep the map visible while drawing.
 *
 * All session state flows in through inputs; every user action flows out via a dedicated output.
 * Owns only local UI-only state (name input, sport select, date, error message, auto-compact state)
 * — no services, repositories, or controllers. See AGENTS.md "Angular Component Rules".
 */
@Component({
  selector: 'app-trail-creator-panel',
  standalone: true,
  imports: [FormsModule, IconComponent, ElevationProfileComponent],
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

  /** Whether undo is available (Terra Draw has an action on its undo stack). */
  @Input() canUndo = false;

  /** Whether newly added route segments follow the routing network. */
  readonly routingEnabled = input(true);
  readonly elevationStatus = input<'idle' | 'loading' | 'unavailable'>('idle');
  readonly fetchElevationData = input(true);
  /** The selectable routing profile; the host derives its initial value from the sport type. */
  readonly routingProfileId = input<RoutingProfileId>('trekking');
  /** Number of requested route segments which have not yet returned from the provider. */
  readonly routingPendingSegments = input(0);
  readonly routingRetryAttempt = input(0);
  protected readonly retryDelays = BUSY_RETRY_DELAYS_SECONDS;
  protected readonly timeoutSeconds = ROUTING_TIMEOUT_SECONDS;
  /** The saved routing waypoints, distinct from dense road geometry, shown in edit mode only. */
  readonly routeWaypoints = input<[number, number][]>([]);
  /** Whether map clicks append points to the route. */
  readonly addingRoutePoint = input(false);
  /** Whether route points are currently editable, including an unsaved draft promoted from drawing. */
  readonly routePointsEditable = input(false);
  /** Whether existing map routes are temporarily hidden while planning. */
  readonly hideOtherRoutes = input(false);

  /**
   * Whether the host wants the panel to auto-collapse to the compact pill while the user is
   * actively drawing (dirty but not yet savable). Defaults to `false` so behavior is unchanged
   * unless the host opts in.
   */
  @Input() autoCompactWhileDrawing = false;

  /** True while editing an existing planned route (vs. creating a new one). */
  readonly editing = input(false);
  /** Initial route name for edit mode — seeds the name field. */
  readonly initialName = input('');
  /** Initial sport type for edit mode — seeds the sport select. */
  readonly initialSportType = input('');

  /**
   * Emitted when the user clicks the panel's Save button and the form is valid. The host is
   * responsible for calling TrailCreatorService.save with the result.
   */
  @Output() saveRequested = new EventEmitter<TrailCreatorPanelResult>();

  /** Undo the last waypoint. */
  @Output() undo = new EventEmitter<void>();
  /** Clear the in-progress drawing. */
  @Output() clear = new EventEmitter<void>();
  /** Cancel the creator (the host decides whether to confirm-when-dirty). */
  @Output() cancel = new EventEmitter<void>();
  /** Requests a routing on/off change; the host owns the service/controller transition. */
  @Output() fetchElevationDataChange = new EventEmitter<boolean>();
  @Output() routingEnabledChange = new EventEmitter<boolean>();
  /** Requests an explicit routing-profile override. */
  @Output() routingProfileChange = new EventEmitter<RoutingProfileId>();
  /** Lets the host re-derive the default profile when the selected sport changes. */
  @Output() sportTypeChange = new EventEmitter<string>();
  /** Toggles continuous point placement. */
  @Output() addRoutePoint = new EventEmitter<void>();
  /** Requests removal of the waypoint at the given index. */
  @Output() removeRoutePoint = new EventEmitter<number>();
  /** Requests toggling visibility of existing map routes during this creator session. */
  @Output() hideOtherRoutesChange = new EventEmitter<boolean>();

  @ViewChild('nameInput') nameInput?: ElementRef<HTMLInputElement>;

  protected readonly MAX_NAME_LENGTH = MAX_NAME_LENGTH;
  protected readonly SPORT_TYPES = SPORT_TYPES;
  protected readonly formatDistance = formatDistance;
  protected readonly formatElevation = formatElevation;
  readonly elevations = input<number[] | null>(null);
  readonly distances = input<number[]>();
  readonly ascent = input<number>();
  readonly hasFallback = input(false);
  protected readonly showElevation = signal(false);
  private readonly pointList = viewChild<ElementRef<HTMLOListElement>>('pointList');
  protected readonly scrollDirection = signal('');
  readonly canRedo = input(false);
  readonly redo = output<void>();
  readonly editPoints = output<void>();
  readonly focusPoint = output<[number, number]>();
  readonly highlightPoint = output<number | null>();
  readonly saving = input(false);
  readonly initialDate = input('');
  private readonly today = fmtDate(new Date());
  readonly detailsChanged = computed(
    () =>
      this.name() !== this.initialName() ||
      this.sportType() !== (this.initialSportType() || 'Ride') ||
      this.date() !== (this.initialDate() || this.today),
  );
  protected readonly formatSportType = formatSportType;
  protected readonly sportTypeEmojiFromString = sportTypeEmojiFromString;

  protected readonly name = signal<string>('');
  protected readonly sportType = signal<string>('Ride');
  /** Planned date as `yyyy-MM-dd`; defaults to today. */
  protected readonly date = signal<string>(this.today);
  protected readonly error = signal<string | null>(null);

  protected readonly minimized = signal(false);
  private expandedManually = false;
  protected get collapsed(): boolean {
    return (
      this.minimized() ||
      (this.autoCompactWhileDrawing && this.isDirty && !this.canSave && !this.expandedManually)
    );
  }

  protected showDetails(): void {
    const input = this.nameInput?.nativeElement;
    input?.focus({ preventScroll: true });
  }

  /**
   * Exposes the collapsed state on the host element so `:host` styles can shrink the floating
   * draggable window to just the compact pill. The `appDraggable` directive (applied by the host)
   * positions this element; without a header the panel is not draggable.
   */
  @HostBinding('class.trail-creator-collapsed')
  protected get hostCollapsed(): boolean {
    return this.collapsed;
  }

  /** The panel transitions through three progressive states. */
  protected get isEmpty(): boolean {
    return !this.isDirty;
  }

  /** Drawing: dirty but either still under the savable threshold, or savable but the form hasn't
   *  revealed yet — the stats and undo/clear live here. */
  protected get isDrawing(): boolean {
    return this.isDirty;
  }

  /** Ready to save: geometry is long enough; the form + Save action reveal. */
  protected get isReadyToSave(): boolean {
    return this.canSave;
  }

  /** Existing routes and promoted drafts both expose the route-point editing controls. */
  protected canEditRoutePoints(): boolean {
    return this.routePointsEditable();
  }

  /** Whether the form is valid AND the geometry is savable. Plain getter — `canSave` is an
   *  `@Input` (not a signal), so a `computed()` would not re-evaluate when it changes. */
  protected get canSubmit(): boolean {
    return (
      this.canSave &&
      !this.saving() &&
      !this.routingPendingSegments() &&
      !!this.date() &&
      this.name().trim().length > 0 &&
      this.name().trim().length <= MAX_NAME_LENGTH
    );
  }

  /**
   * Plain-text reason shown beneath a disabled Save button. Returns `null` when Save is enabled
   * (no helper needed). Keeps users oriented: "never leave them wondering why it's disabled."
   */
  protected get saveDisabledReason(): string | null {
    if (this.canSubmit || this.saving()) return null;
    if (this.routingPendingSegments()) return 'Waiting for routing…';
    if (!this.date()) return 'Choose a planned date.';
    if (!this.canSave) return 'Draw a route to enable saving.';
    return 'Add a name to save.';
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
    if (!this.canSubmit) return;
    this.saveRequested.emit({
      name: trimmed,
      sportType: this.sportType(),
      date: this.date(),
    });
  }

  protected onRoutingEnabledChange(event: Event): void {
    this.routingEnabledChange.emit((event.target as HTMLInputElement).checked);
  }

  protected onHideOtherRoutesChange(event: Event): void {
    this.hideOtherRoutesChange.emit((event.target as HTMLInputElement).checked);
  }

  protected onRoutingProfileChange(profile: string): void {
    this.routingProfileChange.emit(profile as RoutingProfileId);
  }

  protected onSportTypeChange(sportType: string): void {
    this.sportType.set(sportType);
    this.sportTypeChange.emit(sportType);
  }

  /** Expand on demand — used by the collapsed pill's click handler and keyboard activation. */
  protected expand(): void {
    this.expandedManually = true;
    this.minimized.set(false);
  }

  protected updateScrollHint(list: HTMLOListElement): void {
    const above = list.scrollTop > 1;
    const below = list.scrollHeight - list.clientHeight - list.scrollTop > 1;
    this.scrollDirection.set(above && below ? '↕' : above ? '↑' : below ? '↓' : '');
  }

  constructor() {
    afterRenderEffect((cleanup) => {
      const list = this.pointList()?.nativeElement;
      if (!list || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => this.updateScrollHint(list));
      observer.observe(list);
      cleanup(() => observer.disconnect());
    });

    // Follow newly appended points without resetting the list on a drag or deletion.
    let previousCount = 0;
    afterRenderEffect(() => {
      const count = this.routeWaypoints().length;
      const list = this.pointList()?.nativeElement;
      if (list && count > previousCount && !this.routePointsEditable()) {
        list.scrollTop = list.scrollHeight;
      }
      if (list) this.updateScrollHint(list);
      previousCount = count;
    });

    // Seed the form from the edited route (edit mode). Runs once on mount when the inputs arrive;
    // afterwards the signals follow the user's own edits.
    effect(() => {
      this.date.set(this.initialDate() || this.today);
      const name = this.initialName();
      if (name) this.name.set(name);
      const sport = this.initialSportType();
      if (sport) this.sportType.set(sport);
    });
  }
}
