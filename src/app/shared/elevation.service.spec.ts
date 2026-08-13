import { TestBed } from '@angular/core/testing';
import { ElevationService } from './elevation.service';

function okResponse(elevation: number[]): Response {
  return { ok: true, json: async () => ({ elevation }) } as unknown as Response;
}

function httpError(status = 500): Response {
  return { ok: false, status } as unknown as Response;
}

describe('ElevationService', () => {
  let service: ElevationService;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    TestBed.configureTestingModule({ providers: [ElevationService] });
    service = TestBed.inject(ElevationService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns an empty array for no coordinates without calling the API', async () => {
    await expect(service.getElevations([])).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns the elevation for each coordinate in order', async () => {
    fetchMock.mockResolvedValue(okResponse([100, 200, 150]));
    const coords: [number, number][] = [
      [19, 50],
      [19.1, 50.1],
      [19.2, 50.2],
    ];

    await expect(service.getElevations(coords)).resolves.toEqual([100, 200, 150]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // URLSearchParams percent-encodes the comma separators; decode to assert the human-readable form.
    const url = decodeURIComponent(String(fetchMock.mock.calls[0][0]));
    expect(url).toContain('latitude=50.00000,50.10000,50.20000');
    expect(url).toContain('longitude=19.00000,19.10000,19.20000');
  });

  it('batches requests above 100 coordinates and concatenates the results', async () => {
    fetchMock
      .mockResolvedValueOnce(okResponse(Array(100).fill(1)))
      .mockResolvedValueOnce(okResponse([2, 3]));
    const coords: [number, number][] = Array.from({ length: 102 }, (_, i) => [i, i]);

    const result = await service.getElevations(coords);
    expect(result).toHaveLength(102);
    expect(result[0]).toBe(1);
    expect(result[100]).toBe(2);
    expect(result[101]).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns an empty array on an HTTP error', async () => {
    fetchMock.mockResolvedValue(httpError(503));
    await expect(service.getElevations([[19, 50]])).resolves.toEqual([]);
  });

  it('returns an empty array when the response is malformed or mismatched', async () => {
    fetchMock.mockResolvedValue(okResponse([100])); // wrong length for 2 coords
    await expect(
      service.getElevations([
        [19, 50],
        [19.1, 50.1],
      ]),
    ).resolves.toEqual([]);

    fetchMock.mockResolvedValue(okResponse([])); // missing elevation data
    await expect(service.getElevations([[19, 50]])).resolves.toEqual([]);
  });

  it('returns an empty array when the fetch rejects (offline)', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(service.getElevations([[19, 50]])).resolves.toEqual([]);
  });
});
