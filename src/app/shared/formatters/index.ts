export function formatDistance(meters: number | undefined): string {
  if (meters === undefined || meters === 0) { return '\u2014'; }
  return `${(meters / 1000).toFixed(2)} km`;
}

/**
 * Format a summed/aggregate distance (e.g. across many activities). Unlike {@link formatDistance},
 * the 0 case renders as "0 km" (a meaningful total) instead of an em-dash, and large totals drop
 * decimals: whole kilometres at >=100 km, one decimal below. Used by activity/route stat bars.
 */
export function formatAggregateDistance(meters: number): string {
  if (meters === 0) { return '0 km'; }
  const km = meters / 1000;
  return km >= 100 ? `${km.toFixed(0)} km` : `${km.toFixed(1)} km`;
}

export function formatDuration(seconds: number | undefined): string {
  if (seconds === undefined || seconds === 0) { return '\u2014'; }
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) { return `${h}h ${m}m`; }
  return `${m}m`;
}

export function formatDurationHours(seconds: number | undefined): string {
  return formatDuration(seconds);
}

export function formatSpeed(metersPerSecond: number | undefined): string {
  if (metersPerSecond === undefined || metersPerSecond === 0) { return '\u2014'; }
  return `${(metersPerSecond * 3.6).toFixed(1)} km/h`;
}

export function formatSpeedKmh(speedMs: number | undefined): string {
  return formatSpeed(speedMs);
}

export function formatElevation(meters: number | undefined): string {
  if (meters === undefined || meters === 0) { return '\u2014'; }
  return `${meters.toFixed(0)} m`;
}

type DateInput = string | Date;
type DateLocale = string | string[] | undefined;

export function formatDate(iso: DateInput, locale?: DateLocale): string {
  const d = new Date(iso);
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDateShort(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const isThisYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(isThisYear ? {} : { year: 'numeric' }),
  });
}

/**
 * Formats a date and time for display. The default joined form preserves the existing activity
 * display string; `localeDateTime` preserves views that historically used one locale formatter.
 */
export function formatDateWithTime(
  iso: DateInput,
  options?: { locale?: DateLocale; localeDateTime?: boolean },
): string {
  const d = new Date(iso);
  const dateOptions = { month: 'short', day: 'numeric', year: 'numeric' } as const;
  if (options?.localeDateTime) {
    return d.toLocaleDateString(options.locale, {
      ...dateOptions,
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return d.toLocaleDateString(options?.locale, dateOptions) +
    ' at ' + d.toLocaleTimeString(options?.locale, { hour: '2-digit', minute: '2-digit' });
}

// A planned day has no time of day. Use local noon to keep it on the chosen calendar day.
export function plannedStartDate(route: { plannedDate?: string; createdAt: string }): string {
  return route.plannedDate ? new Date(route.plannedDate + 'T12:00:00').toISOString() : route.createdAt;
}

export function formatDateInput(iso: string | null): string {
  if (!iso) { return ''; }
  const d = new Date(iso);
  if (isNaN(d.getTime())) { return ''; }
  return d.toISOString().slice(0, 10);
}

export function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function computeSpeed(
  metersPerSecond: number | undefined,
  distanceMeters: number | undefined,
  movingTimeSeconds: number | undefined,
): number | undefined {
  if (metersPerSecond !== undefined && metersPerSecond !== 0) { return metersPerSecond; }
  if (distanceMeters && movingTimeSeconds) { return distanceMeters / movingTimeSeconds; }
  return undefined;
}

export function formatHeartrate(bpm: number | undefined): string {
  if (bpm === undefined || bpm === 0) { return '\u2014'; }
  return `${bpm.toFixed(0)} bpm`;
}

export function formatTemperature(celsius: number | undefined): string {
  if (celsius === undefined) { return '\u2014'; }
  return `${Math.round(celsius)}\u00B0C`;
}
