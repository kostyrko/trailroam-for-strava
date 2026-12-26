import { Injectable, signal } from '@angular/core';
import { Subject } from 'rxjs';

/** A sync this quiet has probably lost its Strava tab. Longer than one request should take. */
export const SYNC_STALL_MS = 45_000;

export interface SyncProgressCount {
  done: number;
  total: number;
}

@Injectable({ providedIn: 'root' })
export class DataRefreshService {
  readonly refresh$ = new Subject<void>();
  readonly syncInProgress = signal(false);
  readonly syncProgressLabel = signal<string | null>(null);
  readonly syncProgressCount = signal<SyncProgressCount | null>(null);
  /** True when nothing has been heard from the sync for {@link SYNC_STALL_MS}. */
  readonly syncStalled = signal(false);
  private stallTimer: ReturnType<typeof setTimeout> | undefined;

  emitRefresh(): void {
    this.refresh$.next();
  }

  startSync(label: string): void {
    this.updateSync(label);
  }

  /** Shows the latest step. Also starts the banner for a sync begun from another page. */
  updateSync(label: string, count: SyncProgressCount | null = null): void {
    this.syncInProgress.set(true);
    this.syncProgressLabel.set(label);
    this.syncProgressCount.set(count);
    this.syncStalled.set(false);
    clearTimeout(this.stallTimer);
    this.stallTimer = setTimeout(() => this.syncStalled.set(true), SYNC_STALL_MS);
  }

  completeSync(): void {
    clearTimeout(this.stallTimer);
    this.syncInProgress.set(false);
    this.syncStalled.set(false);
    this.syncProgressLabel.set(null);
    this.syncProgressCount.set(null);
    this.emitRefresh();
  }
}
