import { describe, it, expect, beforeEach, vi } from 'vitest';
import { RoutingService } from './routing.service';
import { RoutingError, type RoutedSegment, type RoutingRouteOptions } from './routing.models';
import type { BrouterRoutingProvider } from './brouter-routing.provider';

function segment(distance: number): RoutedSegment {
  return {
    coordinates: [
      [0, 0],
      [0.001, 0.001],
    ],
    distanceMeters: distance,
  };
}

/** Provider double: records calls, returns programmable results per call. */
function createProviderDouble() {
  const route = vi.fn();
  const provider = { id: 'double', route } as unknown as BrouterRoutingProvider;
  return { provider, route };
}

describe('RoutingService', () => {
  let service: RoutingService;
  let route: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const double = createProviderDouble();
    route = double.route;
    service = new RoutingService(double.provider);
  });

  describe('profileForSportType()', () => {
    it('maps road rides to fastbike and everything trail-ish to trekking', () => {
      expect(service.profileForSportType('Ride')).toBe('fastbike');
      expect(service.profileForSportType('GravelRide')).toBe('trekking');
      expect(service.profileForSportType('MountainBikeRide')).toBe('trekking');
      expect(service.profileForSportType('Walk')).toBe('trekking');
      expect(service.profileForSportType('Hike')).toBe('trekking');
      expect(service.profileForSportType('Run')).toBe('trekking');
      expect(service.profileForSportType('TrailRun')).toBe('trekking');
    });

    it('falls back to trekking for unmapped sport types', () => {
      expect(service.profileForSportType('Kayaking')).toBe('trekking');
      expect(service.profileForSportType('SomethingNew')).toBe('trekking');
    });
  });

  describe('routeSegment()', () => {
    it('delegates to the provider with both waypoints, profile and options', async () => {
      route.mockResolvedValue(segment(100));
      const opts: RoutingRouteOptions = { signal: new AbortController().signal };

      await service.routeSegment([1, 2], [3, 4], 'fastbike', opts);

      expect(route).toHaveBeenCalledTimes(1);
      expect(route).toHaveBeenCalledWith(
        [
          [1, 2],
          [3, 4],
        ],
        'fastbike',
        opts,
      );
    });

    it('serves repeated identical segments from the cache', async () => {
      route.mockResolvedValue(segment(100));

      const first = await service.routeSegment([1, 2], [3, 4], 'trekking');
      const second = await service.routeSegment([1, 2], [3, 4], 'trekking');

      expect(route).toHaveBeenCalledTimes(1);
      expect(second).toBe(first);
    });

    it('treats coordinates equal after 6-decimal rounding as the same cache key', async () => {
      route.mockResolvedValue(segment(100));

      await service.routeSegment([1.9123451, 2], [3, 4], 'trekking');
      await service.routeSegment([1.9123454, 2], [3, 4], 'trekking');

      expect(route).toHaveBeenCalledTimes(1);
    });

    it('re-fetches reversed segments (one-way roads make direction significant)', async () => {
      route.mockResolvedValue(segment(100));

      await service.routeSegment([1, 2], [3, 4], 'trekking');
      await service.routeSegment([3, 4], [1, 2], 'trekking');

      expect(route).toHaveBeenCalledTimes(2);
    });

    it('separates cache entries per profile', async () => {
      route.mockResolvedValue(segment(100));

      await service.routeSegment([1, 2], [3, 4], 'trekking');
      await service.routeSegment([1, 2], [3, 4], 'fastbike');

      expect(route).toHaveBeenCalledTimes(2);
    });

    it('does not cache failures — a retry after a rejection hits the provider again', async () => {
      route.mockRejectedValueOnce(new RoutingError('no-route'));
      route.mockResolvedValue(segment(250));

      await expect(service.routeSegment([1, 2], [3, 4], 'trekking')).rejects.toMatchObject({
        kind: 'no-route',
      });
      const retried = await service.routeSegment([1, 2], [3, 4], 'trekking');

      expect(route).toHaveBeenCalledTimes(2);
      expect(retried.distanceMeters).toBe(250);
      // …and the successful retry is cached.
      await service.routeSegment([1, 2], [3, 4], 'trekking');
      expect(route).toHaveBeenCalledTimes(2);
    });

    it('coalesces concurrent identical requests into one provider call', async () => {
      let resolveRoute: (value: RoutedSegment) => void = () => {};
      route.mockReturnValue(
        new Promise<RoutedSegment>((resolve) => {
          resolveRoute = resolve;
        }),
      );

      const first = service.routeSegment([1, 2], [3, 4], 'trekking');
      const second = service.routeSegment([1, 2], [3, 4], 'trekking');
      resolveRoute(segment(77));
      const [a, b] = await Promise.all([first, second]);

      expect(route).toHaveBeenCalledTimes(1);
      expect(a).toBe(b);
    });

    it('does not coalesce cancellable replacements, so aborting an older edit cannot abort the latest one', async () => {
      const resolvers: Array<(value: RoutedSegment) => void> = [];
      route.mockImplementation(
        (_points: unknown, _profile: unknown, opts?: RoutingRouteOptions) =>
          new Promise<RoutedSegment>((resolve, reject) => {
            resolvers.push(resolve);
            opts?.signal?.addEventListener('abort', () => reject(new RoutingError('aborted')));
          }),
      );
      const firstAbort = new AbortController();
      const secondAbort = new AbortController();
      const first = service.routeSegment([1, 2], [3, 4], 'trekking', {
        signal: firstAbort.signal,
      });
      const second = service.routeSegment([1, 2], [3, 4], 'trekking', {
        signal: secondAbort.signal,
      });

      expect(route).toHaveBeenCalledTimes(2);
      firstAbort.abort();
      await expect(first).rejects.toMatchObject({ kind: 'aborted' });
      resolvers[1](segment(88));

      await expect(second).resolves.toMatchObject({ distanceMeters: 88 });
    });

    it('rejects with the typed aborted failure and leaves nothing cached', async () => {
      route.mockRejectedValue(new RoutingError('aborted'));

      await expect(service.routeSegment([1, 2], [3, 4], 'trekking')).rejects.toMatchObject({
        kind: 'aborted',
      });

      // The in-flight entry was cleaned up: a fresh call reaches the provider again.
      route.mockResolvedValue(segment(10));
      await service.routeSegment([1, 2], [3, 4], 'trekking');
      expect(route).toHaveBeenCalledTimes(2);
    });

    it('evicts the oldest entries once the cache passes its size ceiling', async () => {
      route.mockImplementation(async (_points: unknown, profile: unknown) =>
        segment(typeof profile === 'string' ? profile.length : 0),
      );
      const first: [number, number] = [50, 6];

      await service.routeSegment(first, [51, 7], 'trekking');
      for (let i = 0; i < 100; i++) {
        await service.routeSegment([60 + i, 6], [61 + i, 7], 'trekking');
      }
      expect(route).toHaveBeenCalledTimes(101);

      // The first segment fell out of the 100-entry cache → re-fetched.
      await service.routeSegment(first, [51, 7], 'trekking');
      expect(route).toHaveBeenCalledTimes(102);
    });
  });
});
