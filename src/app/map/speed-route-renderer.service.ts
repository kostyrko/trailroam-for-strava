import { Injectable } from '@angular/core';
import type { ExpressionSpecification, Map } from 'maplibre-gl';
import { SPEED_COLORS } from '../shared/speed-segments';

export interface SpeedRouteRenderOptions {
  sourceId: string;
  layerId: string;
  features: GeoJSON.Feature<GeoJSON.LineString>[];
}

/** Renders the shared casing and speed-coloured line layers used by detail mini-maps. */
@Injectable({ providedIn: 'root' })
export class SpeedRouteRendererService {
  render(map: Map, options: SpeedRouteRenderOptions): boolean {
    this.remove(map, options);
    if (options.features.length === 0) return false;

    const ratios = options.features
      .map((feature) => feature.properties?.['speedRatio'] as number | undefined)
      .filter((ratio): ratio is number => ratio !== undefined);
    const minRatio = ratios.length > 0 ? Math.min(...ratios) : 0.5;
    const maxRatio = ratios.length > 0 ? Math.max(...ratios) : 1.5;
    const range = maxRatio - minRatio || 0.5;
    const stops: (number | string)[] = [];
    for (const color of SPEED_COLORS) {
      stops.push(minRatio + (color.at / 2) * range, color.color);
    }
    const color: ExpressionSpecification = [
      'interpolate',
      ['linear'],
      ['get', 'speedRatio'],
      ...stops,
    ];

    map.addSource(options.sourceId, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: options.features },
    });
    map.addLayer({
      id: `${options.layerId}-casing`,
      type: 'line',
      source: options.sourceId,
      paint: { 'line-color': '#ffffff', 'line-opacity': 0.9, 'line-width': 6 },
    });
    map.addLayer({
      id: options.layerId,
      type: 'line',
      source: options.sourceId,
      paint: { 'line-color': color, 'line-opacity': 0.9, 'line-width': 4 },
    });
    return ratios.length > 0;
  }

  remove(map: Map, options: Pick<SpeedRouteRenderOptions, 'sourceId' | 'layerId'>): void {
    for (const id of [options.layerId, `${options.layerId}-casing`]) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    if (map.getSource(options.sourceId)) map.removeSource(options.sourceId);
  }
}
