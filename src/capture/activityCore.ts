import type { NewSignal } from '../store';

/** One Android activity-resumed event; it does not prove what the person did in the app. */
export interface ForegroundActivity {
  packageName: string;
  timestamp: number;
}

export const ACTIVITY_WINDOW_MS = 6 * 60 * 60 * 1000;
/** Revisit recent events in case Android makes them visible after their event time. */
export const ACTIVITY_OVERLAP_MS = 2 * 60 * 1000;

export function activityQueryStart(since: number, lastScan: number): number | null {
  if (!Number.isSafeInteger(since) || since <= 0 || !Number.isSafeInteger(lastScan) || lastScan < 0) return null;
  // Do not include the opt-in millisecond: an event with the same timestamp
  // might have preceded consent. Never re-read the paused period.
  return Math.max(since + 1, lastScan - ACTIVITY_OVERLAP_MS);
}

/** Bound each query and preserve its exclusive end as the next watermark. */
export function activityWindow(from: number, now: number): { from: number; until: number } | null {
  if (!Number.isFinite(from) || !Number.isFinite(now) || from <= 0 || now <= from) return null;
  return { from, until: Math.min(now, from + ACTIVITY_WINDOW_MS) };
}

export function mapForegroundActivity(event: ForegroundActivity, from: number, until: number): NewSignal | null {
  const name = typeof event.packageName === 'string' ? event.packageName.trim() : '';
  if (!name || name.length > 255 || !/^[A-Za-z0-9_.]+$/.test(name) ||
      !Number.isSafeInteger(event.timestamp) || event.timestamp < from || event.timestamp >= until) return null;
  return {
    type: 'app',
    timestamp: event.timestamp,
    // UsageEvents supplies epoch time but not the time zone at the event.
    // UTC displays that instant without inventing a past local time zone.
    tz: 'UTC',
    title: `App in foreground: ${name}`,
    detail: 'Android reported an app activity moving to the foreground; what happened inside it is unknown.',
    source: 'sensor',
    confidence: 0.9,
    externalId: `activity:${name}:${event.timestamp}`,
  };
}

export interface ActivityScanResult { scanned: boolean; added: number; reason?: string; }

/** Keep the consent/permission rechecks adjacent to the write, including after an async read. */
export async function scanActivityWindow(options: {
  from: number;
  now: number;
  active: () => boolean;
  hasAccess: () => Promise<boolean>;
  query: (from: number, until: number) => Promise<ForegroundActivity[]>;
  save: (inputs: NewSignal[]) => Promise<number>;
  hadPersistFailure: () => boolean;
  advance: (until: number) => void;
}): Promise<ActivityScanResult> {
  if (!options.active()) return { scanned: false, added: 0, reason: 'off' };
  if (!(await options.hasAccess())) return { scanned: false, added: 0, reason: 'no-permission' };
  if (!options.active()) return { scanned: false, added: 0, reason: 'off' };
  const window = activityWindow(options.from, options.now);
  if (!window) return { scanned: true, added: 0 };
  const events = await options.query(window.from, window.until);
  if (!options.active() || !(await options.hasAccess()) || !options.active()) {
    return { scanned: false, added: 0, reason: 'off-or-permission' };
  }
  const inputs = events.map((event) => mapForegroundActivity(event, window.from, window.until)).filter((item) => item !== null);
  const added = inputs.length ? await options.save(inputs) : 0;
  if (options.hadPersistFailure()) return { scanned: false, added, reason: 'storage-failed' };
  if (!options.active()) return { scanned: false, added, reason: 'off' };
  options.advance(window.until);
  return { scanned: true, added };
}
