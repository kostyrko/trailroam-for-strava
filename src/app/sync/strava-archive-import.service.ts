import { Injectable, inject, signal } from '@angular/core';
import { ActivityParserService, type ParsedActivity } from '../shared/activity-parser.service';
import { mapSportTypeToCategory } from '../shared/activity-category';
import { DataRefreshService } from '../shared/data-refresh.service';
import { ToastService } from '../shared/toast.service';
import { gunzip, listZipEntries, readZipEntry, type ZipEntry } from '../shared/zip-reader';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { SyncHistoryService } from '../storage/sync-history.service';
import type { ActivityRecord } from '../storage/storage.models';
import {
  calculateBounds,
  isValidCoordinate,
  simplifyCoordinates,
} from '../strava/route-coordinate-utils';
import { readArchiveActivities, type StravaArchiveActivity } from '../strava/strava-archive';

export interface ArchiveImportResult {
  added: number;
  /** Activities that were already here without a track and got one from the archive. */
  tracksAdded: number;
  alreadyHere: number;
  withoutGps: number;
  unreadable: number;
  stopped: boolean;
}

type Track = Pick<ParsedActivity, 'coordinates' | 'elevations' | 'cumulativeDistances'>;

/**
 * Imports the ZIP that Strava sends when a user downloads their account data. Activities get the
 * same ids as synced ones, so the archive and the sync complete each other without duplicates.
 */
@Injectable({ providedIn: 'root' })
export class StravaArchiveImportService {
  private readonly repositories = inject(TRAILROAM_REPOSITORIES);
  private readonly parser = inject(ActivityParserService);
  private readonly dataRefresh = inject(DataRefreshService);
  private readonly toast = inject(ToastService);
  private readonly history = inject(SyncHistoryService);

  readonly running = signal(false);
  private stopRequested = false;

  stop(): void {
    this.stopRequested = true;
  }

  /** Imports the archive, shows progress in the app and reports the result to the user. */
  async run(file: Blob): Promise<void> {
    if (this.dataRefresh.syncInProgress()) {
      this.toast.show('Wait for the current sync to finish, then import the archive.', 6000);
      return;
    }
    this.running.set(true);
    this.stopRequested = false;
    this.dataRefresh.startSync('Reading the Strava archive...');
    try {
      const result = await this.importArchive(file);
      this.toast.show(describeResult(result), 12_000);
      await this.history.record('import_strava_archive', {
        importedCount: result.added,
        updatedCount: result.tracksAdded,
        routesSyncedCount: result.tracksAdded + result.added - result.withoutGps,
        skippedCount: result.alreadyHere,
        failedCount: result.unreadable,
        rateLimitedCount: 0,
        status: result.stopped ? 'cancelled' : 'completed',
      });
    } catch (error) {
      console.error('Strava archive import failed', error);
      this.toast.show(
        error instanceof ArchiveError
          ? error.message
          : 'Could not finish importing the archive. Activities imported so far were kept. Try again.',
        10_000,
      );
    } finally {
      this.running.set(false);
      this.dataRefresh.completeSync();
    }
  }

  private async importArchive(file: Blob): Promise<ArchiveImportResult> {
    const { entries, activities } = await this.openArchive(file);
    const existing = new Map(
      (await this.repositories.activities.list()).map((activity) => [activity.id, activity]),
    );
    const withTrack = new Set(await this.repositories.routeGeometry.listIds());
    const result: ArchiveImportResult = {
      added: 0, tracksAdded: 0, alreadyHere: 0, withoutGps: 0, unreadable: 0, stopped: false,
    };

    for (const [index, listed] of activities.entries()) {
      if (this.stopRequested) {
        result.stopped = true;
        break;
      }
      this.dataRefresh.updateSync(
        `Importing the Strava archive (${index}/${activities.length})...`,
        { done: index, total: activities.length },
      );
      const id = `strava:${listed.id}`;
      const current = existing.get(id);
      if (current && ((current.hasRoute && withTrack.has(id)) || !listed.fileName)) {
        result.alreadyHere++;
        continue;
      }

      const track = await this.readTrack(file, entries, listed);
      const usable = track !== 'none' && track !== 'unreadable';
      if (current) {
        if (!usable) {
          if (track === 'unreadable') result.unreadable++;
          else result.alreadyHere++;
          continue;
        }
        await this.store(withRoute(current), track);
        result.tracksAdded++;
        continue;
      }

      const record = buildRecord(id, listed, track);
      if (!record) {
        result.unreadable++;
        continue;
      }
      await this.store(record, usable ? track : undefined);
      existing.set(id, record);
      result.added++;
      if (!usable) result.withoutGps++;
    }
    return result;
  }

  private async openArchive(
    file: Blob,
  ): Promise<{ entries: Map<string, ZipEntry>; activities: StravaArchiveActivity[] }> {
    let list: ZipEntry[];
    try {
      list = await listZipEntries(file);
    } catch {
      throw new ArchiveError('This file could not be read as a ZIP. Download the archive again.');
    }
    // Zipping an unpacked archive again adds a folder around it, and macOS adds its own copies.
    const index = list
      .filter((e) => /(^|\/)activities\.csv$/i.test(e.name) && !e.name.startsWith('__MACOSX/'))
      .sort((a, b) => a.name.length - b.name.length)[0];
    if (!index) {
      throw new ArchiveError(
        'This ZIP is not a Strava archive. It has no activities.csv file inside.',
      );
    }
    const folder = index.name.slice(0, -'activities.csv'.length);
    const entries = new Map(
      list
        .filter((entry) => entry.name.startsWith(folder))
        .map((entry) => [entry.name.slice(folder.length), entry]),
    );
    const csv = new TextDecoder().decode(await readZipEntry(file, index));
    const activities = readArchiveActivities(csv);
    if (activities.length === 0) {
      throw new ArchiveError('No activities were found in this archive.');
    }
    return { entries, activities };
  }

