import JSZip from 'jszip';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrailPackService } from './trail-pack.service';
import { TRAIL_PACKS_URL } from './trail-packs';

describe('TrailPackService', () => {
  const stored = new Map<string, Response>();
  let broken = false;

  beforeEach(async () => {
    // jsdom has a Blob of its own that Response can't read.
    vi.stubGlobal('Blob', (await new Response('').blob()).constructor);
    localStorage.clear();
    stored.clear();
    broken = false;
    vi.stubGlobal('caches', {
      open: async () => ({
        put: async (key: string, value: Response) => void stored.set(key, value),
        match: async (key: string) => stored.get(key)?.clone(),
        delete: async (key: string) => stored.delete(key),
      }),
    });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('index.json')) return Response.json({ poland: { version: '2027-01-01', bytes: 8 } });
      if (broken && url.includes('.json.gz')) return new Response('', { status: 404 });
      return new Response('data');
    }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const create = () => {
    TestBed.resetTestingModule();
    return TestBed.inject(TrailPackService);
  };

  it('downloads a country, shows it and remembers it', async () => {
    const service = create();
    await service.download('poland');
    expect(service.states().poland).toEqual({ version: '2027-01-01', shown: true, progress: null, failed: false });
    expect([...stored.keys()]).toEqual([`${TRAIL_PACKS_URL}poland.pmtiles`, `${TRAIL_PACKS_URL}poland.json.gz`]);
    service.setShown('poland', false);
    expect(create().states().poland).toMatchObject({ version: '2027-01-01', shown: false });
  });

  it('keeps nothing of a download that failed halfway', async () => {
    broken = true;
    const service = create();
    await service.download('poland');
    expect(service.states().poland).toEqual({ version: null, shown: false, progress: null, failed: 'error' });
    expect(stored.size).toBe(0);
  });

  it('reports a country that is not published', async () => {
    const service = create();
    await service.download('germany');
    expect(service.states().germany.failed).toBe('error');
  });

  it('downloads a country that is published elsewhere', async () => {
    const service = create();
    service.index.set({ italy: { version: '2', bytes: 8, url: 'https://example.com/italy/' } });
    await service.download('italy');
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      'https://example.com/italy/italy.pmtiles?v=2', 'https://example.com/italy/italy.json.gz?v=2',
    ]);
    await expect(service.tiles('italy')).resolves.toBeTruthy();
  });

  it('says when the site turns a download away, and keeps what is stored', async () => {
    const service = create();
    await service.download('poland');
    vi.mocked(fetch).mockImplementation(async () => new Response('', { status: 429 }));
    await service.download('poland');
    expect(service.states().poland).toEqual({ version: '2027-01-01', shown: true, progress: null, failed: 'busy' });
    await expect(service.tiles('poland')).resolves.toBeTruthy();
  });

  const zip = async (tiles: string) => {
    const details = new Blob(['[{"i":1,"c":"red","t":[1,2]}]']).stream().pipeThrough(new CompressionStream('gzip'));
    return new Blob([await new JSZip()
      .file('index.json', JSON.stringify({ austria: { version: '3', bytes: 8 } }))
      .file('austria.pmtiles', tiles)
      .file('austria.json.gz', await new Response(details).arrayBuffer())
      .generateAsync({ type: 'arraybuffer' })]);
  };

  it('loads a country from a file', async () => {
    const service = create();
    await expect(service.load(await zip('PMTiles…'))).resolves.toBe('austria');
    expect(service.states().austria).toMatchObject({ version: '3', shown: true });
    await expect(service.details('austria')).resolves.toEqual([{ i: 1, c: 'red', t: [1, 2] }]);
  });

  it('refuses other files', async () => {
    const service = create();
    await expect(service.load(new Blob(['hello']))).rejects.toThrow();
    await expect(service.load(await zip('hello'))).rejects.toThrow();
    expect(service.states().austria.version).toBeNull();
    expect(stored.size).toBe(0);
  });

  it('removes a country', async () => {
    const service = create();
    await service.download('poland');
    expect(stored.size).toBe(2);
    await service.remove('poland');
    expect(stored.size).toBe(0);
    expect(create().states().poland).toMatchObject({ version: null, shown: false });
  });

  it('offers the download again when the browser cleared the files', async () => {
    const service = create();
    await service.download('poland');
    stored.clear();
    await expect(service.tiles('poland')).rejects.toThrow();
    expect(service.states().poland).toMatchObject({ version: null, shown: false });
  });
});
