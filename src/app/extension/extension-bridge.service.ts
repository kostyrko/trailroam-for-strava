import { Injectable, inject } from '@angular/core';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { StravaActivityNormalizer } from '../strava/strava-activity-normalizer';
import { StravaSessionService } from '../strava/strava-session.service';
import { RouteSyncService } from '../storage/route-sync.service';
import { SyncHistoryService } from '../storage/sync-history.service';
import { DataRefreshService, type SyncProgressCount } from '../shared/data-refresh.service';
import { ToastService } from '../shared/toast.service';
import { simplifyCoordinates } from '../strava/route-coordinate-utils';
import type { StravaActivityResponse } from '../strava/strava-session.service';
import { computeStreamStats } from '../shared/stream-stats';
import { logger } from '../shared/logger';

export interface BridgeCallbacks {
  onSyncDone: () => void;
  onSyncSummaryNeedsUpdate: () => void;
  onLastSyncLabelNeedsUpdate: () => void;
}

const SYNC_URL = 'https://www.strava.com/dashboard?trailroamSync=true';
const SYNC_MISSING_URL = 'https://www.strava.com/dashboard?trailroamSyncMissing=true';
const STRAVA_LOGIN_URL = /^https:\/\/(www\.)?strava\.com\/(login|session)\b/;
const BACKUP_ALARM = 'trailroam-backup-reminder';
const RESUME_HINT = 'Run “Sync activities”, then “Sync missing routes”, to finish.';

@Injectable({
  providedIn: 'root',
})
export class ExtensionBridgeService {
  private readonly repositories = inject(TRAILROAM_REPOSITORIES);
  private readonly activityNormalizer = inject(StravaActivityNormalizer);
  private readonly stravaSessionService = inject(StravaSessionService);
  private readonly routeSyncService = inject(RouteSyncService);
  private readonly syncHistoryService = inject(SyncHistoryService);
  private readonly dataRefresh = inject(DataRefreshService);
  private readonly toastService = inject(ToastService);

  private runningStoreCount = { activities: 0, routes: 0, noRoutes: 0 };
  private importHistoryRecorded = false;
  private pendingHistoryTrigger: 'sync_new_activities' | 'clear_and_resync' = 'sync_new_activities';
  private storeQueue = Promise.resolve();
  private callbacks: BridgeCallbacks | null = null;
  /** The Strava tab running the current sync, while one is running. */
  private syncTabId: number | null = null;
  private syncStopped = false;
  /** The Strava tab of the last sync that ended here. Its late messages must not restart the banner. */
  private endedTabId: number | null = null;

  /** Opens a URL in a browser tab, falling back to a regular window outside the extension. */
  openExternal(url: string): void {
    const chrome = (globalThis as any).chrome;
    if (chrome?.tabs?.create) {
      chrome.tabs.create({ url });
      return;
    }
    globalThis.open?.(url, '_blank');
  }

  /** Opens the Strava tab that runs a sync and follows it, so the app notices if it ends early. */
  async startStravaSync(kind: 'activities' | 'missing_routes' = 'activities'): Promise<void> {
    const missing = kind === 'missing_routes';
    const url = missing ? SYNC_MISSING_URL : SYNC_URL;
    this.resetCounters();
    this.syncStopped = false;
    this.dataRefresh.startSync(missing ? 'Opening Strava to sync missing routes...' : 'Opening Strava...');
    const chrome = (globalThis as any).chrome;
    if (!chrome?.tabs?.create) {
      this.openExternal(url);
      return;
    }
    try {
      const tab = await chrome.tabs.create({ url });
      this.syncTabId = tab?.id ?? null;
    } catch (error) {
      console.error('Could not open Strava', error);
      this.finishSync();
      this.toastService.show('Could not open Strava. Try again.');
    }
  }

