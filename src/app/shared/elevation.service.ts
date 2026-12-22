import { Injectable } from '@angular/core';
import { logger } from './logger';

/** Maximum coordinates per Open-Meteo elevation request (the API allows up to 100). */
const ELEVATION_BATCH_SIZE = 100;
/** Open-Meteo Elevation API — free, no API key required, CORS-enabled. */
const OPEN_METEO_ELEVATION_ENDPOINT = 'https://api.open-meteo.com/v1/elevation';

interface OpenMeteoElevationResponse {
  elevation?: number[];
}

/**
 * Fetches terrain elevation (metres) for a polyline from the Open-Meteo Elevation API.
 *
 * Results are best-effort: any failure (offline, HTTP error, malformed response) logs and returns
 * `[]`, so callers — e.g. the Trail Creator save flow — never block or fail because of elevation.
 * Coordinates are `[lng, lat]` pairs matching the storage convention; Open-Meteo is queried with
 * separate `latitude`/`longitude` params, batched to stay within the API's per-request limit.
 */
@Injectable({ providedIn: 'root' })
export class ElevationService {
  /**
   * Resolves terrain elevation for each coordinate in order. Returns an array with exactly one
   * value per coordinate, or `[]` when the lookup failed or was incomplete.
   */
  async getElevations(coordinates: [number, number][], cancel?: AbortSignal): Promise<number[]> {
    if (coordinates.length === 0) {
      return [];
    }
    // One deadline for the entire lookup, including all batches and response bodies.
    const deadline = AbortSignal.timeout(8000);
    const signal = cancel ? AbortSignal.any([cancel, deadline]) : deadline;
    const elevations: number[] = [];
    try {
      for (let i = 0; i < coordinates.length; i += ELEVATION_BATCH_SIZE) {
        if (signal.aborted) return [];
        const batch = coordinates.slice(i, i + ELEVATION_BATCH_SIZE);
        const params = new URLSearchParams({
          latitude: batch.map(([, lat]) => lat.toFixed(5)).join(','),
          longitude: batch.map(([lng]) => lng.toFixed(5)).join(','),
        });
        const response = await fetch(`${OPEN_METEO_ELEVATION_ENDPOINT}?${params.toString()}`, { signal });
        if (!response.ok) {
          logger.error(`ElevationService: HTTP ${response.status}`);
          return [];
        }
        const data = (await response.json()) as OpenMeteoElevationResponse;
        if (!Array.isArray(data.elevation) || data.elevation.length !== batch.length || !data.elevation.every(Number.isFinite)) {
          logger.error('ElevationService: unexpected response shape');
          return [];
        }
        elevations.push(...data.elevation);
      }
      return elevations.length === coordinates.length ? elevations : [];
    } catch (err) {
      if (!cancel?.aborted) logger.error('ElevationService failed:', err);
      return [];
    }
  }
}
