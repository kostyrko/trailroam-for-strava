import { Component, Input, Output, EventEmitter } from '@angular/core';
import { IconComponent } from '../shared/icon.component';

/**
 * Presentational toolbar for the Trail Creator. Renders the in-progress drawing actions:
 * Undo, Clear, and Cancel.
 *
 * Drawing starts automatically when the creator opens (point-to-point is the only mode in
 * v2.0.0), so there is no mode toggle here. Saving is owned by the side panel.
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
  /** Whether the user has drawn anything that would be lost on clear/cancel. */
  @Input() isDirty = false;

  /** Whether undo is available (Terra Draw has an action on its undo stack). */
  @Input() canUndo = false;

  @Output() undo = new EventEmitter<void>();
  @Output() clear = new EventEmitter<void>();
  @Output() cancel = new EventEmitter<void>();
}