  /** Stops the running sync at the user's request. Everything imported so far is kept. */
  async stopStravaSync(): Promise<void> {
    const tabId = this.syncTabId;
    await this.endSyncEarly(`Sync stopped. Imported data was kept. ${RESUME_HINT}`);
    if (tabId === null) return;
    const { runtime, tabs } = (globalThis as any).chrome ?? {};
    // Other open TrailRoam pages show this sync too. Tell them before its tab goes away.
    void Promise.resolve(runtime?.sendMessage?.({ type: 'TRAILROAM_SYNC_DONE' })).catch(() => {});
    try {
      // Leave the tab alone if the user has moved on to another page in it.
      const tab = await tabs.get(tabId);
      if (tab?.url?.includes('trailroamSync')) await tabs.remove(tabId);
    } catch {
      // The tab is already closed.
    }
  }

  private followSyncTab(tabs: any): void {
    tabs?.onRemoved?.addListener((tabId: number) => {
      if (tabId === this.syncTabId) {
        void this.syncTabLost(`The Strava tab was closed before the sync finished. ${RESUME_HINT}`);
      }
    });
    tabs?.onUpdated?.addListener((tabId: number, change: { url?: string }) => {
      if (tabId === this.syncTabId && STRAVA_LOGIN_URL.test(change.url ?? '')) {
        void this.syncTabLost('Log in to Strava, then start the sync again.');
      }
    });
  }

  private async syncTabLost(message: string): Promise<void> {
    const tabId = this.syncTabId;
    // The last batch may already be here. If storing it completes the sync, nothing was lost.
    await this.storeQueue;
    if (tabId !== null && this.syncTabId === tabId) await this.endSyncEarly(message);
  }

  private async endSyncEarly(message: string): Promise<void> {
    this.syncStopped = true;
    this.finishSync();
    this.toastService.show(message, 8000);
    if (this.importHistoryRecorded) return;
    this.importHistoryRecorded = true;
    await this.syncHistoryService.record(this.pendingHistoryTrigger, {
      status: 'cancelled',
      importedCount: this.runningStoreCount.activities,
      updatedCount: 0,
      routesSyncedCount: this.runningStoreCount.routes,
      skippedCount: this.runningStoreCount.noRoutes,
      failedCount: 0,
      rateLimitedCount: 0,
      errorMessage: message,
    });
  }

  /** Finds a sync that was already running when this page opened, for example after a refresh. */
  private async findRunningSync(tabs: any): Promise<void> {
    if (!tabs?.query || !tabs.sendMessage) return;
    const open: Array<{ id?: number; url?: string }> = await tabs.query({ url: 'https://www.strava.com/*' });
    for (const { id, url } of open) {
      if (id === undefined || !url?.includes('trailroamSync')) continue;
      try {
        this.showReportedStep(id, await tabs.sendMessage(id, { type: 'TRAILROAM_GET_SYNC_PROGRESS' }));
      } catch {
        // That tab is not running a sync, or it is still loading and will report by itself.
      }
    }
  }

  private showReportedStep(tabId: number | undefined, step: any): void {
    const { label, done, total } = step ?? {};
    if (typeof label === 'string') this.showTabProgress(tabId, label, total > 0 ? { done, total } : null);
  }

  /** Shows a step reported by the Strava tab, also when another TrailRoam page started the sync. */
  private showTabProgress(tabId: number | undefined, label: string, count: SyncProgressCount | null): void {
    if (tabId !== undefined && tabId === this.endedTabId) return;
    if (tabId !== undefined && this.syncTabId === null) {
      this.syncTabId = tabId;
      this.syncStopped = false;
    }
    this.showProgress(label, count);
  }

  /** A stopped sync can still deliver data. It must not bring the banner back. */
  private showProgress(label: string, count: SyncProgressCount | null = null): void {
    if (!this.syncStopped) this.dataRefresh.updateSync(label, count);
  }

  private finishSync(): void {
    this.endedTabId = this.syncTabId ?? this.endedTabId;
    this.syncTabId = null;
    this.callbacks?.onSyncDone();
  }

