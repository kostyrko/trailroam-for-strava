import { Injectable, signal } from '@angular/core';
import {
  ESRI_SATELLITE_BASEMAP_PROVIDER,
  MAPTOOLKIT_HIKING_BASEMAP_PROVIDER,
  OPENFREEMAP_BASEMAP_PROVIDER,
  OPENTOPOMAP_BASEMAP_PROVIDER,
  VERSATILES_AERIAL_BASEMAP_PROVIDER,
  type BasemapProviderConfig,
  type ResolvedBasemapProvider,
} from './basemap-provider';

export const AVAILABLE_PROVIDERS: BasemapProviderConfig[] = [
  OPENFREEMAP_BASEMAP_PROVIDER,
  OPENTOPOMAP_BASEMAP_PROVIDER,
  MAPTOOLKIT_HIKING_BASEMAP_PROVIDER,
  ESRI_SATELLITE_BASEMAP_PROVIDER,
  VERSATILES_AERIAL_BASEMAP_PROVIDER,
];

@Injectable({
  providedIn: 'root',
})
export class BasemapProviderService {
  readonly currentProvider = signal<ResolvedBasemapProvider>(
    this.resolveProvider(OPENFREEMAP_BASEMAP_PROVIDER),
  );

  private readonly planningRoute = signal(false);
  /** Map to bring back after planning; null when nothing was switched or the user chose another map. */
  private providerBeforePlanning: BasemapProviderConfig | null = null;

  getDefaultProvider(): ResolvedBasemapProvider {
    return this.resolveProvider(OPENFREEMAP_BASEMAP_PROVIDER);
  }

  getSelectedProvider(): ResolvedBasemapProvider {
    return this.currentProvider();
  }

  setProvider(config: BasemapProviderConfig): void {
    this.providerBeforePlanning = null;
    this.currentProvider.set(this.resolveProvider(config));
  }

  isAvailable(config: BasemapProviderConfig): boolean {
    return !(this.planningRoute() && config.blockedWhilePlanning);
  }

  /** Leaves a map that can't be used for planning. Returns the map it left, or null if none. */
  startRoutePlanning(): BasemapProviderConfig | null {
    this.planningRoute.set(true);
    const current = this.currentProvider().config;
    if (this.isAvailable(current)) return null;
    this.currentProvider.set(this.getDefaultProvider());
    this.providerBeforePlanning = current;
    return current;
  }

  endRoutePlanning(): void {
    this.planningRoute.set(false);
    if (this.providerBeforePlanning) this.setProvider(this.providerBeforePlanning);
  }

  resolveProvider(config: BasemapProviderConfig): ResolvedBasemapProvider {
    if (!config.enabled) {
      throw new Error(`Basemap provider is disabled: ${config.id}`);
    }

    if (!config.styleUrl) {
      throw new Error(`Basemap provider is missing a MapLibre style URL: ${config.id}`);
    }

    return {
      config,
      style: config.styleUrl,
    };
  }
}
