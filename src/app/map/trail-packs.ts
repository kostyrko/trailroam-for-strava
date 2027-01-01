/** Countries with marked trails to download. */
export const TRAIL_COUNTRIES = [
  { id: 'poland', name: 'Poland' },
  { id: 'czech_republic', name: 'Czechia' },
  { id: 'slovakia', name: 'Slovakia' },
  { id: 'germany', name: 'Germany' },
  { id: 'austria', name: 'Austria' },
  { id: 'slovenia', name: 'Slovenia' },
  { id: 'italy', name: 'Italy' },
] as const;

export type TrailCountryId = (typeof TRAIL_COUNTRIES)[number]['id'];

/** Where the files made by `scripts/trails` are published. */
export const TRAIL_PACKS_URL = 'https://kostyrko.github.io/trailroam-trails/';

/** The same files as one zip for each country, to download by hand. */
export const TRAIL_FILES_URL = 'https://github.com/kostyrko/trailroam-trails/releases/latest';

export interface TrailPackEntry {
  version: string;
  bytes: number;
  /** Folder of this country's files, ending with a slash, when it is not next to `index.json`. */
  url?: string;
}

/** `index.json`: what can be downloaded now. */
export type TrailPackIndex = Partial<Record<TrailCountryId, TrailPackEntry>>;

/** What the trail data says about one marked trail. Absent fields are unknown, never zero. */
export interface MarkedTrail {
  /** OpenStreetMap relation. */
  i: number;
  /** Colour name, or `other`. */
  c: string;
  /** The painted mark, as an `osmc:symbol` value. */
  m?: string;
  name?: string;
  /** Who looks after the trail. */
  op?: string;
  ref?: string;
  km?: number;
  /** Climb and descent in metres, walking from the lower end. */
  up?: number;
  down?: number;
  /** Estimated walking minutes from the lower end, and back. */
  min?: number;
  back?: number;
  top?: number;
  /** Heights at even distances from the lower end. */
  prof?: number[];
  /** Hardest section on the SAC hiking scale, 1 to 6. */
  sac?: number;
  /** Percent of the trail with a hard surface. */
  paved?: number;
  /** Percent of the trail where cycling is not allowed. */
  nobike?: number;
  /** Zoom 12 tiles that hold the trail: x and y, each as a step from the previous tile. */
  t: number[];
}