  private async readTrack(
    file: Blob,
    entries: Map<string, ZipEntry>,
    listed: StravaArchiveActivity,
  ): Promise<ParsedActivity | 'none' | 'unreadable'> {
    if (!listed.fileName) return 'none';
    const entry = entries.get(listed.fileName);
    if (!entry) return 'unreadable';
    try {
      let data = await readZipEntry(file, entry);
      let name = listed.fileName;
      if (/\.gz$/i.test(name)) {
        data = await gunzip(data);
        name = name.slice(0, -3);
      }
      const parsed = await this.parser.parseBuffer(data, name);
      if (!parsed.coordinates.every(([lng, lat]) => isValidCoordinate(lng, lat))) {
        return 'unreadable';
      }
      return parsed.coordinates.length >= 2 ? parsed : 'none';
    } catch (error) {
      // Indoor workouts have a file too, just without positions.
      return error instanceof Error && error.message.includes('no usable GPS track')
        ? 'none'
        : 'unreadable';
    }
  }

  private async store(activity: ActivityRecord, track?: Track): Promise<void> {
    await this.repositories.atomically(async () => {
      await this.repositories.activities.put(activity);
      if (!track) return;
      const now = activity.updatedAt;
      const ids = { activityId: activity.id, providerActivityId: activity.providerActivityId };
      const simplified = simplifyCoordinates(track.coordinates);
      await this.repositories.activityRoutes.put({
        ...ids,
        simplifiedCoordinates: simplified,
        simplifiedPointCount: simplified.length,
        pointCount: track.coordinates.length,
        bounds: calculateBounds(track.coordinates),
        syncedAt: now,
        updatedAt: now,
      });
      await this.repositories.routeGeometry.put({
        ...ids,
        coordinates: track.coordinates,
        elevations: track.elevations.some((e) => e !== 0) ? track.elevations : undefined,
        cumulativeDistances: track.cumulativeDistances,
        syncedAt: now,
        updatedAt: now,
      });
    });
  }
}

/** An error whose message is meant for the user. */
class ArchiveError extends Error {}

function withRoute(activity: ActivityRecord): ActivityRecord {
  return {
    ...activity,
    hasRoute: true,
    routeSyncStatus: 'route_synced',
    updatedAt: new Date().toISOString(),
  };
}

function buildRecord(
  id: string,
  listed: StravaArchiveActivity,
  track: ParsedActivity | 'none' | 'unreadable',
): ActivityRecord | null {
  const parsed = typeof track === 'string' ? undefined : track;
  const startDate = listed.startDate ?? recordedStart(parsed);
  if (!startDate) return null;
  const sportType = listed.sportType ?? parsed?.suggestedSportType ?? 'Workout';
  const now = new Date().toISOString();
  return {
    id,
    provider: 'strava',
    providerActivityId: listed.id,
    name: listed.name,
    sportType,
    activityCategory: mapSportTypeToCategory(sportType),
    startDate,
    distanceMeters: listed.distanceMeters ?? parsed?.totalDistanceMeters,
    movingTimeSeconds: listed.movingTimeSeconds ?? parsed?.movingTimeSeconds,
    elapsedTimeSeconds: listed.elapsedTimeSeconds ?? parsed?.elapsedTimeSeconds,
    totalElevationGainMeters:
      listed.totalElevationGainMeters ?? parsed?.totalElevationGainMeters,
    averageSpeedMetersPerSecond:
      listed.averageSpeedMetersPerSecond ?? parsed?.averageSpeedMetersPerSecond,
    maxSpeedMetersPerSecond: listed.maxSpeedMetersPerSecond,
    averageHeartrateBpm: listed.averageHeartrateBpm ?? parsed?.averageHeartRateBpm,
    maxHeartrateBpm: listed.maxHeartrateBpm ?? parsed?.maxHeartRateBpm,
    hasRoute: !!parsed,
    // "Sync missing routes" fetches the track from Strava if the archive's copy can't be read.
    routeSyncStatus: parsed ? 'route_synced' : track === 'unreadable' ? 'route_failed' : 'no_route',
    sourceUrl: `https://www.strava.com/activities/${listed.id}`,
    importedAt: now,
    updatedAt: now,
  };
}

/** The parser fills in the current time for tracks without one, so a start just now means none. */
function recordedStart(parsed: ParsedActivity | undefined): string | undefined {
  if (!parsed || Date.now() - Date.parse(parsed.startTime) < 60_000) return undefined;
  return parsed.startTime;
}

export function describeResult(result: ArchiveImportResult): string {
  const parts = [`${result.added} new activities`];
  if (result.tracksAdded) parts.push(`${result.tracksAdded} missing tracks added`);
  if (result.withoutGps) parts.push(`${result.withoutGps} without a GPS track`);
  if (result.alreadyHere) parts.push(`${result.alreadyHere} already here`);
  if (result.unreadable) parts.push(`${result.unreadable} could not be read`);
  return `${result.stopped ? 'Import stopped' : 'Archive imported'}: ${parts.join(', ')}.`;
}
