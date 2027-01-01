import { Injectable, signal } from '@angular/core';
import {
  TRAIL_COUNTRIES,
  TRAIL_PACKS_URL,
  type MarkedTrail,
  type TrailCountryId,
  type TrailPackIndex,
} from './trail-packs';

export const TRAIL_PACK_CACHE = 'trailroam-trails';
const STORAGE_KEY = 'trailroam_marked_trails';

export interface TrailPackState {
  /** The version on this device, or null when not downloaded. */
  version: string | null;
  shown: boolean;
  /** 0 to 1 while downloading. */
  progress: number | null;
  /** Why the last download failed. `busy`: the site turned it away because of too many downloads. */
  failed: false | 'error' | 'busy';
}

type States = Record<TrailCountryId, TrailPackState>;

/** Downloads the marked trails of a country once and keeps them on this device. */
@Injectable({ providedIn: 'root' })
export class TrailPackService {
  readonly states = signal<States>(readStates());
  /** Null until loaded, and when offline. */
  readonly index = signal<TrailPackIndex | null>(null);

  async loadIndex(): Promise<void> {
    if (this.index()) return;
    try {
      const response = await fetch(`${TRAIL_PACKS_URL}index.json`);
      if (response.ok) this.index.set((await response.json()) as TrailPackIndex);
    } catch {
      // Offline. Downloaded countries still work.
    }
  }

  async download(country: TrailCountryId): Promise<void> {
    if (this.states()[country].progress !== null) return;
    this.update(country, { progress: 0, failed: false });
    try {
      await this.loadIndex();
      const entry = this.index()?.[country];
      if (!entry) throw new Error('This country is not available');
      let received = 0;
      const files = await Promise.all(filesOf(country).map((file) =>
        fetchFile(`${entry.url ?? TRAIL_PACKS_URL}${file}?v=${encodeURIComponent(entry.version)}`, (bytes) => {
          received += bytes;
          this.update(country, { progress: Math.min(1, received / entry.bytes) });
        })));
      await this.store(country, entry.version, files);
    } catch (error) {
      console.error('Could not download the trails', error);
      this.update(country, { progress: null, failed: error instanceof BusyError ? 'busy' : 'error' });
    }
  }

  /** Adds a country from a zip that the user downloaded by hand. Throws when it isn't one of ours. */
  async load(file: Blob): Promise<TrailCountryId> {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(new Uint8Array(await file.arrayBuffer()));
    const index = JSON.parse(await zip.file('index.json')!.async('text')) as TrailPackIndex;
    const country = TRAIL_COUNTRIES.find(({ id }) => index[id])!.id;
    const [tiles, details] = await Promise.all(
      filesOf(country).map(async (name) => new Blob([await zip.file(name)!.async('arraybuffer')])));
    const start = await tiles.slice(0, 7).text();
    const trails: unknown = await readDetails(details);
    const version = index[country]!.version;
    if (start !== 'PMTiles' || typeof version !== 'string' || !Array.isArray(trails) || !Array.isArray(trails[0]?.t)) {
      throw new Error('Not a trail file');
    }
    await this.store(country, version, [tiles, details]);
    return country;
  }

  async remove(country: TrailCountryId): Promise<void> {
    this.update(country, { version: null, shown: false, failed: false });
    const cache = await caches.open(TRAIL_PACK_CACHE);
    await Promise.all(filesOf(country).map((file) => cache.delete(TRAIL_PACKS_URL + file)));
  }

  setShown(country: TrailCountryId, shown: boolean): void {
    this.update(country, { shown });
  }

  async tiles(country: TrailCountryId): Promise<Blob> {
    return this.read(country, filesOf(country)[0]);
  }

  async details(country: TrailCountryId): Promise<MarkedTrail[]> {
    return readDetails(await this.read(country, filesOf(country)[1]));
  }

  /** Called only when both files are complete, so that the map and the details always match. */
  private async store(country: TrailCountryId, version: string, files: Blob[]): Promise<void> {
    const cache = await caches.open(TRAIL_PACK_CACHE);
    await Promise.all(filesOf(country).map((file, i) => cache.put(TRAIL_PACKS_URL + file, new Response(files[i]))));
    this.update(country, { version, shown: true, progress: null, failed: false });
  }

  private async read(country: TrailCountryId, file: string): Promise<Blob> {
    const stored = await (await caches.open(TRAIL_PACK_CACHE)).match(TRAIL_PACKS_URL + file);
    if (stored) return stored.blob();
    // The browser data was cleared. Offer the download again.
    this.update(country, { version: null, shown: false });
    throw new Error(`The trails are no longer on this device: ${country}`);
  }

  private update(country: TrailCountryId, change: Partial<TrailPackState>): void {
    this.states.update((states) => ({ ...states, [country]: { ...states[country], ...change } }));
    const saved = Object.fromEntries(
      Object.entries(this.states()).map(([id, { version, shown }]) => [id, { version, shown }]));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
  }
}

function filesOf(country: TrailCountryId): [tiles: string, details: string] {
  return [`${country}.pmtiles`, `${country}.json.gz`];
}

function readDetails(file: Blob): Promise<MarkedTrail[]> {
  return new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).json() as Promise<MarkedTrail[]>;
}

class BusyError extends Error {}

async function fetchFile(url: string, onBytes: (bytes: number) => void): Promise<Blob> {
  const response = await fetch(url);
  if (response.status === 429) throw new BusyError('HTTP 429');
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const chunks: BlobPart[] = [];
  const reader = response.body.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    chunks.push(next.value as Uint8Array<ArrayBuffer>);
    onBytes(next.value.length);
  }
  return new Blob(chunks);
}

function readStates(): States {
  let saved: Partial<Record<string, { version?: unknown; shown?: unknown }>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
  } catch {
    // Unreadable, so start again.
  }
  return Object.fromEntries(TRAIL_COUNTRIES.map(({ id }) => {
    const version = typeof saved[id]?.version === 'string' ? saved[id].version : null;
    return [id, { version, shown: version !== null && saved[id]?.shown === true, progress: null, failed: false }];
  })) as States;
}
