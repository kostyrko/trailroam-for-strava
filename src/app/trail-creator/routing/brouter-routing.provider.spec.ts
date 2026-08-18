import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { BrouterRoutingProvider } from './brouter-routing.provider';
import { RoutingError } from './routing.models';

/**
 * Fixture mirrors the live BRouter GeoJSON shape (captured 2026-08-17): positions are
 * [lng, lat, ele] and the interesting properties are string-valued.
 */
const OK_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        creator: 'BRouter-1.7.9',
        name: 'brouter_trekking_0',
        'track-length': '4335',
        'filtered ascend': '42',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.58, 54.39, 3.5],
          [18.591, 54.396, 4.1],
          [18.6, 54.41, 2.0],
        ],
      },
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(body: string, status: number): Response {
  return new Response(body, { status });
}

function okResponse(): Response {
  return jsonResponse(OK_GEOJSON);
}

/** Asserts the rejection is a RoutingError with the given kind (and endpoint when given). */
async function expectRoutingError(
  promise: Promise<unknown>,
  kind: RoutingError['kind'],
  endpoint?: RoutingError['endpoint'],
): Promise<void> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(RoutingError);
    const routingError = err as RoutingError;
    expect(routingError.kind).toBe(kind);
    if (endpoint !== undefined) {
      expect(routingError.endpoint).toBe(endpoint);
    }
    return;
  }
  throw new Error(`expected promise to reject with RoutingError kind=${kind}`);
}

describe('BrouterRoutingProvider', () => {
  let provider: BrouterRoutingProvider;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    provider = new BrouterRoutingProvider();
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds the documented BRouter URL and omits credentials', async () => {
    fetchSpy.mockResolvedValue(okResponse());

    await provider.route(
      [
        [19.9386, 50.0619],
        [19.9486, 50.0719],
      ],
      'trekking',
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://brouter.de/brouter?lonlats=19.93860000,50.06190000|19.94860000,50.07190000' +
        '&profile=trekking&format=geojson&alternativeidx=0',
    );
    expect(init).toEqual(expect.objectContaining({ credentials: 'omit' }));
  });

  it('parses coordinates, per-point elevations, distance and ascent', async () => {
    fetchSpy.mockResolvedValue(okResponse());

    const segment = await provider.route(
      [
        [18.58, 54.39],
        [18.6, 54.41],
      ],
      'fastbike',
    );

    expect(segment.coordinates).toEqual([
      [18.58, 54.39],
      [18.591, 54.396],
      [18.6, 54.41],
    ]);
    expect(segment.elevations).toEqual([3.5, 4.1, 2.0]);
    expect(segment.distanceMeters).toBe(4335);
    expect(segment.ascentMeters).toBe(42);
  });

  it('omits elevations when any point lacks them', async () => {
    fetchSpy.mockResolvedValue(
      jsonResponse({
        ...OK_GEOJSON,
        features: [
          {
            ...OK_GEOJSON.features[0],
            geometry: {
              type: 'LineString',
              coordinates: [
                [18.58, 54.39, 3.5],
                [18.591, 54.396],
                [18.6, 54.41, 2.0],
              ],
            },
          },
        ],
      }),
    );

    const segment = await provider.route(
      [
        [18.58, 54.39],
        [18.6, 54.41],
      ],
      'trekking',
    );

    expect(segment.elevations).toBeUndefined();
    expect(segment.coordinates).toHaveLength(3);
  });

  it.each([
    ['from-position not mapped in existing datafile', 'endpoint', 'first'],
    ['via1-position not mapped in existing datafile', 'endpoint', 'via'],
    ['to-position not mapped in existing datafile', 'endpoint', 'last'],
  ])('maps %s to an endpoint failure', async (body, kind, endpoint) => {
    fetchSpy.mockResolvedValue(textResponse(body, 400));

    await expectRoutingError(
      provider.route(
        [
          [17.0, 55.5],
          [19.9, 50.06],
        ],
        'trekking',
      ),
      kind as RoutingError['kind'],
      endpoint as RoutingError['endpoint'],
    );
  });

  it('maps a watchdog kill (waypoint far from any routable way) to a no-route failure', async () => {
    fetchSpy.mockResolvedValue(
      textResponse('operation killed by thread-priority-watchdog after 2 seconds', 400),
    );

    await expectRoutingError(
      provider.route(
        [
          [17.0, 55.5],
          [19.9, 50.06],
        ],
        'trekking',
      ),
      'no-route',
    );
  });

  it('maps "no track found" to a no-route failure', async () => {
    fetchSpy.mockResolvedValue(textResponse('no track found at pass=0', 400));

    await expectRoutingError(
      provider.route(
        [
          [18.58, 54.39],
          [18.6, 54.41],
        ],
        'car-eco' as never,
      ),
      'no-route',
    );
  });

  it('maps the historical Time-out text to a timeout failure', async () => {
    fetchSpy.mockResolvedValue(textResponse('Time-out in pass 0', 400));

    await expectRoutingError(
      provider.route(
        [
          [18.58, 54.39],
          [18.6, 54.41],
        ],
        'trekking',
      ),
      'timeout',
    );
  });

  it('maps an empty 500 (unknown profile / server error) to an unknown failure', async () => {
    fetchSpy.mockResolvedValue(textResponse('', 500));

    const failure = provider.route(
      [
        [18.58, 54.39],
        [18.6, 54.41],
      ],
      'trekking',
    );
    await expectRoutingError(failure, 'unknown');
  });

  it('maps a network-level fetch rejection to a network failure', async () => {
    fetchSpy.mockRejectedValue(new TypeError('fetch failed'));

    await expectRoutingError(
      provider.route(
        [
          [18.58, 54.39],
          [18.6, 54.41],
        ],
        'trekking',
      ),
      'network',
    );
  });

  it('maps an abort rejection to an aborted failure', async () => {
    fetchSpy.mockRejectedValue(new DOMException('The operation was aborted.', 'AbortError'));

    await expectRoutingError(
      provider.route(
        [
          [18.58, 54.39],
          [18.6, 54.41],
        ],
        'trekking',
      ),
      'aborted',
    );
  });

  it('rejects before any fetch when fewer than two waypoints are given', async () => {
    await expectRoutingError(provider.route([[18.58, 54.39]], 'trekking'), 'unknown');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects with an unknown failure for a malformed success body', async () => {
    fetchSpy.mockResolvedValue(jsonResponse({ type: 'FeatureCollection', features: [] }));

    await expectRoutingError(
      provider.route(
        [
          [18.58, 54.39],
          [18.6, 54.41],
        ],
        'trekking',
      ),
      'unknown',
    );
  });

  it('rejects with an unknown failure when the track length is missing', async () => {
    const { 'track-length': _omit, ...properties } = OK_GEOJSON.features[0].properties;
    fetchSpy.mockResolvedValue(
      jsonResponse({
        ...OK_GEOJSON,
        features: [
          {
            ...OK_GEOJSON.features[0],
            properties,
          },
        ],
      }),
    );

    await expectRoutingError(
      provider.route(
        [
          [18.58, 54.39],
          [18.6, 54.41],
        ],
        'trekking',
      ),
      'unknown',
    );
  });
});
