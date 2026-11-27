/**
 * Timezone helpers. Every record carries its own IANA zone (Signal.tz);
 * display and day grouping use the record's zone, never the device zone
 * silently. The device zone is only the fallback for records without one.
 */

export function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function zoneOf(s: { tz?: string }): string {
  return s.tz || deviceZone();
}

const partCache = new Map<string, Intl.DateTimeFormat>();
function partsFmt(tz: string): Intl.DateTimeFormat {
  let f = partCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    partCache.set(tz, f);
  }
  return f;
}

export interface ZoneParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function partsInZone(ts: number, tz: string): ZoneParts {
  const out: Record<string, string> = {};
  for (const p of partsFmt(tz).formatToParts(ts)) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour),
    minute: Number(out.minute),
    second: Number(out.second),
  };
}

/** Offset of `tz` at instant `ts`, in ms (zone wall clock minus UTC). */
export function tzOffsetMs(ts: number, tz: string): number {
  const p = partsInZone(ts, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - (ts - (ts % 1000));
}

/** Epoch ms of local midnight in `tz` for the day containing `ts`. DST-safe. */
export function dayStartInZone(ts: number, tz: string): number {
  const p = partsInZone(ts, tz);
  let guess = Date.UTC(p.year, p.month - 1, p.day);
  // Offset can differ between the guess and true midnight (DST); converge.
  for (let i = 0; i < 3; i++) {
    const start = guess - tzOffsetMs(guess, tz);
    const q = partsInZone(start, tz);
    if (q.year === p.year && q.month === p.month && q.day === p.day && q.hour === 0 && q.minute === 0) {
      return start;
    }
    guess = Date.UTC(q.year, q.month - 1, q.day);
  }
  return guess - tzOffsetMs(guess, tz);
}

/** 'YYYY-MM-DD' in the record's zone. */
export function dayKeyInZone(ts: number, tz: string): string {
  const p = partsInZone(ts, tz);
  const m = p.month.toString().padStart(2, '0');
  const d = p.day.toString().padStart(2, '0');
  return `${p.year}-${m}-${d}`;
}

const timeCache = new Map<string, Intl.DateTimeFormat>();
function timeFmt(tz: string): Intl.DateTimeFormat {
  let f = timeCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    timeCache.set(tz, f);
  }
  return f;
}

/** '10:40 AM' in the given zone. */
export function fmtTimeZ(ts: number, tz: string): string {
  return timeFmt(tz).format(ts);
}

const dateCache = new Map<string, Intl.DateTimeFormat>();
function dateFmt(tz: string): Intl.DateTimeFormat {
  let f = dateCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-IN', {
      timeZone: tz,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
    dateCache.set(tz, f);
  }
  return f;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 'Today · Sun, 22 Nov' style label. Rule: the calendar date shown is the day's
 * own date in its own zone `tz`; "Today"/"Yesterday" mean relative to the date
 * on THIS phone right now (device zone). One rule on every screen, so the same
 * date never reads "Today" on one screen and "Yesterday" on another.
 */
export function fmtDateLabelZ(ts: number, now: number, tz: string): string {
  const base = dateFmt(tz).format(ts);
  const civil = (k: string) => {
    const [y, m, d] = k.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  const dayIdx = Math.round((civil(dayKeyInZone(ts, tz)) - civil(dayKeyInZone(now, deviceZone()))) / DAY_MS);
  if (dayIdx === 0) return `Today · ${base}`;
  if (dayIdx === -1) return `Yesterday · ${base}`;
  return base;
}

const shortCache = new Map<string, Intl.DateTimeFormat>();
/** Short zone label at an instant, e.g. 'IST', 'UTC', 'GMT+5:30'. */
export function zoneShort(ts: number, tz: string): string {
  try {
    let f = shortCache.get(tz);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' });
      shortCache.set(tz, f);
    }
    const part = f.formatToParts(ts).find((p) => p.type === 'timeZoneName');
    return part?.value ?? tz;
  } catch {
    return tz;
  }
}

/** Time-of-day greeting driven by the *displayed* zone, not the device clock. */
export function greetingFor(ts: number, tz: string): string {
  const h = partsInZone(ts, tz).hour;
  if (h < 5) return 'Up late';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 21) return 'Good evening';
  return 'Winding down';
}
