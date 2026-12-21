/**
 * Routing profile identifiers the providers understand.
 *
 * Verified against the public BRouter server (2026-08-17, BRouter-1.7.9): `trekking`,
 * `fastbike`, `safety`, `shortest`, `fastbike-lowtraffic`, `trekking-steep`,
 * `trekking-ignore-cr` and `vm-forum-liegerad-schnell` are served; there is NO dedicated
 * foot/walking profile (foot/hiking/walk/pedestrian all fail with an empty HTTP 500). Foot
 * sport types therefore route with `trekking` — the best mixed-trail approximation — until a
 * second provider with a real pedestrian profile is added (see the v2.1.0 plan, T-221).
 */
export type RoutingProfileId =
  | 'trekking'
  | 'fastbike'
  | 'safety'
  | 'shortest'
  | 'fastbike-lowtraffic'
  | 'trekking-steep'
  | 'trekking-ignore-cr'
  | 'vm-forum-liegerad-schnell';

/** A routed path between waypoints, in the storage/GeoJSON `[lng, lat]` convention. */
export interface RoutedSegment {
  coordinates: [number, number][];
  /** One elevation value per coordinate, present only when the provider returned all of them. */
  elevations?: number[];
  /** Routed length in metres as reported by the provider. */
  distanceMeters: number;
  /** Cumulative ascent in metres as reported by the provider, when available. */
  ascentMeters?: number;
}

/** TrailRoam limits, independent of the public server's shared capacity. */
export const ROUTING_TIMEOUT_SECONDS = 15;
export const BUSY_RETRY_DELAYS_SECONDS = [1, 3] as const;

/** Options for a routing request. */
export interface RoutingRouteOptions {
  /** Aborts the request; the provider rejects with a `RoutingError` of kind `'aborted'`. */
  signal?: AbortSignal;
}

/**
 * Provider-agnostic routing interface (mirrors `GeocodingProvider`). The default implementation
 * is the public BRouter service, which needs no API key. A future provider (e.g. GraphHopper
 * with a foot profile) can replace it without touching the controller.
 */
export interface RoutingProvider {
  readonly id: string;
  route(
    points: [number, number][],
    profile: RoutingProfileId,
    opts?: RoutingRouteOptions,
  ): Promise<RoutedSegment>;
}

/** Categories of routing failures callers must distinguish (e.g. aborts are benign). */
export type RoutingFailureKind =
  | 'endpoint'
  | 'no-route'
  | 'busy'
  | 'timeout'
  | 'network'
  | 'aborted'
  | 'unknown';

/** Which end of the requested path a routing failure refers to. */
export type RoutingFailureEndpoint = 'first' | 'via' | 'last';

const DEFAULT_FAILURE_MESSAGES: Record<RoutingFailureKind, string> = {
  endpoint: 'a waypoint could not be mapped onto the routing network',
  'no-route': 'no route could be found between the waypoints',
  busy: 'the routing server is busy',
  timeout: 'the routing engine timed out',
  network: 'the routing service could not be reached',
  aborted: 'routing request aborted',
  unknown: 'routing failed',
};

/** Typed routing failure — callers never parse provider response text. */
export class RoutingError extends Error {
  constructor(
    readonly kind: RoutingFailureKind,
    readonly endpoint?: RoutingFailureEndpoint,
    message?: string,
  ) {
    super(message ?? DEFAULT_FAILURE_MESSAGES[kind]);
    this.name = 'RoutingError';
  }
}
