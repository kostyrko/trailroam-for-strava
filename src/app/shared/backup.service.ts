import { Injectable, inject } from '@angular/core';
import { LocalDataService, type TrailroamBackupFile } from '../storage/local-data.service';
import { SyncHistoryService } from '../storage/sync-history.service';
import { BackupReminderService } from './backup-reminder.service';
import { ToastService } from './toast.service';

/** Saves the library to a file the user downloads. */
@Injectable({ providedIn: 'root' })
export class BackupService {
  private readonly localDataService = inject(LocalDataService);
  private readonly syncHistoryService = inject(SyncHistoryService);
  private readonly reminder = inject(BackupReminderService);
  private readonly toastService = inject(ToastService);

  /** Returns whether a backup was handed to the browser for download. */
  async download(): Promise<boolean> {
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
      return false;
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
    await this.reminder.backupSaved();
    return true;
  }
}
