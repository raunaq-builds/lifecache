import type { NewSignal } from '../store';

/** The few fields of a device calendar event this app reads. Notes and guest lists are never read. */
export interface DeviceCalendarEvent {
  id?: string;
  instanceId?: string;
  title?: string | null;
  location?: string | null;
  timeZone?: string | null;
  startDate?: string | Date;
  endDate?: string | Date;
  allDay?: boolean;
  status?: string | null;
}

const ms = (v: string | Date | undefined): number => (v == null ? NaN : new Date(v).getTime());

/**
 * Pure mapping from a device calendar event to a record. Returns null for
 * events that must not become a record (cancelled, unreadable time).
 * Deterministic externalId lets repeated scans skip what is already stored.
 */
export function mapCalendarEvent(e: DeviceCalendarEvent): NewSignal | null {
  if ((e.status ?? '').toString().toLowerCase() === 'canceled') return null;
  if ((e.status ?? '').toString().toLowerCase() === 'cancelled') return null;
  const start = ms(e.startDate);
  if (!isFinite(start)) return null;
  const endRaw = ms(e.endDate);
  const end = isFinite(endRaw) && endRaw > start ? endRaw : undefined;
  const title = (e.title ?? '').trim() || 'Calendar event';
  const place = (e.location ?? '').trim();
  const key = e.instanceId || `${e.id ?? 'unknown'}@${start}`;
  return {
    type: 'calendar',
    timestamp: start,
    ...(end ? { endTime: end } : {}),
    title: title.slice(0, 200),
    detail: e.allDay ? 'All-day entry from the device calendar' : 'Entry from the device calendar',
    ...(place ? { place: place.slice(0, 200) } : {}),
    ...(e.timeZone ? { tz: e.timeZone } : {}),
    ...(e.allDay ? { allDay: true } : {}),
    source: 'sensor',
    confidence: 0.9,
    externalId: `cal:${key}`,
  } as NewSignal;
}

/**
 * Guard against wiping imported calendar records on one empty answer.
 * An empty event list while earlier imports exist could be a provider hiccup
 * or a real "all deleted". Hold the first such scan; a second consecutive
 * empty scan is accepted as real and the deletions go through.
 */
export function holdEmptyCalendarSync(eventCount: number, existingImported: number, emptyStreak: number): boolean {
  return eventCount === 0 && existingImported > 0 && emptyStreak < 1;
}
