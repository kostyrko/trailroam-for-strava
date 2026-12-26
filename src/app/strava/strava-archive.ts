import { sportTypeFromLabel } from '../shared/activity-category';

/** One activity listed in the `activities.csv` of a Strava account archive. */
export interface StravaArchiveActivity {
  id: string;
  name: string;
  /** Undefined when the archive is in a language whose sport names we don't know. */
  sportType?: string;
  /** ISO 8601. Undefined when the date is written in a language we can't read. */
  startDate?: string;
  /** Path of the recorded track inside the archive, if there is one. */
  fileName?: string;
  distanceMeters?: number;
  movingTimeSeconds?: number;
  elapsedTimeSeconds?: number;
  totalElevationGainMeters?: number;
  averageSpeedMetersPerSecond?: number;
  maxSpeedMetersPerSecond?: number;
  averageHeartrateBpm?: number;
  maxHeartrateBpm?: number;
}

const TRACK_FILE = /^activities\/.+\.(gpx|fit|tcx)(\.gz)?$/i;

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    cell = '';
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') endRow();
    else if (char !== '\r') cell += char;
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

/**
 * Reads the activity list. Strava doesn't document the format, and column names may be translated.
 * Only the leading id, date, name and type columns are then taken by position, the track file is
 * recognised by its path, and everything else is left to the track itself.
 */
export function readArchiveActivities(csv: string): StravaArchiveActivity[] {
  const [header, ...rows] = parseCsv(csv.replace(/^\uFEFF/, ''));
  if (!header) return [];
  const names = header.map((name) => name.trim().toLowerCase());
  const english = names.includes('activity id');
  const column = (name: string, fallback = -1) => {
    const index = names.indexOf(name);
    return index >= 0 ? index : fallback;
  };
  const idColumn = column('activity id', 0);
  const dateColumn = column('activity date', 1);
  const nameColumn = column('activity name', 2);
  const typeColumn = column('activity type', 3);
  // Some names appear twice: first rounded for display, then exact in metres and seconds.
  const distanceColumns = names.flatMap((name, index) => (name === 'distance' ? [index] : []));
  const exactDistance = distanceColumns.length > 1;

  return rows.flatMap((row) => {
    const id = row[idColumn]?.trim() ?? '';
    if (!/^\d+$/.test(id)) return [];
    const number = (index: number) => {
      const text = row[index]?.trim();
      const value = text ? Number(text) : NaN;
      return Number.isFinite(value) && value >= 0 ? value : undefined;
    };
    const last = (name: string) => number(names.lastIndexOf(name));
    const heart = (name: string) => last(name) || undefined;
    const label = row[typeColumn]?.trim() ?? '';
    return [
      {
        id,
        name: row[nameColumn]?.trim() || 'Activity',
        sportType: sportTypeFromLabel(label) ?? (english ? label.replace(/[^A-Za-z]/g, '') || undefined : undefined),
        startDate: readArchiveDate(row[dateColumn]),
        fileName: row.map((cell) => cell.trim()).find((cell) => TRACK_FILE.test(cell)),
        distanceMeters: exactDistance ? number(distanceColumns[distanceColumns.length - 1]) : undefined,
        movingTimeSeconds: last('moving time'),
        elapsedTimeSeconds: last('elapsed time'),
        totalElevationGainMeters: last('elevation gain'),
        averageSpeedMetersPerSecond: last('average speed'),
        maxSpeedMetersPerSecond: last('max speed'),
        averageHeartrateBpm: heart('average heart rate'),
        maxHeartrateBpm: heart('max heart rate'),
      },
    ];
  });
}

/** Dates look like "Nov 5, 2023, 7:12:03 AM" and are in UTC. */
function readArchiveDate(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const time = Date.parse(`${text.replace(/\s+/g, ' ').trim()} UTC`);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}
