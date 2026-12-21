import { Injectable } from '@angular/core';
import { logger } from '../../shared/logger';
import {
  RoutingError,
  type RoutingProfileId,
  type RoutingProvider,
  type RoutingRouteOptions,
  type RoutedSegment,
} from './routing.models';

/**
 * Public BRouter endpoint — free, no API key, CORS-open (verified 2026-08-17). Sending waypoint
 * coordinates here is disclosed in Settings → Privacy & Data (Photon precedent).
 */
const BROUTER_ENDPOINT = 'https://brouter.de/brouter';

/** BRouter reports lengths in metres and ascents in metres as string-valued GeoJSON properties. */
const TRACK_LENGTH_PROP = 'track-length';
const FILTERED_ASCEND_PROP = 'filtered ascend';

interface BrouterGeoJSON {
  features?: BrouterFeature[];
}

interface BrouterFeature {
  type?: string;
  geometry?: {
    type?: string;
    /** Positions are `[lng, lat, ele?]` — elevation is present on every point in practice. */
    coordinates?: Array<[number, number, number?]>;
  };
  properties?: Record<string, unknown>;
}

/**
 * Routing provider backed by the public BRouter service. Failures are thrown as typed
 * {@link RoutingError}s; raw provider response text never escapes this class. `no-route` /
 * `endpoint` / `timeout` / `aborted` outcomes are routine user-facing results (a click too far
 * from any trail) and stay silent — only infrastructure-style failures are logged.
 */
@Injectable({ providedIn: 'root' })
export class BrouterRoutingProvider implements RoutingProvider {
  readonly id = 'brouter';

  async route(
    points: [number, number][],
    profile: RoutingProfileId,
    opts?: RoutingRouteOptions,
  ): Promise<RoutedSegment> {
    if (points.length < 2) {
      throw new RoutingError('unknown', undefined, 'routing needs at least two waypoints');
    }

    const lonlats = points.map(([lng, lat]) => `${lng.toFixed(8)},${lat.toFixed(8)}`).join('|');
    const url =
      `${BROUTER_ENDPOINT}?lonlats=${lonlats}&profile=${profile}` +
      '&format=geojson&alternativeidx=0';

    const timeout = AbortSignal.timeout(15000);
    const signal = opts?.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(url, { credentials: 'omit', signal });
    } catch (err) {
      if (timeout.aborted) throw new RoutingError('timeout');
      if (isAbortError(err)) {
        throw new RoutingError('aborted');
      }
      logger.warn('BrouterRoutingProvider: network failure:', err);
      throw new RoutingError('network');
    }

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw mapFailureText(text, response.status);
    }

    let data: BrouterGeoJSON;
    try {
      data = (await response.json()) as BrouterGeoJSON;
    } catch {
      throw new RoutingError('unknown', undefined, 'routing service returned a non-JSON body');
    }
    return parseSegment(data);
  }
}

function parseSegment(data: BrouterGeoJSON): RoutedSegment {
  const feature = data.features?.[0];
  const positions = feature?.geometry?.coordinates;
  if (feature?.geometry?.type !== 'LineString' || !Array.isArray(positions) || positions.length < 2) {
    throw new RoutingError('unknown', undefined, 'routing service returned an unexpected shape');
  }

  const coordinates: [number, number][] = [];
  const elevations: number[] = [];
  let allElevated = true;
  for (const [lng, lat, ele] of positions) {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      throw new RoutingError('unknown', undefined, 'routing service returned invalid coordinates');
    }
    coordinates.push([lng, lat]);
    if (typeof ele === 'number' && Number.isFinite(ele)) {
      elevations.push(ele);
    } else {
      allElevated = false;
    }
  }

  const properties = feature.properties ?? {};
  const distanceMeters = parseNumericProperty(properties, TRACK_LENGTH_PROP);
  if (distanceMeters === null) {
    throw new RoutingError('unknown', undefined, 'routing response missing track length');
  }

  const segment: RoutedSegment = { coordinates, distanceMeters };
  if (allElevated && elevations.length === coordinates.length) {
    segment.elevations = elevations;
  }
  const ascentMeters = parseNumericProperty(properties, FILTERED_ASCEND_PROP);
  if (ascentMeters !== null) {
    segment.ascentMeters = ascentMeters;
  }
  return segment;
}

/** Reads a string-valued numeric GeoJSON property, e.g. `track-length: "4335"`. */
function parseNumericProperty(properties: Record<string, unknown>, key: string): number | null {
  const value = Number(properties[key]);
  return Number.isFinite(value) ? value : null;
}

/**
 * Maps BRouter's plain-text error bodies to typed failures. The texts come from the live service
 * (probed 2026-08-17) and from gpx.studio's own mapping of the same endpoint: unsnappable
 * endpoints far from the network surface as a watchdog kill today, while the historical
 * "position not mapped" texts still occur closer to datafile edges.
 */
function mapFailureText(text: string, status: number): RoutingError {
  const viaMatch = /via(\d+)-position not mapped/.exec(text);
  if (text.includes('from-position not mapped')) {
    return new RoutingError('endpoint', 'first');
  }
  if (viaMatch) {
    return new RoutingError('endpoint', 'via');
  }
  if (text.includes('to-position not mapped')) {
    return new RoutingError('endpoint', 'last');
  }
  if (text.includes('Time-out')) {
    return new RoutingError('timeout');
  }
  if (text.includes('no track found')) {
    return new RoutingError('no-route');
  }
  if (text.includes('thread-priority-watchdog')) {
    return new RoutingError(
      'no-route',
      undefined,
      'the routing engine gave up — a waypoint is probably too far from any routable way',
    );
  }
  const snippet = text.trim().slice(0, 120);
  const detail = snippet.length > 0 ? `: ${snippet}` : '';
  return new RoutingError('unknown', undefined, `routing service failed (HTTP ${status})${detail}`);
}

function isAbortError(err: unknown): boolean {
  // DOMException does not extend Error in every environment (jsdom), so accept both shapes.
  return (
    (err instanceof Error || err instanceof DOMException) && err.name === 'AbortError'
  );
}
