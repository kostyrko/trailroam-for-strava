import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { ExtensionBridgeService } from '../extension/extension-bridge.service';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import type { BackupReminder, SettingsRecord } from '../storage/storage.models';

const CHECK_EVERY_MS = 30_000;

/**
 * The next reminder: `everyDays` days after `from`, at the chosen local time. Uses calendar days,
 * so the time of day stays the same when the clocks change.
 */
export function nextReminderAt(from: Date, everyDays: number, time: string): string {
  const [hours, minutes] = time.split(':').map(Number);
  const next = new Date(from);
  next.setDate(next.getDate() + everyDays);
  next.setHours(hours, minutes, 0, 0);
  return next.toISOString();
}

/** Reminds the user to back up, at an interval and time of day they choose. Off until they do. */
@Injectable({ providedIn: 'root' })
export class BackupReminderService {
  private readonly repositories = inject(TRAILROAM_REPOSITORIES);
  private readonly bridge = inject(ExtensionBridgeService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly now = signal(Date.now());

  readonly reminder = signal<BackupReminder | null>(null);
  readonly lastBackupAt = signal<string | null>(null);
  readonly due = computed(() => {
    const reminder = this.reminder();
    return !!reminder && Date.parse(reminder.nextAt) <= this.now();
  });

  private timer: ReturnType<typeof setInterval> | null = null;

  /** Loads the saved reminder and keeps checking it while the app is open. */
  async start(): Promise<void> {
    if (!this.timer) {
      this.timer = setInterval(() => this.now.set(Date.now()), CHECK_EVERY_MS);
      this.destroyRef.onDestroy(() => clearInterval(this.timer!));
    }
    await this.load();
  }

  async load(): Promise<void> {
    this.show(await this.repositories.settings.get());
  }

  async set(everyDays: number, time: string): Promise<void> {
    const now = new Date();
    const today = nextReminderAt(now, 0, time);
    // A daily reminder starts today if its time is still ahead.
    const nextAt =
      everyDays === 1 && Date.parse(today) > now.getTime()
        ? today
        : nextReminderAt(now, everyDays, time);
    await this.save({ backupReminder: { everyDays, time, nextAt } });
  }

  async turnOff(): Promise<void> {
    await this.save({ backupReminder: undefined });
  }

  /** Asks again tomorrow at the chosen time. */
  async remindTomorrow(): Promise<void> {
    const reminder = this.reminder();
    if (!reminder) return;
    const nextAt = nextReminderAt(new Date(), 1, reminder.time);
    await this.save({ backupReminder: { ...reminder, nextAt } });
  }

  async backupSaved(): Promise<void> {
    const now = new Date();
    await this.save({ lastBackupAt: now.toISOString(), ...this.restarted(now) });
  }

  /** A restored backup brings its old settings along, so its next reminder is out of date. */
  async backupRestored(): Promise<void> {
    await this.load();
    if (this.reminder()) await this.save(this.restarted(new Date()));
  }

  private restarted(from: Date): Partial<SettingsRecord> {
    const reminder = this.reminder();
    if (!reminder) return {};
    const nextAt = nextReminderAt(from, reminder.everyDays, reminder.time);
    return { backupReminder: { ...reminder, nextAt } };
  }

  private async save(change: Partial<SettingsRecord>): Promise<void> {
    const settings = await this.repositories.settings.getOrCreateDefault();
    const updated = { ...settings, ...change, updatedAt: new Date().toISOString() };
    await this.repositories.settings.put(updated);
    this.show(updated);
  }

  private show(settings: SettingsRecord | undefined): void {
    this.now.set(Date.now());
    this.reminder.set(settings?.backupReminder ?? null);
    this.lastBackupAt.set(settings?.lastBackupAt ?? null);
    this.bridge.scheduleBackupBadge(settings?.backupReminder?.nextAt ?? null);
  }
}