  /**
   * Marks the toolbar icon when a backup is due, also while the app is closed. The background
   * worker sets the badge when the alarm goes off; see public/background.js.
   */
  scheduleBackupBadge(dueAt: string | null): void {
    const chrome = (globalThis as any).chrome;
    const due = dueAt ? Date.parse(dueAt) : null;
    const isDue = due !== null && due <= Date.now();
    chrome?.action?.setBadgeText?.({ text: isDue ? '!' : '' });
    if (due !== null && !isDue) chrome?.alarms?.create?.(BACKUP_ALARM, { when: due });
    else chrome?.alarms?.clear?.(BACKUP_ALARM);
  }

  /** Loads the app again from its start page. */
  reloadApp(): void {
    globalThis.location.href = 'index.html';
  }

  init(callbacks: BridgeCallbacks): void {
    this.callbacks = callbacks;
    const c = (globalThis as any).chrome;
    this.followSyncTab(c?.tabs);
    if (!c?.runtime?.onMessage) { return; }
    logger.info('Registering runtime message listener');
    c.runtime.onMessage.addListener((msg: any, sender: any, sendResponse: any) => {
      logger.info('Runtime message received', msg?.type, msg?.payload ? '(has payload)' : '(no payload)');
      if (msg?.type === 'TRAILROAM_SYNC_DONE') {
        logger.info('Sync done notification received');
        const reason = msg.payload?.message;
        if (typeof reason === 'string' && this.dataRefresh.syncInProgress()) {
          this.toastService.show(`The sync stopped: ${reason}`, 8000);
        }
        this.finishSync();
        return undefined;
      }
      if (msg?.type === 'TRAILROAM_SYNC_PROGRESS') {
        this.showReportedStep(sender?.tab?.id, msg.payload);
        return undefined;
      }
      if (msg?.type === 'TRAILROAM_GET_MISSING_ACTIVITIES') {
        this.sendMissingActivityIds(sendResponse);
        return true;
      }
      if (msg?.type === 'TRAILROAM_GET_SYNCED_IDS') {
        this.sendSyncedIds(sendResponse);
        return true;
      }
      if (msg?.type === 'TRAILROAM_STORE_ACTIVITIES') {
        logger.info('Store activities received, activities:', msg.payload?.activities?.length ?? 0, 'routes:', msg.payload?.routes?.length ?? 0);
        this.showProgress('Saving activities in TrailRoam...');
        this.storeQueue = this.storeQueue.then(async () => {
          try {
            const pause = await this.storeImportedData(msg.payload);
            sendResponse({ ok: true, pause });
          } catch (error) {
            console.error('Could not store Strava sync batch', error);
            this.finishSync();
            sendResponse({ ok: false });
          }
        });
        return true;
      }
      return undefined;
    });
    void this.findRunningSync(c.tabs);
  }

  resetCounters(): void {
    this.runningStoreCount = { activities: 0, routes: 0, noRoutes: 0 };
    this.importHistoryRecorded = false;
  }

  setPendingHistoryTrigger(trigger: 'sync_new_activities' | 'clear_and_resync'): void {
    this.pendingHistoryTrigger = trigger;
  }

