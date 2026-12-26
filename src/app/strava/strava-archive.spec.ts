import { parseCsv, readArchiveActivities } from './strava-archive';

const HEADER =
  'Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Max Heart Rate,Filename,Elapsed Time,Moving Time,Distance,Average Speed,Elevation Gain';

describe('parseCsv', () => {
  it('handles quotes, commas and line breaks inside a cell', () => {
    expect(parseCsv('a,"b, ""c""\nd",e\r\n1,2,3\n')).toEqual([
      ['a', 'b, "c"\nd', 'e'],
      ['1', '2', '3'],
    ]);
  });
});

describe('readArchiveActivities', () => {
  it('reads an English archive in metres, seconds and UTC', () => {
    const [activity] = readArchiveActivities(
      `\uFEFF${HEADER}\n42,"Nov 5, 2023, 7:12:03 AM",Morning Ride,Ride,,3700,25.4,170,activities/99.fit.gz,3700,3500,25400.5,7.2,310`,
    );
    expect(activity).toMatchObject({
      id: '42',
      name: 'Morning Ride',
      sportType: 'Ride',
      startDate: '2023-11-05T07:12:03.000Z',
      fileName: 'activities/99.fit.gz',
      distanceMeters: 25400.5,
      elapsedTimeSeconds: 3700,
      movingTimeSeconds: 3500,
      averageSpeedMetersPerSecond: 7.2,
      totalElevationGainMeters: 310,
      maxHeartrateBpm: 170,
    });
  });

  it('leaves out the distance when only the rounded one is there', () => {
    const [activity] = readArchiveActivities(
      'Activity ID,Activity Date,Activity Name,Activity Type,Distance\n1,"Nov 5, 2023, 7:12:03 AM",Run,Run,5.2',
    );
    expect(activity.distanceMeters).toBeUndefined();
  });

  it('reads the leading columns and the track of an archive in another language', () => {
    const [activity] = readArchiveActivities(
      'Identyfikator aktywności,Data aktywności,Nazwa aktywności,Rodzaj aktywności,Plik\n7,"5 lis 2023, 07:12:03",Poranna jazda,Jazda,activities/7.gpx',
    );
    expect(activity).toMatchObject({
      id: '7',
      name: 'Poranna jazda',
      fileName: 'activities/7.gpx',
      sportType: undefined,
      startDate: undefined,
    });
  });

  it('skips rows without an activity id', () => {
    expect(readArchiveActivities(`${HEADER}\n,,,\nabc,x,y,z`)).toEqual([]);
    expect(readArchiveActivities('')).toEqual([]);
  });
});
