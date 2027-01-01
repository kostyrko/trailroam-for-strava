import { Component, computed, inject, signal } from '@angular/core';
import { ConfirmService } from './confirm.service';
import { ToastService } from './toast.service';
import { IconComponent } from './icon.component';
import { LocalDataService, type RestoreResult, type TrailroamBackupFile } from '../storage/local-data.service';
import { SyncHistoryService } from '../storage/sync-history.service';
import { TRAILROAM_DATABASE } from '../storage/repositories/repositories.token';
import { DataRefreshService } from './data-refresh.service';
import { DATABASE_SCHEMA_VERSION } from '../storage/storage.models';
import { ExtensionBridgeService } from '../extension/extension-bridge.service';
import { BackupService } from './backup.service';
import { BackupReminderService } from './backup-reminder.service';
import { StravaArchiveImportService } from '../sync/strava-archive-import.service';
import { formatDateWithTime } from './formatters';

@Component({
  imports: [IconComponent],
  selector: 'app-settings-page',
  styleUrl: './settings-page.component.scss',
  templateUrl: './settings-page.component.html',
})
export class SettingsPage {
  private readonly localDataService = inject(LocalDataService);
  private readonly confirmService = inject(ConfirmService);
  private readonly toastService = inject(ToastService);
  private readonly syncHistoryService = inject(SyncHistoryService);
  private readonly database = inject(TRAILROAM_DATABASE);
  private readonly bridge = inject(ExtensionBridgeService);
  private readonly backupService = inject(BackupService);
  private readonly archiveImport = inject(StravaArchiveImportService);
  protected readonly reminders = inject(BackupReminderService);

  protected readonly REMINDER_INTERVALS = [
    { days: 1, label: 'Every day' },
    { days: 7, label: 'Every week' },
    { days: 14, label: 'Every 2 weeks' },
    { days: 30, label: 'Every 30 days' },
    { days: 90, label: 'Every 90 days' },
  ];
  protected readonly reminderTime = computed(() => this.reminders.reminder()?.time ?? '18:00');

  protected readonly dbVersion = this.database.verno;
  protected readonly latestDbVersion = DATABASE_SCHEMA_VERSION;
  protected readonly dbOutdated = this.dbVersion < DATABASE_SCHEMA_VERSION;

  protected readonly isClearingLocalData = signal(false);
  protected readonly clearLocalDataStatus = signal<string | null>(null);
  protected readonly syncHistory = signal<import('../storage/storage.models').SyncHistoryRecord[]>([]);
  protected readonly expandedHistory = signal(false);
  private readonly DISPLAY_LIMIT = 5;

  protected readonly displayedHistory = computed(() => {
    const all = this.syncHistory();
    return this.expandedHistory() ? all : all.slice(0, this.DISPLAY_LIMIT);
  });

  protected readonly showViewFull = computed(() => {
    return !this.expandedHistory() && this.syncHistory().length > this.DISPLAY_LIMIT;
  });

  protected toggleFullHistory(): void {
    this.expandedHistory.update((v) => !v);
  }

  private readonly syncInProgressReadonly = computed(() => this.dataRefresh.syncInProgress());
  protected get syncInProgress(): boolean {
    return this.syncInProgressReadonly();
  }

  constructor() {
    this.loadSyncHistory();
    this.reminders.load().catch((error) => console.error('Could not load the backup reminder', error));
  }

  private async loadSyncHistory(): Promise<void> {
    try {
      this.syncHistory.set(await this.syncHistoryService.list());
    } catch {}
  }

  protected readonly formatDate = (iso: string): string =>
    formatDateWithTime(iso, { localeDateTime: true });

  protected syncNewActivities(): void {
    void this.bridge.startStravaSync();
  }

  protected syncMissingRoutes(): void {
    void this.bridge.startStravaSync('missing_routes');
  }

  protected async clearSyncHistory(): Promise<void> {
    const confirmed = await this.confirmService.confirm({
      title: 'Clear sync history',
      message: 'This will delete all sync history entries. The imported activities and routes will not be affected.',
      confirmLabel: 'Clear history',
      danger: true,
    });
    if (!confirmed) { return; }
    await this.syncHistoryService.clear();
    this.syncHistory.set([]);
  }

  protected formatTrigger(trigger: string): string {
    switch (trigger) {
      case 'sync_new_activities': return 'Sync activities';
      case 'sync_missing_routes': return 'Sync missing routes';
      case 'import_strava_archive': return 'Import Strava archive';
      case 'clear_and_resync': return 'Clear and re-sync';
      case 'clear_synced_local_data': return 'Clear synced local data';
      case 'backup_local_data': return 'Backup local data';
      case 'restore_local_data': return 'Restore local data';
      default: return trigger;
    }
  }

