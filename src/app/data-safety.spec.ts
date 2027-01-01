import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of } from 'rxjs';
import type { MockInstance } from 'vitest';
import { ActivitiesPageComponent } from './activities/activities-page.component';
import { ActivityDetailPanelComponent } from './activities/activity-detail-panel.component';
import { ExtensionBridgeService } from './extension/extension-bridge.service';
import { ConfirmService } from './shared/confirm.service';
import { DataRefreshService } from './shared/data-refresh.service';
import { MapLibreService } from './map/maplibre.service';
import { SettingsPage } from './shared/settings-page.component';
import { ToastService } from './shared/toast.service';
import { TrailroamDatabase } from './storage/db';
import { LocalDataService } from './storage/local-data.service';
import { SyncHistoryService } from './storage/sync-history.service';
import { createRepositories, type TrailroamRepositories } from './storage/repositories';
import {
  TRAILROAM_DATABASE,
  TRAILROAM_REPOSITORIES,
} from './storage/repositories/repositories.token';
import type { ActivityRecord } from './storage/storage.models';
import { StravaSessionService } from './strava/strava-session.service';

const NOW = '2026-06-01T08:00:00.000Z';
const TRACK: [number, number][] = [
  [19.94, 50.06],
  [19.95, 50.07],
  [19.96, 50.08],
];

