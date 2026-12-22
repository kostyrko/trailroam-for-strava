import { TestBed } from '@angular/core/testing';
import { TRAILROAM_REPOSITORIES } from '../../storage/repositories/repositories.token';
import { RoutingPreferencesService } from './routing-preferences.service';

describe('RoutingPreferencesService', () => {
  const settings = {
    id: 'default' as const,
    mapProvider: 'openfreemap' as const,
    createdAt: '2026-08-18T00:00:00.000Z',
    updatedAt: '2026-08-18T00:00:00.000Z',
  };
  let get: ReturnType<typeof vi.fn>;
  let getOrCreateDefault: ReturnType<typeof vi.fn>;
  let put: ReturnType<typeof vi.fn>;
  let service: RoutingPreferencesService;

  beforeEach(() => {
    get = vi.fn().mockResolvedValue(settings);
    getOrCreateDefault = vi.fn().mockResolvedValue(settings);
    put = vi.fn().mockResolvedValue('default');
    TestBed.configureTestingModule({
      providers: [
        RoutingPreferencesService,
        {
          provide: TRAILROAM_REPOSITORIES,
          useValue: { settings: { get, getOrCreateDefault, put } },
        },
      ],
    });
    service = TestBed.inject(RoutingPreferencesService);
  });

  it('uses the sport-derived profile when no valid preference is stored', async () => {
    await expect(service.profileForSportType('Ride', 'fastbike')).resolves.toBe('fastbike');
  });

  it('returns the saved profile for that sport only', async () => {
    get.mockResolvedValue({
      ...settings,
      routingProfileBySportType: { Ride: 'safety', Hike: 'not-a-profile' },
    });

    await expect(service.profileForSportType('Ride', 'fastbike')).resolves.toBe('safety');
    await expect(service.profileForSportType('Hike', 'trekking')).resolves.toBe('trekking');
  });

  it('merges an explicit profile choice into existing settings', async () => {
    getOrCreateDefault.mockResolvedValue({
      ...settings,
      routingProfileBySportType: { Hike: 'trekking' },
    });

    await service.saveProfileForSportType('Ride', 'safety');

    expect(put).toHaveBeenCalledWith(
      expect.objectContaining({
        routingProfileBySportType: { Hike: 'trekking', Ride: 'safety' },
      }),
    );
  });
});
