import { Injectable, inject } from '@angular/core';
import { TRAILROAM_REPOSITORIES } from '../../storage/repositories/repositories.token';
import type { RoutingProfileId } from './routing.models';

const ROUTING_PROFILES = new Set<RoutingProfileId>([
  'trekking',
  'fastbike',
  'safety',
  'shortest',
  'fastbike-lowtraffic',
  'trekking-steep',
  'trekking-ignore-cr',
  'vm-forum-liegerad-schnell',
]);

/** Persists explicit routing-profile overrides by sport type in the existing settings record. */
@Injectable({ providedIn: 'root' })
export class RoutingPreferencesService {
  private readonly repositories = inject(TRAILROAM_REPOSITORIES);

  /** Returns a saved explicit profile, or the caller's sport-derived fallback. */
  async profileForSportType(
    sportType: string,
    fallback: RoutingProfileId,
  ): Promise<RoutingProfileId> {
    const profile = (await this.repositories.settings.get())?.routingProfileBySportType?.[sportType];
    return isRoutingProfileId(profile) ? profile : fallback;
  }

  /** Saves the user's explicit profile choice without changing other settings or sports. */
  async saveProfileForSportType(sportType: string, profile: RoutingProfileId): Promise<void> {
    const settings = await this.repositories.settings.getOrCreateDefault();
    await this.repositories.settings.put({
      ...settings,
      routingProfileBySportType: {
        ...settings.routingProfileBySportType,
        [sportType]: profile,
      },
      updatedAt: new Date().toISOString(),
    });
  }
}

function isRoutingProfileId(value: unknown): value is RoutingProfileId {
  return typeof value === 'string' && ROUTING_PROFILES.has(value as RoutingProfileId);
}