  protected async restoreLocalData(): Promise<void> {
    const file = await this.pickFile('.json,application/json');
    if (!file) { return; }
    const json = await file.text();
    let backup: unknown;
    try {
      backup = JSON.parse(json);
    } catch {
      this.toastService.show('Invalid backup file: could not parse JSON.');
      return;
    }
    let preview: { activities: number; unreadable: number };
    try {
      preview = this.localDataService.previewRestore(backup as TrailroamBackupFile);
    } catch (err) {
      this.toastService.show(err instanceof Error ? err.message : 'Invalid backup file.');
      return;
    }
    const confirmed = await this.confirmService.confirm({
      title: 'Restore backup',
      message:
        `This replaces all current local data with the backup, which has ${preview.activities} activities.` +
        (preview.unreadable ? ` ${preview.unreadable} damaged records will be skipped.` : ''),
      confirmLabel: 'Restore backup',
      danger: true,
    });
    if (!confirmed) { return; }
    let result: RestoreResult;
    try {
      result = await this.localDataService.restore(backup as TrailroamBackupFile);
    } catch (error) {
      console.error('Restore failed', error);
      this.toastService.show('Restore failed. Your current data was not changed.', 8000);
      return;
    }
    this.toastService.show(`Restored: ${result.settingsCount} settings, ${result.accessStateCount} access state, ${result.syncStateCount} sync state, ${result.activitiesCount} activities, ${result.activityRoutesCount} routes.`);
    await this.syncHistoryService.record('restore_local_data', {
      importedCount: 0, updatedCount: 0, routesSyncedCount: 0, skippedCount: 0, failedCount: 0, rateLimitedCount: 0, status: 'completed',
    });
    await this.reminders.backupRestored();
    this.loadSyncHistory();
  }

  private pickFile(accept: string): Promise<File | null> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.onchange = () => {
        const file = input.files?.[0] ?? null;
        resolve(file);
      };
      input.click();
    });
  }

  protected async backupLocalData(): Promise<void> {
    if (await this.backupService.download()) this.loadSyncHistory();
  }

  protected async importStravaArchive(): Promise<void> {
    const file = await this.pickFile('.zip,application/zip');
    if (!file) { return; }
    await this.archiveImport.run(file);
    this.loadSyncHistory();
  }

  protected async setReminderInterval(value: string): Promise<void> {
    const everyDays = Number(value);
    if (everyDays > 0) await this.saveReminder(everyDays, this.reminderTime());
    else await this.saveReminder(null, '');
  }

  protected async setReminderTime(time: string): Promise<void> {
    const reminder = this.reminders.reminder();
    // An empty field means the user is still typing the time.
    if (reminder && time) await this.saveReminder(reminder.everyDays, time);
  }

  private async saveReminder(everyDays: number | null, time: string): Promise<void> {
    try {
      if (everyDays === null) await this.reminders.turnOff();
      else await this.reminders.set(everyDays, time);
    } catch (error) {
      console.error('Could not save the backup reminder', error);
      this.toastService.show('Could not save the reminder. Please try again.');
    }
  }

  protected async clearSyncedLocalData(): Promise<void> {
    const confirmed = await this.confirmService.confirm({
      title: 'Clear synced local data',
      message:
        'This deletes all activities and routes from this browser, including GPX, FIT and TCX files you imported. Strava can’t restore those files, so back up first. Nothing is deleted from Strava.',
      confirmLabel: 'Clear data',
      danger: true,
    });

    if (!confirmed) { return; }

    this.isClearingLocalData.set(true);
    this.clearLocalDataStatus.set(null);

    try {
      await this.localDataService.clearSyncedLocalData();
      await this.syncHistoryService.record('clear_synced_local_data', {
        importedCount: 0,
        updatedCount: 0,
        routesSyncedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        rateLimitedCount: 0,
        status: 'completed',
      });
      this.clearLocalDataStatus.set('Imported activities, routes, and sync state were cleared.');
      this.loadSyncHistory();
    } finally {
      this.isClearingLocalData.set(false);
    }
  }

  protected async deleteAllData(): Promise<void> {
    const confirmed = await this.confirmService.confirm({
      title: 'Delete all my data?',
      message:
        'This permanently deletes everything TrailRoam stores in this browser: activities, imported files, routes, planned routes, trails, saved places, history and settings. It can’t be undone. Backups you downloaded and your data on Strava are not deleted.',
      confirmLabel: 'Delete everything',
      danger: true,
    });
    if (!confirmed) { return; }

    this.isClearingLocalData.set(true);
    try {
      await this.localDataService.deleteAllData();
    } catch (error) {
      console.error('Could not delete all data', error);
      this.toastService.show('Could not delete your data. Nothing was changed. Please try again.', 8000);
      return;
    } finally {
      this.isClearingLocalData.set(false);
    }
    // Start over, so nothing deleted stays on screen or in memory.
    this.bridge.reloadApp();
  }

  protected async clearAndResync(): Promise<void> {
    const confirmed = await this.confirmService.confirm({
      title: 'Clear and re-sync',
      message: 'This clears all local activities and routes. Sync can only restore activities on Strava. Back up your data first. Your settings will be kept.',
      confirmLabel: 'Clear and re-sync',
      danger: true,
    });

    if (!confirmed) { return; }

    this.isClearingLocalData.set(true);
    this.clearLocalDataStatus.set('Clearing synced data...');

    try {
      await this.localDataService.clearForResync();
      this.clearLocalDataStatus.set('Opening Strava to sync...');
      void this.bridge.startStravaSync();
    } finally {
      this.isClearingLocalData.set(false);
    }
  }

  private readonly dataRefresh = inject(DataRefreshService);
}
