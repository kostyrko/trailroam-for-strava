import { Injectable } from '@angular/core';
import type { Map } from 'maplibre-gl';
import type { BasemapProviderConfig } from './basemap-provider';

/** Shared MapLibre navigation controls and style-switch lifecycle. */
@Injectable({ providedIn: 'root' })
export class MapControlsService {
  async addDefaultControls(map: Map): Promise<void> {
    const module = await import('maplibre-gl');
    const maplibre = module.default ?? module;
    const NavigationControl = (maplibre as any).NavigationControl;
    const ScaleControl = (maplibre as any).ScaleControl;
    if (NavigationControl) map.addControl(new NavigationControl({ showCompass: false }), 'top-left');
    if (ScaleControl) map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
  }

  switchBasemap(map: Map, provider: BasemapProviderConfig, onStyleLoaded: () => void): void {
    const camera = {
      center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(),
    };
    map.setStyle(provider.styleUrl!);
    let attempts = 0;
    const poll = setInterval(() => {
      attempts += 1;
      if (!map.isStyleLoaded() && attempts <= 100) return;
      clearInterval(poll);
      onStyleLoaded();
      map.jumpTo(camera);
      void this.addDefaultControls(map);
    }, 50);
  }
}
