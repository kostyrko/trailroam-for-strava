import { describe, expect, it, vi } from 'vitest';
import { SpeedRouteRendererService } from './speed-route-renderer.service';

describe('SpeedRouteRendererService', () => {
  it('replaces prior layers and renders the casing plus speed-coloured route', () => {
    const map = {
      getLayer: vi.fn((id: string) => (id === 'route' || id === 'route-casing' ? {} : undefined)),
      getSource: vi.fn(() => ({})),
      removeLayer: vi.fn(),
      removeSource: vi.fn(),
      addSource: vi.fn(),
      addLayer: vi.fn(),
    } as any;
    const service = new SpeedRouteRendererService();

    const rendered = service.render(map, {
      sourceId: 'route-source',
      layerId: 'route',
      features: [{
        type: 'Feature',
        properties: { speedRatio: 1 },
        geometry: { type: 'LineString', coordinates: [[19, 50], [20, 51]] },
      }],
    });

    expect(rendered).toBe(true);
    expect(map.removeLayer).toHaveBeenCalledWith('route');
    expect(map.removeLayer).toHaveBeenCalledWith('route-casing');
    expect(map.removeSource).toHaveBeenCalledWith('route-source');
    expect(map.addSource).toHaveBeenCalledWith('route-source', expect.any(Object));
    expect(map.addLayer).toHaveBeenCalledTimes(2);
  });

  it('does not create map resources for an empty feature list', () => {
    const map = {
      getLayer: vi.fn(() => undefined), getSource: vi.fn(() => undefined),
      removeLayer: vi.fn(), removeSource: vi.fn(), addSource: vi.fn(), addLayer: vi.fn(),
    } as any;

    expect(new SpeedRouteRendererService().render(map, {
      sourceId: 'route-source', layerId: 'route', features: [],
    })).toBe(false);
    expect(map.addSource).not.toHaveBeenCalled();
    expect(map.addLayer).not.toHaveBeenCalled();
  });
});
