import { Component, computed, effect, input, output, signal } from '@angular/core';
import type { Map as MapLibreMap } from 'maplibre-gl';

/** Numbered drag targets above the editable anchors. */
@Component({
  selector: 'app-creator-waypoints',
  templateUrl: './creator-waypoints.component.html',
  styleUrl: './creator-waypoints.component.scss',
})
export class CreatorWaypointsComponent {
  readonly map = input.required<MapLibreMap>();
  readonly points = input.required<[number, number][]>();
  readonly highlight = input<number | null>(null);
  readonly disabled = input(false);
  readonly moved = output<{ index: number; point: [number, number] }>();
  protected readonly drag = signal<{
    index: number;
    id: number;
    x: number;
    y: number;
    dx: number;
    dy: number;
  } | null>(null);

  protected start(event: PointerEvent, index: number): void {
    if (event.button !== 0 || this.disabled() || this.drag()) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.drag.set({ index, id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0 });
  }

  protected move(event: PointerEvent): void {
    const drag = this.drag();
    if (drag?.id !== event.pointerId) return;
    this.drag.set({ ...drag, dx: event.clientX - drag.x, dy: event.clientY - drag.y });
  }

  protected drop(event: PointerEvent): void {
    const drag = this.drag();
    if (drag?.id !== event.pointerId) return;
    this.drag.set(null);
    const origin = this.labels()[drag.index];
    if (!origin || this.disabled() || Math.hypot(drag.dx, drag.dy) < 3) return;
    const point = this.map().unproject([origin.x + drag.dx, origin.y + drag.dy]);
    this.moved.emit({ index: drag.index, point: [point.lng, point.lat] });
  }

  private readonly cameraVersion = signal(0);

  protected readonly labels = computed(() => {
    this.cameraVersion();
    return this.points().map((point) => this.map().project(point));
  });

  constructor() {
    effect((cleanup) => {
      const map = this.map();
      const update = () => this.cameraVersion.update((version) => version + 1);
      map.on('move', update);
      cleanup(() => map.off('move', update));
    });
  }
}
