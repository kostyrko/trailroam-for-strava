import { Injectable, inject } from '@angular/core';
import { plannedStartDate } from './formatters';
import JSZip from 'jszip';
import { TRAILROAM_REPOSITORIES } from '../storage/repositories/repositories.token';
import { environment } from '../../environments/environment';
import type {
  ActivityRecord,
  PlannedRouteRecord,
  RouteGeometryRecord,
} from '../storage/storage.models';

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .substring(0, 100) || 'activity'
  );
}

export function sportTypeSlug(sportType: string): string {
  return sportType
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^\w-]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

export function buildTrailGpx(
  trailName: string,
  segments: {
    name: string;
    startDate: string | undefined;
    coordinates: [number, number][];
    elevations?: number[];
  }[],
): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="${environment.appName}"`,
    '  xmlns="http://www.topografix.com/GPX/1/1">',
  ];

  for (const seg of segments) {
    lines.push('  <trk>');
    lines.push(`    <name>${escapeXml(seg.name)}</name>`);
    if (seg.startDate) {
      lines.push(`    <time>${new Date(seg.startDate).toISOString()}</time>`);
    }
    lines.push('    <trkseg>');
    const hasElevation = !!seg.elevations && seg.elevations.length === seg.coordinates.length;
    seg.coordinates.forEach(([lng, lat], i) => {
      if (hasElevation) {
        lines.push(
          `      <trkpt lat="${lat}" lon="${lng}"><ele>${seg.elevations![i]}</ele></trkpt>`,
        );
      } else {
        lines.push(`      <trkpt lat="${lat}" lon="${lng}"></trkpt>`);
      }
    });
    lines.push('    </trkseg>');
    lines.push('  </trk>');
  }

  lines.push('</gpx>');
  return lines.join('\n');
}

export function buildGpx(activity: ActivityRecord, route: RouteGeometryRecord): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="${environment.appName}"`,
    '  xmlns="http://www.topografix.com/GPX/1/1">',
    '  <trk>',
    `    <name>${escapeXml(activity.name)}</name>`,
    ...(activity.startDate
      ? [`    <time>${new Date(activity.startDate).toISOString()}</time>`]
      : []),
    '  <trkseg>',
  ];

  const hasElevation = !!route.elevations && route.elevations.length === route.coordinates.length;
  route.coordinates.forEach(([lng, lat], i) => {
    if (hasElevation) {
      lines.push(
        `      <trkpt lat="${lat}" lon="${lng}"><ele>${route.elevations![i]}</ele></trkpt>`,
      );
    } else {
      lines.push(`      <trkpt lat="${lat}" lon="${lng}"></trkpt>`);
    }
  });

  lines.push('    </trkseg>', '  </trk>', '</gpx>');

  return lines.join('\n');
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function triggerDownload(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'application/gpx+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function triggerZipDownload(zip: JSZip, filename: string): void {
  zip.generateAsync({ type: 'blob' }).then((blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });
}

@Injectable({ providedIn: 'root' })
export class GpxExportService {
  private readonly repositories = inject(TRAILROAM_REPOSITORIES);

  async exportActivity(
    activity: ActivityRecord,
  ): Promise<{ success: true } | { success: false; reason: string }> {
    if (!activity.hasRoute || activity.routeSyncStatus !== 'route_synced') {
      return { success: false, reason: `No GPS route available for "${activity.name}".` };
    }

    const geometry = await this.repositories.routeGeometry.get(activity.id);
    if (!geometry || geometry.coordinates.length < 2) {
      return { success: false, reason: `No GPS route available for "${activity.name}".` };
    }

    const route: RouteGeometryRecord = geometry;
    const gpx = buildGpx(activity, route);
    const date = activity.startDate ? activity.startDate.slice(0, 10) : 'unknown';
    const id = activity.providerActivityId;
    const type = sportTypeSlug(activity.sportType);
    triggerDownload(gpx, `${date}_${id}_${type}.gpx`);
    return { success: true };
  }

  async exportActivitiesAsZip(
    activities: ActivityRecord[],
  ): Promise<{ exported: number; skipped: number }> {
    const zip = new JSZip();
    const built = await this.buildZip(zip, activities);
    if (built.exported === 0) {
      return { exported: 0, skipped: built.skipped };
    }
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    triggerZipDownload(zip, `${environment.appSlug}-export-${timestamp}.zip`);
    return built;
  }

  async buildZip(
    zip: JSZip,
    activities: ActivityRecord[],
  ): Promise<{ exported: number; skipped: number }> {
    let exported = 0;
    let skipped = 0;
    for (const activity of activities) {
      if (!activity.hasRoute || activity.routeSyncStatus !== 'route_synced') {
        skipped++;
        continue;
      }
      const geometry = await this.repositories.routeGeometry.get(activity.id);
      if (!geometry || geometry.coordinates.length < 2) {
        skipped++;
        continue;
      }
      const gpx = buildGpx(activity, geometry);
      const date = activity.startDate ? activity.startDate.slice(0, 10) : 'unknown';
      const id = activity.providerActivityId;
      const type = sportTypeSlug(activity.sportType);
      const filename = `${date}_${id}_${type}.gpx`;
      zip.file(filename, gpx);
      exported++;
    }
    return { exported, skipped };
  }

  async exportTrail(
    trailName: string,
    segments: { name: string; startDate: string | undefined; activityId: string }[],
  ): Promise<{ success: true } | { success: false; reason: string }> {
    const gpxSegments: {
      name: string;
      startDate: string | undefined;
      coordinates: [number, number][];
      elevations?: number[];
    }[] = [];

    for (const seg of segments) {
      const geometry = await this.repositories.routeGeometry.get(seg.activityId);
      if (!geometry || geometry.coordinates.length < 2) {
        continue;
      }
      gpxSegments.push({
        name: seg.name,
        startDate: seg.startDate,
        coordinates: geometry.coordinates,
        elevations: geometry.elevations,
      });
    }

    if (gpxSegments.length === 0) {
      return { success: false, reason: 'No GPS route data available for this trail.' };
    }

    const gpx = buildTrailGpx(trailName, gpxSegments);
    const filename = `${slugify(trailName)}-trail.gpx`;
    triggerDownload(gpx, filename);
    return { success: true };
  }

  /**
   * Exports a planned route (drawn in the Trail Creator) as a single-segment GPX. Includes `<ele>`
   * per waypoint when the route has an elevation profile; otherwise the `<trkpt>` elements omit
   * it. The filename is derived from the route name. Reuses {@link buildTrailGpx} to stay
   * consistent with trail export.
   */
  async exportPlannedRoute(route: PlannedRouteRecord): Promise<void> {
    const gpx = buildTrailGpx(route.name, [
      {
        name: route.name,
        startDate: plannedStartDate(route),
        coordinates: route.coordinates,
        elevations: route.elevations,
      },
    ]);
    triggerDownload(gpx, `${slugify(route.name)}-planned.gpx`);
  }

  /**
   * Exports an arbitrary single-segment coordinate list (e.g. a planned route shown through the
   * standard activity panels, where no `route_geometry` record exists) as a GPX file. Includes
   * `<ele>` per waypoint when {@link elevations} is provided and length-matches; otherwise the
   * `<trkpt>` elements omit it.
   */
  exportRouteGpx(
    name: string,
    startDate: string | undefined,
    coordinates: [number, number][],
    elevations?: number[],
  ): void {
    if (!coordinates || coordinates.length < 2) {
      return;
    }
    const gpx = buildTrailGpx(name, [{ name, startDate, coordinates, elevations }]);
    triggerDownload(gpx, `${slugify(name)}.gpx`);
  }
}
