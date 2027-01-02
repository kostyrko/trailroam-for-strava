type Position = [number, number];

/** GPS drifts in valleys and under trees, and the drawn trail is not exact either. */
const TOLERANCE_METERS = 40;
/** Distance between the places along the trail that are checked. */
const SAMPLE_METERS = 20;
/** Shorter matches are mostly other paths that cross the trail or start at it. */
const MIN_RUN_METERS = 120;
/** A longer jump between two points means the recording was off. */
const MAX_GAP_METERS = 500;
const METERS_PER_DEGREE = 111_195;

export interface TrailProgress {
  totalMeters: number;
  coveredMeters: number;
  /** Indexes of the tracks that follow some part of the trail. */
  tracks: number[];
}

/** How much of a trail the tracks follow, in any direction. Each part counts once. */
export function trailProgress(lines: Position[][], tracks: Position[][]): TrailProgress {
  const origin = lines[0]?.[0];
  if (!origin) return { totalMeters: 0, coveredMeters: 0, tracks: [] };
  const scale = METERS_PER_DEGREE * Math.cos((origin[1] * Math.PI) / 180);
  const project = ([lng, lat]: Position): Position => [(lng - origin[0]) * scale, (lat - origin[1]) * METERS_PER_DEGREE];

  // Each line is cut into equal pieces; the middle of a piece stands for all of it.
  const samples: Position[] = [];
  const parts: { from: number; to: number; piece: number }[] = [];
  let totalMeters = 0;
  for (const line of lines) {
    const points = line.map(project);
    const length = points.slice(1).reduce((sum, point, i) => sum + distance(points[i], point), 0);
    if (!length) continue;
    const count = Math.max(1, Math.round(length / SAMPLE_METERS));
    const from = samples.length;
    samples.push(...alongLine(points, length / count, count));
    parts.push({ from, to: samples.length, piece: length / count });
    totalMeters += length;
  }

  const grid = new Map<string, number[]>();
  const cell = (value: number) => Math.floor(value / TOLERANCE_METERS);
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  samples.forEach(([x, y], i) => {
    const key = `${cell(x)},${cell(y)}`;
    grid.set(key, [...(grid.get(key) ?? []), i]);
    west = Math.min(west, x); east = Math.max(east, x);
    south = Math.min(south, y); north = Math.max(north, y);
  });

  const covered = new Uint8Array(samples.length);
  const following: number[] = [];
  tracks.forEach((track, index) => {
    const near = new Uint8Array(samples.length);
    let touched = false;
    for (let i = 1; i < track.length; i++) {
      const a = project(track[i - 1]);
      const b = project(track[i]);
      if (Math.max(a[0], b[0]) < west - TOLERANCE_METERS || Math.min(a[0], b[0]) > east + TOLERANCE_METERS
        || Math.max(a[1], b[1]) < south - TOLERANCE_METERS || Math.min(a[1], b[1]) > north + TOLERANCE_METERS) continue;
      const length = distance(a, b);
      if (length > MAX_GAP_METERS) continue;
      const steps = Math.max(1, Math.ceil(length / (TOLERANCE_METERS / 2)));
      for (let step = 0; step <= steps; step++) {
        const x = a[0] + ((b[0] - a[0]) * step) / steps;
        const y = a[1] + ((b[1] - a[1]) * step) / steps;
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (const sample of grid.get(`${cell(x) + dx},${cell(y) + dy}`) ?? []) {
              if (near[sample] || distance(samples[sample], [x, y]) > TOLERANCE_METERS) continue;
              near[sample] = 1;
              touched = true;
            }
          }
        }
      }
    }
    if (!touched) return;
    let follows = false;
    for (const { from, to, piece } of parts) {
      for (let start = from; start < to; start++) {
        if (!near[start]) continue;
        let end = start;
        while (end < to && near[end]) end++;
        if ((end - start) * piece >= MIN_RUN_METERS || end - start === to - from) {
          covered.fill(1, start, end);
          follows ||= (end - start) * piece >= MIN_RUN_METERS;
        }
        start = end;
      }
    }
    if (follows) following.push(index);
  });

  const coveredMeters = parts.reduce(
    (sum, { from, to, piece }) => sum + covered.subarray(from, to).reduce((count, value) => count + value, 0) * piece, 0);
  // Without one real stretch, what is left are short links shared with other paths.
  return { totalMeters, coveredMeters: following.length ? coveredMeters : 0, tracks: following };
}

/** What the trail was compared with. */
export interface ComparedActivities {
  /** Activities with a GPS track. */
  tracks: number;
  /** Activities whose GPS track isn't in the library, though it may exist. */
  missing: number;
}

/** What the user is told about their activities on a trail. */
export interface ProgressSummary {
  text: string;
  /** What the text is based on. */
  detail?: string;
  /** 0 to 1. Absent when it is unknown how much of the whole trail is done. */
  share?: number;
}

/** `isWhole` is false when the map holds only a part of a long trail. */
export function summarizeProgress(
  { totalMeters, coveredMeters, tracks }: TrailProgress, isWhole: boolean, compared: ComparedActivities,
): ProgressSummary {
  const unchecked = compared.missing ? `${activities(compared.missing)} without a GPS track not checked` : undefined;
  if (!compared.tracks) return { text: 'No GPS tracks in your library yet', detail: unchecked };
  if (!totalMeters) return COULD_NOT_COMPARE;
  if (!tracks.length) {
    return { text: 'None recorded on this trail', detail: unchecked, ...(isWhole ? { share: 0 } : {}) };
  }
  const share = coveredMeters / totalMeters;
  const km = `${(coveredMeters / 1000).toFixed(1)} km`;
  const by = `in ${activities(tracks.length)}`;
  if (!isWhole) return { text: `${km} done`, detail: by };
  // The ends of a recording rarely match the ends of the trail to the metre.
  if (share >= 0.97) return { text: 'All of it done', detail: by, share: 1 };
  return { text: `${Math.max(1, Math.round(share * 100))}% done`, detail: `${km} ${by}`, share };
}

export const COULD_NOT_COMPARE: ProgressSummary = { text: 'Could not be compared' };

function activities(count: number): string {
  return `${count} ${count === 1 ? 'activity' : 'activities'}`;
}

function alongLine(points: Position[], spacing: number, count: number): Position[] {
  const result: Position[] = [];
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const length = distance(points[i - 1], points[i]);
    while (result.length < count && (result.length + 0.5) * spacing <= walked + length) {
      const t = ((result.length + 0.5) * spacing - walked) / length;
      result.push([
        points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t,
        points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t,
      ]);
    }
    walked += length;
  }
  return result;
}

function distance(a: Position, b: Position): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}
