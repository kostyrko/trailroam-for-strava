import type { Map } from 'maplibre-gl';
import { keepMaptoolkitBranding } from './maptoolkit-branding';

describe('keepMaptoolkitBranding', () => {
  const maptoolkit = { mtk: { type: 'vector', url: 'https://tiles.maptoolkit.org/mtk-contours.json' } };
  const other = { osm: { type: 'raster', tiles: ['https://tile.opentopomap.org/{z}/{x}/{y}.png'] } };

  function setup() {
    const container = document.createElement('div');
    let sources: object = {};
    let onStyleLoad = () => {};
    const map = {
      on: (_event: string, handler: () => void) => (onStyleLoad = handler),
      getStyle: () => ({ sources }),
      getContainer: () => container,
      addControl: vi.fn((control) => container.append(control.onAdd(map))),
      removeControl: vi.fn((control) => control.onRemove()),
    };
    keepMaptoolkitBranding(map as unknown as Map);
    return {
      container,
      map,
      load: (next: object) => {
        sources = next;
        onStyleLoad();
      },
    };
  }

  it('shows the linked logo and keeps credits open while Maptoolkit is on', () => {
    const { container, load } = setup();
    load(maptoolkit);
    expect(container.classList).toContain('maptoolkit-basemap');
    expect(container.querySelector('a')?.href).toBe('https://www.maptoolkit.org/');
    expect(container.querySelector('img')?.height).toBe(24);
  });

  it('adds one logo when the style reloads', () => {
    const { container, load } = setup();
    load(maptoolkit);
    load(maptoolkit);
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it('removes the logo after switching to another map', () => {
    const { container, load } = setup();
    load(maptoolkit);
    load(other);
    expect(container.classList).not.toContain('maptoolkit-basemap');
    expect(container.querySelector('img')).toBeNull();
  });

  it('adds nothing for other maps', () => {
    const { map, load } = setup();
    load(other);
    expect(map.addControl).not.toHaveBeenCalled();
  });
});
