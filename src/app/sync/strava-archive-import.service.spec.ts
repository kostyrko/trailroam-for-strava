import { TestBed } from '@angular/core/testing';
import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import JSZip from 'jszip';
import { DataRefreshService } from '../shared/data-refresh.service';
import { ToastService } from '../shared/toast.service';
import { TrailroamDatabase } from '../storage/db';
import { createRepositories, type TrailroamRepositories } from '../storage/repositories';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { StravaArchiveImportService } from './strava-archive-import.service';

const HEADER = 'Activity ID,Activity Date,Activity Name,Activity Type,Filename,Distance,Distance';
const row = (id: number, file = '', type = 'Ride') =>
  `${id},"Nov ${id}, 2023, 7:00:00 AM",Activity ${id},${type},${file},10.0,10000`;

const gpx = (lat = 50) => `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>T</name><trkseg>
${[0, 1, 2]
  .map((i) => `<trkpt lat="${lat + i / 1000}" lon="19"><ele>${200 + i}</ele><time>2023-11-05T07:0${i}:00Z</time></trkpt>`)
  .join('')}
</trkseg></trk></gpx>`;

// Strava's TCX files start with spaces before the XML declaration.
const tcx = `          <?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Biking"><Id>2023-11-05T07:00:00Z</Id><Lap StartTime="2023-11-05T07:00:00Z"><Track>
${[0, 1, 2]
  .map((i) => `<Trackpoint><Time>2023-11-05T07:0${i}:00Z</Time><Position><LatitudeDegrees>${50 + i / 1000}</LatitudeDegrees><LongitudeDegrees>19</LongitudeDegrees></Position></Trackpoint>`)
  .join('')}
</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;

async function gzip(content: string): Promise<Uint8Array> {
  const stream = new Response(content).body!.pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function archive(files: Record<string, string | Uint8Array>): Promise<Blob> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  return new Blob([(await zip.generateAsync({ type: 'uint8array' })) as BlobPart]);
}

describe('StravaArchiveImportService', () => {
  let db: TrailroamDatabase;
  let repositories: TrailroamRepositories;
  let service: StravaArchiveImportService;
  const toast = { show: vi.fn() };

  beforeEach(async () => {
    Dexie.dependencies.indexedDB = indexedDB;
    Dexie.dependencies.IDBKeyRange = IDBKeyRange;
    db = new TrailroamDatabase(`archive_test_${Math.random()}`);
    await db.open();
    repositories = createRepositories(db);
    toast.show.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: TRAILROAM_REPOSITORIES, useValue: repositories },
        { provide: ToastService, useValue: toast },
      ],
    });
    service = TestBed.inject(StravaArchiveImportService);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    db.close();
    await db.delete();
  });

  it('imports activities with their tracks under the ids the sync uses', async () => {
    await service.run(
      await archive({
        'activities.csv': [HEADER, row(1, 'activities/1.gpx.gz'), row(2, 'activities/2.tcx.gz'), row(3, '', 'Yoga')].join('\n'),
        'activities/1.gpx.gz': await gzip(gpx()),
        'activities/2.tcx.gz': await gzip(tcx),
        'media/photo.jpg': 'x',
      }),
    );

    expect(await repositories.activities.get('strava:1')).toMatchObject({
      provider: 'strava',
      providerActivityId: '1',
      name: 'Activity 1',
      sportType: 'Ride',
      startDate: '2023-11-01T07:00:00.000Z',
      distanceMeters: 10000,
      hasRoute: true,
      routeSyncStatus: 'route_synced',
      sourceUrl: 'https://www.strava.com/activities/1',
    });
    expect((await repositories.routeGeometry.get('strava:1'))?.coordinates).toHaveLength(3);
    expect((await repositories.activityRoutes.get('strava:2'))?.pointCount).toBe(3);
    expect(await repositories.activities.get('strava:3')).toMatchObject({
      hasRoute: false,
      routeSyncStatus: 'no_route',
    });
    expect(toast.show).toHaveBeenCalledWith(
      'Archive imported: 3 new activities, 1 without a GPS track.',
      expect.any(Number),
    );
    const [entry] = await repositories.syncHistory.list();
    expect(entry).toMatchObject({ trigger: 'import_strava_archive', importedCount: 3, status: 'completed' });
    expect(service.running()).toBe(false);
    expect(TestBed.inject(DataRefreshService).syncInProgress()).toBe(false);
  });

  it('keeps what is already here and only adds a missing track', async () => {
    await service.run(await archive({ 'activities.csv': [HEADER, row(1), row(2, 'activities/2.gpx')].join('\n'), 'activities/2.gpx': gpx() }));
    await repositories.activities.updateMetadata('strava:1', { name: 'My name', sportType: 'Run', activityStatus: 'completed' });

    await service.run(
      await archive({
        'activities.csv': [HEADER, row(1, 'activities/1.gpx'), row(2, 'activities/2.gpx')].join('\n'),
        'activities/1.gpx': gpx(),
        'activities/2.gpx': gpx(10),
      }),
    );

    expect(await repositories.activities.get('strava:1')).toMatchObject({ name: 'My name', sportType: 'Run', hasRoute: true, routeSyncStatus: 'route_synced' });
    expect((await repositories.routeGeometry.get('strava:2'))?.coordinates[0]).toEqual([19, 50]);
    expect(toast.show).toHaveBeenLastCalledWith(
      'Archive imported: 0 new activities, 1 missing tracks added, 1 already here.',
      expect.any(Number),
    );
  });

  it('keeps an activity whose track is damaged or missing, for the sync to complete', async () => {
    await service.run(
      await archive({
        'activities.csv': [HEADER, row(1, 'activities/1.gpx.gz'), row(2, 'activities/2.gpx')].join('\n'),
        'activities/1.gpx.gz': 'damaged',
      }),
    );
    for (const id of ['strava:1', 'strava:2']) {
      expect((await repositories.activities.get(id))?.routeSyncStatus).toBe('route_failed');
    }
  });

  it('reads an archive that was unpacked and zipped again on a Mac', async () => {
    await service.run(
      await archive({
        '__MACOSX/export/activities.csv': 'junk',
        'export/activities.csv': [HEADER, row(1, 'activities/1.gpx')].join('\n'),
        'export/activities/1.gpx': gpx(),
      }),
    );
    expect((await repositories.activities.get('strava:1'))?.hasRoute).toBe(true);
  });

  it('takes the start from the track when the date is in another language', async () => {
    await service.run(
      await archive({
        'activities.csv': 'Identyfikator,Data,Nazwa,Rodzaj,Plik\n7,"5 lis 2023, 07:00:00",Jazda,Jazda,activities/7.gpx',
        'activities/7.gpx': gpx(),
      }),
    );
    expect((await repositories.activities.get('strava:7'))?.startDate).toMatch(/^2023-11-05T07:00:00/);
  });

  it('shows how far the import is', async () => {
    const update = vi.spyOn(TestBed.inject(DataRefreshService), 'updateSync');
    await service.run(await archive({ 'activities.csv': [HEADER, row(1), row(2)].join('\n') }));
    expect(update).toHaveBeenLastCalledWith('Importing the Strava archive (1/2)...', { done: 1, total: 2 });
  });

  it('stops when asked and keeps what was imported', async () => {
    const put = vi.spyOn(repositories.activities, 'put');
    put.mockImplementationOnce(async (activity) => {
      service.stop();
      return db.activities.put(activity);
    });
    await service.run(await archive({ 'activities.csv': [HEADER, row(1), row(2)].join('\n') }));
    expect(await repositories.activities.count()).toBe(1);
    expect(toast.show.mock.calls[0][0]).toMatch(/^Import stopped: 1 new/);
    expect((await repositories.syncHistory.list())[0].status).toBe('cancelled');
  });

  it('explains when the file is not a Strava archive', async () => {
    await service.run(new Blob(['nope']));
    expect(toast.show.mock.lastCall![0]).toContain('could not be read as a ZIP');
    await service.run(await archive({ 'a.txt': 'x' }));
    expect(toast.show.mock.lastCall![0]).toContain('not a Strava archive');
    await service.run(await archive({ 'activities.csv': HEADER }));
    expect(toast.show.mock.lastCall![0]).toContain('No activities were found');
    expect(await repositories.activities.count()).toBe(0);
  });

  it('waits for a running sync', async () => {
    TestBed.inject(DataRefreshService).startSync('Syncing');
    await service.run(await archive({ 'activities.csv': [HEADER, row(1)].join('\n') }));
    expect(await repositories.activities.count()).toBe(0);
    expect(TestBed.inject(DataRefreshService).syncInProgress()).toBe(true);
  });
});