  private async storeImportedData(payload: any): Promise<string | undefined> {
    const now = new Date().toISOString();
    const rawActivities: StravaActivityResponse[] = payload?.activities ?? [];
    const rawRoutes: Array<{ activityId: number; routeData: any }> = payload?.routes ?? [];
    const hasFinalBatch = payload?.isFinalBatch === true;
    let pause: string | undefined = payload?.pause;
    if (payload?.isFirstBatch) this.resetCounters();
    if (!hasFinalBatch && !rawActivities.length && !rawRoutes.length) return;

    for (const raw of rawActivities) {
      if (raw.distance !== undefined) {
        raw.distance *= 1000;
      }
      if (typeof raw.moving_time === 'string') {
        const parts = (raw.moving_time as string).split(':');
        if (parts.length === 3) {
          raw.moving_time = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]) as any;
        } else if (parts.length === 2) {
          raw.moving_time = Number(parts[0]) * 60 + Number(parts[1]) as any;
        }
      }
      if (typeof raw.elapsed_time === 'string') {
        const parts = (raw.elapsed_time as string).split(':');
        if (parts.length === 3) {
          raw.elapsed_time = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]) as any;
        } else if (parts.length === 2) {
          raw.elapsed_time = Number(parts[0]) * 60 + Number(parts[1]) as any;
        }
      }
      const activity = this.activityNormalizer.normalize(raw);
      activity.importedAt = now;
      activity.updatedAt = now;
      await this.repositories.activities.put(activity);
      this.runningStoreCount.activities++;
    }

    for (const item of rawRoutes) {
      const rawRoute = item.routeData;
      const activityId = String(item.activityId);

      if (rawRoute && rawRoute.latlng && Array.isArray(rawRoute.latlng.data) && rawRoute.latlng.data.length > 0) {
        const validCoords: [number, number][] = [];
        for (const coord of rawRoute.latlng.data) {
          const lat = coord[0] as number;
          const lng = coord[1] as number;
          if (Number.isFinite(lng) && Number.isFinite(lat) && lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90) {
            validCoords.push([lng, lat]);
          }
        }
        if (validCoords.length >= 2) {
          const elevations: number[] | undefined =
            rawRoute.altitude && Array.isArray(rawRoute.altitude.data)
              ? rawRoute.altitude.data
              : undefined;
          const cumulativeDistances: number[] | undefined =
            rawRoute.distance && Array.isArray(rawRoute.distance.data)
              ? rawRoute.distance.data
              : undefined;
          const simplified = simplifyCoordinates(validCoords);
          const route = {
            activityId: 'strava:' + activityId,
            providerActivityId: activityId,
            simplifiedCoordinates: simplified,
            simplifiedPointCount: simplified.length,
            pointCount: validCoords.length,
            syncedAt: now,
            updatedAt: now,
          };
          await this.repositories.activityRoutes.put(route);
          const geometry = {
            activityId: 'strava:' + activityId,
            providerActivityId: activityId,
            coordinates: validCoords,
            elevations,
            cumulativeDistances,
            syncedAt: now,
            updatedAt: now,
          };
          await this.repositories.routeGeometry.put(geometry);

          const existing = await this.repositories.activities.get('strava:' + activityId);
          if (existing) {
            existing.hasRoute = true;
            existing.routeSyncStatus = 'route_synced';
            // Merge performance aggregates (HR avg/max/min, max speed, avg temperature)
            // computed from the sensor streams the content-script now requests alongside
            // the route. Only fields with usable data are returned, so absent sensor data
            // never overwrites a value fetched previously.
            const stats = computeStreamStats(extractStreams(rawRoute));
            Object.assign(existing, stats);
            existing.updatedAt = now;
            await this.repositories.activities.put(existing);
          }
          this.runningStoreCount.routes++;
        } else {
          this.runningStoreCount.noRoutes++;
        }
      } else {
        this.runningStoreCount.noRoutes++;
      }
    }

    if (hasFinalBatch) {
      const attempts = pause ? { synced: 0, skipped: 0, failed: 0, limited: false } : await this.retryMissingRoutes();
      if (this.syncStopped) {
        // Stopped while finishing. The history already says so, and this must not read as complete.
        this.dataRefresh.emitRefresh();
        return pause;
      }
      if (attempts.limited) pause = 'Strava temporarily limited requests. Try “Sync missing routes” later.';
      const previous = pause ? await this.repositories.syncState.get() : undefined;
      const status = pause ? 'failed' : 'completed';
      const rateLimitedCount = payload.rateLimited || attempts.limited ? 1 : 0;
      const stats = {
        status,
        rateLimitedCount,
        importedCount: this.runningStoreCount.activities,
        updatedCount: 0,
        routesSyncedCount: this.runningStoreCount.routes + attempts.synced,
        skippedCount: this.runningStoreCount.noRoutes + attempts.skipped,
        failedCount: attempts.failed + (payload.resumeList && !rateLimitedCount ? 1 : 0),
      } as const;
      await this.repositories.syncState.put({
        id: 'default',
        ...stats,
        lastErrorCode: pause ? (payload.resumeList ? 'INCOMPLETE_ACTIVITY_LIST' : 'STRAVA_RATE_LIMITED') : undefined,
        lastErrorMessage: pause,
        completedAt: now,
        lastSuccessfulSyncAt: pause ? previous?.lastSuccessfulSyncAt : now,
        startedAt: now,
      });

      if (!this.importHistoryRecorded) {
        this.importHistoryRecorded = true;
        await this.syncHistoryService.record(this.pendingHistoryTrigger, {
          ...stats,
          errorMessage: pause,
        });
      }
      this.callbacks?.onSyncSummaryNeedsUpdate();
      this.callbacks?.onLastSyncLabelNeedsUpdate();
      this.dataRefresh.emitRefresh();
      this.finishSync();
      return pause;
    }

    return undefined;
  }

  private async sendSyncedIds(sendResponse: (response: any) => void): Promise<void> {
    const activities = await this.repositories.activities.list();
    const ids = new Set(activities.map((a) => a.providerActivityId));
    const routeSyncedIds = new Set(
      activities.filter((a) => a.routeSyncStatus === 'route_synced').map((a) => a.providerActivityId),
    );
    const state = await this.repositories.syncState.get();
    sendResponse({ resumeList: state?.lastErrorCode === 'INCOMPLETE_ACTIVITY_LIST', syncedIds: [...ids], routeSyncedIds: [...routeSyncedIds] });
  }

  private async sendMissingActivityIds(sendResponse: (response: any) => void): Promise<void> {
    const activities = await this.repositories.activities.list();
    // Versions before 2.0.1 marked retried routes as synced without storing the full track.
    // Fetch those again, or GPX export stays unavailable for them.
    const withTrack = new Set(await this.repositories.routeGeometry.listIds());
    const needing = activities
      .filter((a) => a.provider !== 'local')
      .filter((a) => a.routeSyncStatus !== 'route_synced' || !withTrack.has(a.id))
      .map((a) => a.providerActivityId);
    sendResponse({ activityIds: needing });
  }

  private async retryMissingRoutes(): Promise<{ synced: number; skipped: number; failed: number; limited: boolean }> {
    const result = { synced: 0, skipped: 0, failed: 0, limited: false };
    const activities = await this.repositories.activities.list();
    const needing = activities.filter((a) => a.routeSyncStatus === 'not_attempted' || a.routeSyncStatus === 'route_failed');
    if (needing.length === 0) return result;
    const CONCURRENCY = 3;
    for (let i = 0; i < needing.length && !this.syncStopped; i += CONCURRENCY) {
      this.showProgress(`Retrying missing routes (${i}/${needing.length})...`, { done: i, total: needing.length });
      const batch = needing.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(async (a) => {
        const fetchResult = await this.stravaSessionService.fetchActivityRoute(Number(a.providerActivityId));
        if (fetchResult.success) {
          const { routeStored } = await this.routeSyncService.syncRoute(a.id, a.providerActivityId, fetchResult);
          if (routeStored) result.synced++;
          else result.skipped++;
        } else {
          if (fetchResult.errorCode === 'STRAVA_RATE_LIMITED') {
            result.limited = true;
            return;
          }
          const status = fetchResult.errorCode === 'NO_GPS_ROUTE' ? 'no_route' as const : 'route_failed' as const;
          await this.repositories.activities.updateRouteSyncStatus(a.id, false, status);
          result.skipped++;
        }
      }));
      if (result.limited) break;
    }
    return result;
  }
}

/**
 * Maps the raw keyed streams object emitted by the content-script
 * (`{ heartrate: { data: [...] }, velocity_smooth: { data: [...] }, ... }`) onto the
 * flat {@link ActivityStreams} shape consumed by {@link computeStreamStats}.
 */
function extractStreams(rawRoute: any): {
  heartrate?: number[];
  velocitySmooth?: number[];
  temp?: number[];
  timeStream?: number[];
} {
  const pick = (key: string): number[] | undefined => {
    const arr = rawRoute?.[key]?.data;
    return Array.isArray(arr) ? arr : undefined;
  };
  return {
    heartrate: pick('heartrate'),
    velocitySmooth: pick('velocity_smooth'),
    temp: pick('temp'),
    timeStream: pick('time'),
  };
}
