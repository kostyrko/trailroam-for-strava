import { Injectable, signal } from '@angular/core';
import { BrouterRoutingProvider } from './brouter-routing.provider';
import {
  BUSY_RETRY_DELAYS_SECONDS,
  RoutingError,
  type RoutingProfileId,
  type RoutingRouteOptions,
  type RoutedSegment,
} from './routing.models';

/**
 * Cache-key precision: 6 decimals ≈ 0.1 m, matching the app-wide coordinate precision (the draw
 * controller already rounds Terra Draw input to 6 decimals for the same reason).
 */
const CACHE_KEY_PRECISION = 6;

/** Segment cache ceiling — enough for long drawing sessions, bounded so memory stays trivial. */
const MAX_CACHE_SEGMENTS = 100;

/**
 * sport type → routing profile. Verified against the public BRouter server (2026-08-17): only
 * bike-family profiles exist there, so foot sport types route with `trekking` — the best
 * mixed-trail approximation. A future provider with a real pedestrian profile should take over
 * the foot rows (see the v2.1.0 plan, T-221).
 */
const SPORT_TYPE_PROFILE: Record<string, RoutingProfileId> = {
  Ride: 'fastbike',
  GravelRide: 'trekking',
  MountainBikeRide: 'trekking',
  EBikeRide: 'trekking',
  Walk: 'trekking',
  Hike: 'trekking',
  Run: 'trekking',
  TrailRun: 'trekking',
};

const DEFAULT_PROFILE: RoutingProfileId = 'trekking';

/**
 * Facade over the routing provider for the Trail Creator's per-segment usage. Adds the pieces a
 * click-driven UI needs on top of a plain provider call:
 *
 * - a direction-aware segment cache keyed by rounded endpoints + profile, so undo/redo and
 *   dragging a waypoint back to a previous position never re-fetch (direction matters — one-way
 *   roads make A→B and B→A genuinely different routes, so reversed segments re-fetch);
 * - in-flight request coalescing for identical non-cancellable segments;
 * - `AbortSignal` forwarding so a superseded click cancels its predecessor's request.
 *
 * Failures surface as typed `RoutingError`s and are never cached.
 */
@Injectable({ providedIn: 'root' })
export class RoutingService {
  private readonly retry = signal(0);
  readonly retryAttempt = this.retry.asReadonly();
  private queueTail: Promise<void> = Promise.resolve();
  private readonly provider: BrouterRoutingProvider;
  private readonly segmentCache = new Map<string, RoutedSegment>();
  private readonly inFlightSegments = new Map<string, Promise<RoutedSegment>>();

  constructor(provider: BrouterRoutingProvider) {
    this.provider = provider;
  }

  /** Routing profile for a planned-route sport type (Strava naming, see `SPORT_TYPES`). */
  profileForSportType(sportType: string): RoutingProfileId {
    return SPORT_TYPE_PROFILE[sportType] ?? DEFAULT_PROFILE;
  }

  /**
   * Routes a single segment between two waypoints, served from the cache when an identical
   * (rounded, direction-aware) segment was routed before.
   */
  async routeSegment(
    from: [number, number],
    to: [number, number],
    profile: RoutingProfileId,
    opts?: RoutingRouteOptions,
  ): Promise<RoutedSegment> {
    const key = segmentCacheKey(from, to, profile);
    const cached = this.segmentCache.get(key);
    if (cached) {
      return cached;
    }
    // A replacement edit must never inherit an older request's AbortSignal. Cancellable calls
    // therefore skip in-flight coalescing: each active edit owns and can safely cancel its own
    // provider request. Completed results still populate the normal segment cache.
    if (!opts?.signal) {
      const inFlight = this.inFlightSegments.get(key);
      if (inFlight) {
        return inFlight;
      }
    }

    // Serialize provider work, including backoff. An aborted or failed leg must
    // release the queue so the next live request can proceed.
    const request = this.queueTail.then(async () => {
      if (opts?.signal?.aborted) throw new RoutingError('aborted');
      const completed = this.segmentCache.get(key);
      if (completed) return completed;
      const segment = await this.requestWithRetry([from, to], profile, opts);
      this.storeInCache(key, segment);
      return segment;
    }).finally(() => {
      if (!opts?.signal) this.inFlightSegments.delete(key);
    });
    this.queueTail = request.then(() => undefined, () => undefined);
    if (!opts?.signal) this.inFlightSegments.set(key, request);
    return request;
  }

  private async requestWithRetry(
    points: [number, number][],
    profile: RoutingProfileId,
    opts?: RoutingRouteOptions,
  ): Promise<RoutedSegment> {
    try {
      for (let attempt = 0; ; attempt++) {
        if (opts?.signal?.aborted) throw new RoutingError('aborted');
        try {
          return await this.provider.route(points, profile, opts);
        } catch (error) {
          const delay = BUSY_RETRY_DELAYS_SECONDS[attempt];
          if (!(error instanceof RoutingError) || error.kind !== 'busy' || delay === undefined) {
            throw error;
          }
          this.retry.set(attempt + 1);
          await waitForRetry(delay * 1000, opts?.signal);
        }
      }
    } finally {
      this.retry.set(0);
    }
  }

  private storeInCache(key: string, segment: RoutedSegment): void {
    this.segmentCache.set(key, segment);
    while (this.segmentCache.size > MAX_CACHE_SEGMENTS) {
      const oldest = this.segmentCache.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.segmentCache.delete(oldest);
    }
  }
}

function segmentCacheKey(
  from: [number, number],
  to: [number, number],
  profile: RoutingProfileId,
): string {
  const fromKey = `${from[0].toFixed(CACHE_KEY_PRECISION)},${from[1].toFixed(CACHE_KEY_PRECISION)}`;
  const toKey = `${to[0].toFixed(CACHE_KEY_PRECISION)},${to[1].toFixed(CACHE_KEY_PRECISION)}`;
  return `${profile}|${fromKey}->${toKey}`;
}

function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new RoutingError('aborted'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(new RoutingError('aborted'));
    }
    signal?.addEventListener('abort', cancel, { once: true });
  });
}
