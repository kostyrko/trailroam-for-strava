import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { describe, expect, it, vi } from 'vitest';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { MarkedTrailsLayerService } from './marked-trails-layer.service';
import { TrailPackService, type TrailPackState } from './trail-pack.service';

describe('MarkedTrailsLayerService', () => {
  const off: TrailPackState = { version: null, shown: false, progress: null, failed: false };
  const packs = {
    states: signal({ poland: { ...off, version: '1', shown: true } as TrailPackState, czech_republic: off, slovakia: off, germany: off, austria: off, slovenia: off, italy: off }),
    tiles: async () => new Blob(['']),
  };

  /** Enough of a map to follow sources and layers. */
  function fakeMap(layers: { id: string; type: string }[]) {
    const sources: Record<string, unknown> = {};
    return {
      layers,
      sources,
      on: vi.fn(),
      getStyle: () => ({ layers, sources }),
      getLayer: (id: string) => layers.find((layer) => layer.id === id),
      getSource: (id: string) => sources[id],
      addSource: (id: string, source: unknown) => void (sources[id] = source),
      removeSource: (id: string) => void delete sources[id],
      addLayer: (layer: { id: string; type: string }, before?: string) => {
        const at = layers.findIndex(({ id }) => id === before);
        layers.splice(at < 0 ? layers.length : at, 0, layer);
      },
      removeLayer: (id: string) => void layers.splice(layers.findIndex((layer) => layer.id === id), 1),
      setLayoutProperty: vi.fn(),
      setFilter: vi.fn(),
    };
  }

  it('draws a shown country below names and activities, and takes a removed one away', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: TrailPackService, useValue: packs },
        { provide: TRAILROAM_REPOSITORIES, useValue: {} },
      ],
    });
    const map = fakeMap([{ id: 'satellite', type: 'raster' }, { id: 'trailroam-route-lines', type: 'line' }]);
    const service = TestBed.inject(MarkedTrailsLayerService);
    service.init(map as unknown as MapLibreMap, () => true);
    const country = 'trailroam-marked-trails-poland';
    await vi.waitFor(() => expect(map.layers.map(({ id }) => id)).toEqual([
      'satellite', `${country}-highlight`, `${country}-casing`, `${country}-line`, 'trailroam-route-lines', `${country}-mark`,
    ]));

    packs.states.update((states) => ({ ...states, poland: off }));
    service.draw();
    expect(map.layers.map(({ id }) => id)).toEqual(['satellite', 'trailroam-route-lines']);
    expect(map.sources).toEqual({});
  });
});
