/**
 * Opt-in device-calendar scan (read only).
 *
 * - Nothing runs until the user turns Calendar on in the Capture screen AND
 *   grants the Android calendar permission. The app asks for read access
 *   only; it never writes to the calendar.
 * - Reads title, start/end, location text and time zone. Notes, attendees
 *   and links are not read.
 * - Looks back 30 days from now and imports entries that already started.
 *   Re-scans skip anything already stored (stable externalId), so running
 *   it often is safe.
 */
/** Loaded lazily: an app build without the calendar native module must degrade, not crash at startup. */
function cal(): typeof import('expo-calendar/legacy') | null {
  try {
    return require('expo-calendar/legacy');
  } catch {
    return null;
  }
}
import { store } from '../store';
import { isCaptureActive, setLastCalendarScan, isLoaded, loadCaptureState, getCaptureState, setCalendarEmptyStreak } from './captureState';
import { mapCalendarEvent, holdEmptyCalendarSync } from './calendarMap';

export const CALENDAR_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;

export interface CalendarScanResult {
  scanned: boolean;
  added: number;
  removed?: number;
  updated?: number;
  reason?: string;
}

async function readViaNextApi(now: number): Promise<unknown[] | null> {
  let N: typeof import('expo-calendar');
  try {
    N = require('expo-calendar');
  } catch {
    return null;
  }
  const cals = await N.getCalendars(N.EntityTypes.EVENT);
  console.warn(`[LC-CAL] next path: ${cals.length} calendars`);
  const out: unknown[] = [];
  for (const c of cals) {
    const evs = await c.listEvents(new Date(now - CALENDAR_LOOKBACK_MS), new Date(now));
    for (const ev of evs) {
      const e = ev as unknown as Record<string, unknown>;
      out.push({
        id: e.id,
        calendarId: e.calendarId,
        title: e.title,
        location: e.location,
        startDate: e.startDate,
        endDate: e.endDate,
        allDay: e.allDay,
        timeZone: e.timeZone,
        status: e.status,
      });
    }
  }
  return out;
}

let inFlight: Promise<CalendarScanResult> | null = null;

export function scanCalendar(): Promise<CalendarScanResult> {
  if (inFlight) return inFlight;
  inFlight = run().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function run(): Promise<CalendarScanResult> {
  // Same headless safety as the photo scan: load persisted consent and
  // records if no UI ever mounted in this process. Never seed demo data.
  if (!isLoaded()) await loadCaptureState();
  if (!store.isReady) await store.load(() => []);
  if (!isCaptureActive('calendar')) return { scanned: false, added: 0, reason: 'off' };
  const Calendar = cal();
  if (!Calendar) return { scanned: false, added: 0, reason: 'unavailable' };
  const perm = await Calendar.getCalendarPermissionsAsync();
  if (!perm.granted) return { scanned: false, added: 0, reason: 'no-permission' };
  const now = Date.now();
  let events: unknown[];
  try {
    const cals = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
    if (!cals.length) {
      setLastCalendarScan(now);
      return { scanned: true, added: 0 };
    }
    events = await Calendar.getEventsAsync(
      cals.map((c) => c.id),
      new Date(now - CALENDAR_LOOKBACK_MS),
      new Date(now),
    );
  } catch (legacyErr) {
    // The legacy native path threw (seen on device: ExceptionInInitializerError).
    // Try the library's newer read path once. Read calls only.
    console.warn(`[LC-CAL] legacy path failed: ${String((legacyErr as { message?: string })?.message ?? legacyErr).slice(0, 160)}`);
    const events2 = await readViaNextApi(now);
    if (events2 === null) throw legacyErr;
    if (!events2.length) {
      setLastCalendarScan(now);
      return { scanned: true, added: 0 };
    }
    events = events2;
  }
  const inputs = [] as NonNullable<ReturnType<typeof mapCalendarEvent>>[];
  for (const e of events) {
    const m = mapCalendarEvent(e as never);
    if (m && m.timestamp <= now) inputs.push(m);
  }
  // Re-check consent: it may have been withdrawn while the query ran.
  if (!isCaptureActive('calendar')) return { scanned: false, added: 0, reason: 'off' };
  const streak = getCaptureState().calendarEmptyStreak ?? 0;
  if (holdEmptyCalendarSync(inputs.length, store.countExternal('cal:', now - CALENDAR_LOOKBACK_MS, now), streak)) {
    // Zero events while earlier imports exist: keep everything this time.
    setCalendarEmptyStreak(streak + 1);
    setLastCalendarScan(now);
    return { scanned: true, added: 0, reason: 'empty-held' };
  }
  if (streak) setCalendarEmptyStreak(0);
  const r = await store.syncExternal('cal:', now - CALENDAR_LOOKBACK_MS, now, inputs);
  setLastCalendarScan(now);
  return { scanned: true, added: r.added, removed: r.removed, updated: r.updated };
}
