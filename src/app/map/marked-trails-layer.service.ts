import { Injectable, signal } from '@angular/core';
import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl';

const SOURCE_ID = 'trailroam-marked-trails';
const DATA_URL = '../trails/tatras-trial.geojson';
const ATTRIBUTION =
  'Trails &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

const COLORS = {
  red: '#d9262b',
  blue: '#1d5fd1',
  green: '#16883a',
  yellow: '#f4c20d',
  black: '#1f1f1f',
};

/** Maptoolkit draws every marked trail in one red. Hidden while the real colours are on. */
const MAPTOOLKIT_TRAIL_LAYERS = ['road_hiking', 'road_hiking_shield', 'road_hiking_node_shield'];

/** Trails sharing a path sit side by side: `slot` counts line widths from the middle of the path. */
const byZoom = (value: (width: number) => unknown): ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'],
    9, value(1.2), 12, value(2.2), 14, value(3.5), 17, value(6)] as ExpressionSpecification;

/** TRIAL: marked hiking trails of the Tatras in their real colours, from OpenStreetMap. */
@Injectable({ providedIn: 'root' })
export class MarkedTrailsLayerService {
  readonly visible = signal(false);

  toggle(map: MapLibreMap): void {
    this.visible.update((visible) => !visible);
    this.draw(map);
  }

  /** Draws the current state again, for example after the basemap was changed. */
  draw(map: MapLibreMap): void {
    const visible = this.visible();
    if (visible && !map.getSource(SOURCE_ID)) this.addLayers(map);
    for (const id of ['casing', 'line', 'mark']) {
      this.setVisible(map, `${SOURCE_ID}-${id}`, visible);
    }
    for (const id of MAPTOOLKIT_TRAIL_LAYERS) this.setVisible(map, id, !visible);
  }

  private setVisible(map: MapLibreMap, id: string, visible: boolean): void {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
  }

  private addLayers(map: MapLibreMap): void {
    map.addSource(SOURCE_ID, {
      type: 'geojson',
      data: new URL(DATA_URL, document.baseURI).href,
      attribution: ATTRIBUTION,
    });
    for (const [name, color] of Object.entries(COLORS)) {
      const id = `${SOURCE_ID}-${name}`;
      if (!map.hasImage(id)) map.addImage(id, trailMark(color), { pixelRatio: 2 });
    }
    // Names stay readable above the trails.
    const before = map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id;
    const layout = { 'line-join': 'round' as const, 'line-cap': 'butt' as const };
    const offset = byZoom((width) => ['*', ['get', 'slot'], width]);
    map.addLayer({
      id: `${SOURCE_ID}-casing`, type: 'line', source: SOURCE_ID, layout,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.85, 'line-width': byZoom((width) => width + 2), 'line-offset': offset },
    }, before);
    map.addLayer({
      id: `${SOURCE_ID}-line`, type: 'line', source: SOURCE_ID, layout,
      paint: {
        'line-color': ['match', ['get', 'color'], ...Object.entries(COLORS).flat(), '#888888'] as unknown as ExpressionSpecification,
        'line-width': byZoom((width) => width),
        'line-offset': offset,
      },
    }, before);
    map.addLayer({
      id: `${SOURCE_ID}-mark`, type: 'symbol', source: SOURCE_ID, minzoom: 13,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 260,
        'icon-image': ['concat', `${SOURCE_ID}-`, ['get', 'color']],
        'icon-rotation-alignment': 'viewport',
        'icon-padding': 12,
      },
    });
  }
}

/** The painted mark: a coloured stripe between two white ones. */
function trailMark(color: string): ImageData {
  const size = 30;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#5b645f';
  context.fillRect(0, 0, size, size);
  context.fillStyle = '#ffffff';
  context.fillRect(2, 2, size - 4, size - 4);
  context.fillStyle = color;
  context.fillRect(2, 10, size - 4, 10);
  return context.getImageData(0, 0, size, size);
}
