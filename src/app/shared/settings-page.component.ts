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
      case 'clear_and_resync': return 'Clear and re-sync';
      case 'clear_synced_local_data': return 'Clear synced local data';
      case 'backup_local_data': return 'Backup local data';
      case 'restore_local_data': return 'Restore local data';
      default: return trigger;
    }
  }

  protected async restoreLocalData(): Promise<void> {
    const file = await this.pickBackupFile();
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
    this.loadSyncHistory();
  }

  private pickBackupFile(): Promise<File | null> {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = () => {
        const file = input.files?.[0] ?? null;
        resolve(file);
      };
      input.click();
    });
  }

  protected async backupLocalData(): Promise<void> {
    let backup: TrailroamBackupFile;
    let json: string;
    try {
      backup = await this.localDataService.backup();
      // Not indented: browsers limit the length of a text, and indentation nearly triples it.
      json = JSON.stringify(backup);
    } catch (error) {
      console.error('Backup failed', error);
      this.toastService.show(
        error instanceof RangeError
          ? 'Backup failed. Your library is too large for one backup file. Nothing was saved.'
          : 'Backup failed. Nothing was saved. Please try again.',
        8000,
      );
      return;
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trailroam-backup-${backup.exportedAt.slice(0, 19).replace(/[T:]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    this.toastService.show(`Backup: ${backup.settings.length} settings, ${backup.accessState.length} access state, ${backup.syncState.length} sync state, ${backup.activities.length} activities, ${backup.activityRoutes.length} routes.`);
    await this.syncHistoryService.record('backup_local_data', {
      importedCount: 0, updatedCount: 0, routesSyncedCount: 0, skippedCount: 0, failedCount: 0, rateLimitedCount: 0, status: 'completed',
    });
    this.loadSyncHistory();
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
