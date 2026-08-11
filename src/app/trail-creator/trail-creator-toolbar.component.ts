import { Component, Input, Output, EventEmitter } from '@angular/core';
import { IconComponent } from '../shared/icon.component';
import type { DrawMode } from './trail-draw.controller';

/**
 * Presentational toolbar for the Trail Creator. Renders the two drawing-mode toggles
 * (Freehand / Point-to-point) plus the action buttons (Undo, Clear, Cancel, Save).
 *
 * All state flows in through inputs; every user action flows out as a dedicated output.
 * Owns no services, repositories, or controllers — see AGENTS.md "Angular Component Rules".
 */
@Component({
  selector: 'app-trail-creator-toolbar',
  standalone: true,
  imports: [IconComponent],
  templateUrl: './trail-creator-toolbar.component.html',
  styleUrl: './trail-creator-toolbar.component.scss',
})
export class TrailCreatorToolbarComponent {
  /** Currently active drawing mode, or `null` if no mode is active. */
  @Input() mode: DrawMode | null = null;

  /** Whether the user has drawn anything that would be lost on clear/cancel. */
  @Input() isDirty = false;

  /** Whether the current geometry is long enough to save (≥ 2 points). */
  @Input() canSave = false;

  @Output() modeSelected = new EventEmitter<DrawMode>();
  @Output() undo = new EventEmitter<void>();
  @Output() clear = new EventEmitter<void>();
  @Output() cancel = new EventEmitter<void>();
  @Output() save = new EventEmitter<void>();

  protected readonly modes: { mode: DrawMode; label: string; icon: string; tooltip: string }[] = [
    { mode: 'freehand', label: 'Freehand', icon: 'line-squiggle', tooltip: 'Drag to draw freely' },
    { mode: 'linestring', label: 'Point-to-point', icon: 'route', tooltip: 'Click to add waypoints' },
  ];
}