function activity(id: string, overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id,
    provider: 'strava',
    providerActivityId: id.replace('strava:', ''),
    name: `Activity ${id}`,
    sportType: 'Ride',
    activityCategory: 'ride',
    startDate: NOW,
    hasRoute: true,
    routeSyncStatus: 'route_synced',
    importedAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** Runs the real components and services against a real (in-memory) database. */
describe('Local data safety', () => {
  let db: TrailroamDatabase;
  let repos: TrailroamRepositories;
  const toast = vi.fn();
  const openExternal = vi.fn();
  const startStravaSync = vi.fn();
  const reloadApp = vi.fn();
  const fetchActivityRoute = vi.fn();
  const click = { stopPropagation: () => undefined } as MouseEvent;

  beforeEach(async () => {
    Dexie.dependencies.indexedDB = indexedDB;
    Dexie.dependencies.IDBKeyRange = IDBKeyRange;
    db = new TrailroamDatabase(`trailroam_safety_${Date.now()}_${Math.random()}`);
    repos = createRepositories(db);
    vi.clearAllMocks();
    fetchActivityRoute.mockResolvedValue({
      success: true,
      coordinates: TRACK,
      elevations: [200, 210, 220],
      heartrate: [100, 120, 140],
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: TRAILROAM_DATABASE, useValue: db },
        { provide: TRAILROAM_REPOSITORIES, useValue: repos },
        { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({})) } },
        { provide: ConfirmService, useValue: { confirm: vi.fn().mockResolvedValue(true) } },
        { provide: ToastService, useValue: { show: toast } },
        // The detail panel draws a map, which needs WebGL. It never becomes ready here.
        { provide: MapLibreService, useValue: { createMap: () => new Promise(() => undefined) } },
        { provide: StravaSessionService, useValue: { fetchActivityRoute } },
      ],
    });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await db.delete();
  });

  function useBridgeDouble(): void {
    TestBed.overrideProvider(ExtensionBridgeService, {
      useValue: { openExternal, startStravaSync, reloadApp },
    });
  }

  async function store(record: ActivityRecord): Promise<void> {
    const ids = { activityId: record.id, providerActivityId: record.providerActivityId };
    const dates = { syncedAt: NOW, updatedAt: NOW };
    await repos.activities.put(record);
    await repos.activityRoutes.put({
      ...ids,
      ...dates,
      simplifiedCoordinates: TRACK,
      simplifiedPointCount: 3,
      pointCount: 3,
    });
    await repos.routeGeometry.put({ ...ids, ...dates, coordinates: TRACK });
  }

  async function storedIds(): Promise<{ activities: string[]; routes: string[]; tracks: string[] }> {
    return {
      activities: (await repos.activities.list()).map((a) => a.id).sort(),
      routes: (await repos.activityRoutes.list()).map((r) => r.activityId).sort(),
      tracks: (await repos.routeGeometry.list()).map((g) => g.activityId).sort(),
    };
  }

  const only = (...ids: string[]) => ({ activities: ids, routes: ids, tracks: ids });

  describe('deleting activities', () => {
    beforeEach(async () => {
      useBridgeDouble();
      await store(activity('strava:1'));
      await store(activity('strava:2'));
      await store(activity('strava:3'));
    });

    it('removes the GPS track when deleting from the Logbook menu', async () => {
      const page = TestBed.createComponent(ActivitiesPageComponent).componentInstance as any;
      await page.deleteActivity(click, activity('strava:1'));
      expect(await storedIds()).toEqual(only('strava:2', 'strava:3'));
    });

    it('removes the GPS tracks when deleting a selection', async () => {
      const page = TestBed.createComponent(ActivitiesPageComponent).componentInstance as any;
      page.toggleSelection('strava:1');
      page.toggleSelection('strava:2');
      await page.deleteSelected();
      expect(await storedIds()).toEqual(only('strava:3'));
    });

    it('removes the GPS track when deleting from the detail panel', async () => {
      const fixture = TestBed.createComponent(ActivityDetailPanelComponent);
      fixture.componentRef.setInput('activity', activity('strava:1'));
      await (fixture.componentInstance as any).deleteActivity(click);
      expect(await storedIds()).toEqual(only('strava:2', 'strava:3'));
    });

    it('removes the GPS tracks on clear and re-sync', async () => {
      const page = TestBed.createComponent(SettingsPage).componentInstance as any;
      await page.clearAndResync();
      expect(await storedIds()).toEqual(only());
    });

    it.each(['Logbook', 'detail panel'])(
      'deletes an imported file marked as planned from the %s',
      async (place) => {
        const plan = activity('imported-plan', { provider: 'local', activityStatus: 'planned' });
        await store(plan);
        if (place === 'Logbook') {
          const page = TestBed.createComponent(ActivitiesPageComponent).componentInstance as any;
          await page.deleteActivity(click, plan);
        } else {
          const fixture = TestBed.createComponent(ActivityDetailPanelComponent);
          fixture.componentRef.setInput('activity', plan);
          await (fixture.componentInstance as any).deleteActivity(click);
        }
        expect(await storedIds()).toEqual(only('strava:1', 'strava:2', 'strava:3'));
      },
    );
  });

  it('removes only the tracks left behind by activities deleted in older versions', async () => {
    await store(activity('strava:1'));
    await store(activity('strava:2'));
    await repos.activities.delete('strava:2');
    await repos.activities.deleteOrphanedTracks();
    expect(await storedIds()).toEqual(only('strava:1'));
  });

  it('deletes everything, including preferences kept outside the database', async () => {
    useBridgeDouble();
    await store(activity('strava:1'));
    await repos.settings.getOrCreateDefault();
    await repos.savedPlaces.put({
      id: 'place:1', name: 'Home', latitude: 50, longitude: 19, createdAt: NOW, updatedAt: NOW,
    });
    await repos.trails.put({
      id: 'trail:1', name: 'Trail', activityIds: ['strava:1'], createdAt: NOW, updatedAt: NOW,
    });
    localStorage.setItem('trailroam_map_recent_searches', '[]');
    const page = TestBed.createComponent(SettingsPage).componentInstance as any;
    await page.deleteAllData();
    const counts = await Promise.all(db.tables.map((table) => table.count()));
    expect(counts.every((count) => count === 0)).toBe(true);
    expect(localStorage.length).toBe(0);
    expect(reloadApp).toHaveBeenCalledOnce();
  });

  it('keeps everything when deleting all data is not confirmed', async () => {
    useBridgeDouble();
    await store(activity('strava:1'));
    vi.mocked(TestBed.inject(ConfirmService).confirm).mockResolvedValue(false);
    const page = TestBed.createComponent(SettingsPage).componentInstance as any;
    await page.deleteAllData();
    expect(await storedIds()).toEqual(only('strava:1'));
    expect(reloadApp).not.toHaveBeenCalled();
  });

  describe('retrying routes', () => {
    it('stores the full track when retrying one activity from the Logbook', async () => {
      useBridgeDouble();
      const record = activity('strava:1', { hasRoute: false, routeSyncStatus: 'route_failed' });
      await repos.activities.put(record);
      const page = TestBed.createComponent(ActivitiesPageComponent).componentInstance as any;
      await page.retrySyncRoute(click, record);
      expect((await repos.routeGeometry.get('strava:1'))?.coordinates).toEqual(TRACK);
      expect((await repos.activities.get('strava:1'))?.averageHeartrateBpm).toBe(120);
    });

    it('stores the full track for routes retried at the end of a sync', async () => {
      const addListener = vi.fn();
      vi.stubGlobal('chrome', { runtime: { onMessage: { addListener } } });
      const bridge = TestBed.inject(ExtensionBridgeService);
      bridge.init({
        onSyncDone: vi.fn(),
        onSyncSummaryNeedsUpdate: vi.fn(),
        onLastSyncLabelNeedsUpdate: vi.fn(),
      });
      await repos.activities.put(
        activity('strava:1', { hasRoute: false, routeSyncStatus: 'not_attempted' }),
      );
      await new Promise((resolve) =>
        addListener.mock.calls[0][0](
          { type: 'TRAILROAM_STORE_ACTIVITIES', payload: { isFinalBatch: true } },
          {},
          resolve,
        ),
      );
      expect((await repos.activities.get('strava:1'))?.routeSyncStatus).toBe('route_synced');
      expect((await repos.routeGeometry.get('strava:1'))?.coordinates).toEqual(TRACK);
    });
  });

  describe('a running sync', () => {
    let tabs: any;
    let sendMessage: ReturnType<typeof vi.fn>;
    let send: (message: unknown) => Promise<any>;
    let bridge: ExtensionBridgeService;
    let dataRefresh: DataRefreshService;
    let report: (tabId: number, message: unknown) => void;
    const progress = {
      type: 'TRAILROAM_SYNC_PROGRESS',
      payload: { label: 'Downloading routes (3/10)...', done: 3, total: 10 },
    };
    const onSyncDone = vi.fn();
    let recordHistory: MockInstance<SyncHistoryService['record']>;
    const closeTab = (id: number) => tabs.onRemoved.addListener.mock.calls[0][0](id);
    const openInTab = (id: number, url: string) =>
      tabs.onUpdated.addListener.mock.calls[0][0](id, { url });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    beforeEach(() => {
      const event = () => ({ addListener: vi.fn() });
      tabs = {
        create: vi.fn().mockResolvedValue({ id: 7 }),
        get: vi.fn().mockResolvedValue({ url: 'https://www.strava.com/dashboard?trailroamSync=true' }),
        remove: vi.fn().mockResolvedValue(undefined),
        onRemoved: event(),
        onUpdated: event(),
      };
      const onMessage = event();
      sendMessage = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal('chrome', { runtime: { onMessage, sendMessage }, tabs });
      recordHistory = vi.spyOn(TestBed.inject(SyncHistoryService), 'record');
      bridge = TestBed.inject(ExtensionBridgeService);
      bridge.init({ onSyncDone, onSyncSummaryNeedsUpdate: vi.fn(), onLastSyncLabelNeedsUpdate: vi.fn() });
      send = (message) =>
        new Promise((resolve) => onMessage.addListener.mock.calls[0][0](message, {}, resolve));
      report = (tabId, message) =>
        onMessage.addListener.mock.calls[0][0](message, { tab: { id: tabId } }, vi.fn());
      dataRefresh = TestBed.inject(DataRefreshService);
      // The app's own callback, which hides the banner.
      onSyncDone.mockImplementation(() => dataRefresh.completeSync());
    });

    // The sync history is written in the background after a lost tab. Let it finish, or the
    // database closes underneath it on a slow machine.
    afterEach(async () => {
      await Promise.all(recordHistory.mock.results.map((result) => result.value));
    });

    const finalBatch = { type: 'TRAILROAM_STORE_ACTIVITIES', payload: { isFinalBatch: true } };

    it('ends when the Strava tab is closed, and ignores other tabs', async () => {
      await bridge.startStravaSync();
      closeTab(8);
      await settle();
      expect(onSyncDone).not.toHaveBeenCalled();
      closeTab(7);
      await settle();
      expect(onSyncDone).toHaveBeenCalledOnce();
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('closed'), expect.anything());
      expect(await repos.syncHistory.list()).toMatchObject([{ status: 'cancelled' }]);
    });

    it('ends and leaves the tab open when Strava asks for a login', async () => {
      await bridge.startStravaSync();
      openInTab(7, 'https://www.strava.com/dashboard?trailroamSync=true');
      await settle();
      expect(onSyncDone).not.toHaveBeenCalled();
      openInTab(7, 'https://www.strava.com/login');
      await settle();
      expect(onSyncDone).toHaveBeenCalledOnce();
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('Log in'), expect.anything());
      expect(tabs.remove).not.toHaveBeenCalled();
    });

    it('does not report a finished sync as interrupted when its tab is closed', async () => {
      await bridge.startStravaSync();
      const stored = send(finalBatch);
      closeTab(7);
      await stored;
      await settle();
      expect(toast).not.toHaveBeenCalled();
      expect(await repos.syncHistory.list()).toMatchObject([{ status: 'completed' }]);
    });

    it('stops on request, closes its tab and is not recorded as complete', async () => {
      await repos.activities.put(
        activity('strava:1', { hasRoute: false, routeSyncStatus: 'not_attempted' }),
      );
      await bridge.startStravaSync();
      await bridge.stopStravaSync();
      expect(tabs.remove).toHaveBeenCalledWith(7);
      expect(onSyncDone).toHaveBeenCalledOnce();
      await send(finalBatch);
      expect(fetchActivityRoute).not.toHaveBeenCalled();
      expect(await repos.syncState.get()).toBeUndefined();
      expect(await repos.syncHistory.list()).toMatchObject([{ status: 'cancelled' }]);
    });

    it('can start again after being stopped', async () => {
      await bridge.startStravaSync();
      await bridge.stopStravaSync();
      await bridge.startStravaSync('missing_routes');
      await send(finalBatch);
      expect((await repos.syncState.get())?.status).toBe('completed');
    });

    it('shows the progress of a sync started from another page, and can stop it', async () => {
      report(7, progress);
      expect(dataRefresh.syncInProgress()).toBe(true);
      expect(dataRefresh.syncProgressLabel()).toBe('Downloading routes (3/10)...');
      expect(dataRefresh.syncProgressCount()).toEqual({ done: 3, total: 10 });

      await bridge.stopStravaSync();
      expect(sendMessage).toHaveBeenCalledWith({ type: 'TRAILROAM_SYNC_DONE' });
      expect(tabs.remove).toHaveBeenCalledWith(7);
      expect(dataRefresh.syncInProgress()).toBe(false);
    });

    it('shows a sync that was already running when the page opened', async () => {
      tabs.query = vi.fn().mockResolvedValue([
        { id: 5, url: 'https://www.strava.com/dashboard' },
        { id: 6, url: 'https://www.strava.com/dashboard?trailroamSync=true' },
        { id: 7, url: 'https://www.strava.com/dashboard?trailroamSync=true' },
      ]);
      // Tab 6 has finished its sync but is still open.
      tabs.sendMessage = vi.fn(async (id: number) => (id === 7 ? progress.payload : null));
      bridge.init({ onSyncDone, onSyncSummaryNeedsUpdate: vi.fn(), onLastSyncLabelNeedsUpdate: vi.fn() });
      await settle();
      expect(dataRefresh.syncProgressLabel()).toBe('Downloading routes (3/10)...');
      expect(tabs.sendMessage).not.toHaveBeenCalledWith(5, expect.anything());
      closeTab(7);
      await settle();
      expect(dataRefresh.syncInProgress()).toBe(false);
    });

    it('ignores late progress from a stopped sync, but shows the next one', async () => {
      await bridge.startStravaSync();
      await bridge.stopStravaSync();
      report(7, progress);
      expect(dataRefresh.syncInProgress()).toBe(false);
      report(9, progress);
      expect(dataRefresh.syncInProgress()).toBe(true);
    });

    it('ends quietly when the sync is stopped from another page', async () => {
      await bridge.startStravaSync();
      report(7, { type: 'TRAILROAM_SYNC_DONE' });
      closeTab(7);
      await settle();
      expect(dataRefresh.syncInProgress()).toBe(false);
      expect(toast).not.toHaveBeenCalled();
      expect(await repos.syncHistory.list()).toEqual([]);
    });

    it('says why the Strava tab gave up', async () => {
      await bridge.startStravaSync();
      report(7, { type: 'TRAILROAM_SYNC_DONE', payload: { message: 'offline' } });
      expect(toast).toHaveBeenCalledWith('The sync stopped: offline', expect.anything());
      expect(dataRefresh.syncInProgress()).toBe(false);
    });

    it('asks again for synced routes that lack their full track, but not for local files', async () => {
      await store(activity('strava:1'));
      await repos.activities.put(activity('strava:2'));
      await repos.activities.put(activity('file', { provider: 'local' }));
      const response = await send({ type: 'TRAILROAM_GET_MISSING_ACTIVITIES' });
      expect(response).toEqual({ activityIds: ['2'] });
    });
  });

  describe('backup and restore', () => {
    it('reports damaged records before restoring', async () => {
      await store(activity('strava:1'));
      const service = TestBed.inject(LocalDataService);
      const backup = await service.backup();
      backup.activities.push({ id: 'broken' });
      expect(service.previewRestore(backup)).toEqual({ activities: 1, unreadable: 1 });
    });

    it('keeps the current library when a restore fails part-way', async () => {
      await store(activity('strava:1'));
      const service = TestBed.inject(LocalDataService);
      const backup = await service.backup();
      vi.spyOn(repos.routeGeometry, 'put').mockRejectedValue(new Error('disk full'));
      await expect(service.restore(backup)).rejects.toThrow('disk full');
      expect(await storedIds()).toEqual(only('strava:1'));
    });

    it('rejects a backup whose activities are all unreadable without touching the library', async () => {
      await store(activity('strava:1'));
      const service = TestBed.inject(LocalDataService);
      const backup = { ...(await service.backup()), activities: [{ id: 'broken' }] };
      await expect(service.restore(backup)).rejects.toThrow('none of its activities');
      expect(await storedIds()).toEqual(only('strava:1'));
    });

    it('tells the user when a backup cannot be created', async () => {
      useBridgeDouble();
      const page = TestBed.createComponent(SettingsPage).componentInstance as any;
      vi.spyOn(TestBed.inject(LocalDataService), 'backup').mockRejectedValue(
        new RangeError('Invalid string length'),
      );
      await page.backupLocalData().catch(() => undefined);
      expect(toast).toHaveBeenCalledWith(expect.stringContaining('too large'), expect.anything());
    });
  });
});
