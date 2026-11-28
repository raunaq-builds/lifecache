import { Contradiction, Signal } from '../types';
import { effectiveEnd, haversineKm } from './cluster';
import { dayKeyInZone, partsInZone, zoneOf } from './tz';

/** Silence longer than this between two consecutive signals becomes a candidate gap. */
export const GAP_THRESHOLD_MS = 2.5 * 60 * 60 * 1000; // 2.5 h
/**
 * Implied speed above this between two fixes is impossible even by air
 * (a commercial jet cruises at about 900 km/h). Slower jumps may be a flight
 * and are NOT flagged: a real trip must not be called a contradiction.
 */
export const IMPOSSIBLE_KMH = 1000;
/** Fixes closer in time than this are treated as simultaneous for the speed test. */
export const MIN_DT_MS = 60 * 1000;

function hours(ts: number, tz: string): number {
  return partsInZone(ts, tz).hour;
}

function spansNight(a: number, b: number, tz: string): boolean {
  if (b - a < 4 * 60 * 60 * 1000) return false;
  if (dayKeyInZone(a, tz) !== dayKeyInZone(b, tz)) return true;
  return hours(a, tz) >= 22 || hours(b, tz) <= 6;
}

/** Deterministic: the same window always gets the same id, so lists do not re-mount on every render. */
const idFor = (kind: string, from: number, to: number) => `inf-${kind}-${from}-${to}`;

/**
 * Missing-event inference: rule-based gap filling.
 * Every output is source 'inferred' with a confidence well below real evidence.
 * This is deterministic heuristics, not an AI model.
 */
export function inferGaps(evidence0: Signal[], now: number): Signal[] {
  // A save-time record's time is when the file arrived, not an event time: it never anchors movement or ends a silent window.
  const evidence = evidence0.filter((s) => s.timeBasis !== 'saved');
  const savedOnly = evidence0.filter((s) => s.timeBasis === 'saved');
  const sorted = [...evidence].sort((a, b) => a.timestamp - b.timestamp);
  const out: Signal[] = [];
  // A fix another record contradicts is not a safe anchor for a travel guess.
  const disputed = new Set(detectContradictions(evidence).flatMap((c) => c.signalIds));
  // Anchor movement to the last fix that actually has coordinates,
  // so a coord-less voice note in between does not hide a drive leg.
  let prevFix: Signal | undefined;
  let runEnd = sorted.length ? effectiveEnd(sorted[0]) : 0;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const next = sorted[i];
    if (prev.lat != null && prev.lon != null) prevFix = prev;
    // Silence is measured from the latest moment any earlier record occupies,
    // so a short calendar block that is still running covers the gap.
    const silentFrom = Math.max(runEnd, prev.timestamp);
    runEnd = Math.max(runEnd, effectiveEnd(next));
    const gap = next.timestamp - silentFrom;
    if (gap < GAP_THRESHOLD_MS) continue;

    const moved =
      prevFix && next.lat != null && next.lon != null
        ? haversineKm(prevFix, next)
        : 0;

    // Anchor the window at its start and keep its end, so the UI can show
    // an interval ("9:40 PM - 4:22 AM") instead of a misleading instant,
    // and overnight rest groups with the evening it began on.
    const base = {
      id: idFor(spansNight(prev.timestamp, next.timestamp, zoneOf(prev)) ? 'rest' : moved > 3 ? 'travel' : 'gap', silentFrom, next.timestamp),
      timestamp: silentFrom,
      endTime: next.timestamp,
      source: 'inferred' as const,
      tz: zoneOf(prev),
      people: [],
      createdAt: now,
      updatedAt: now,
    };

    // If a calendar entry covers the whole window, say so: the window is not "empty" of records,
    // but the entry is a plan, not proof of presence.
    const stay = sorted.find(
      (c) => c.type === 'calendar' && !c.allDay && c.endTime != null && c.timestamp <= silentFrom && c.endTime >= next.timestamp,
    );
    // Save-time records stay out of the anchors (their time is arrival, not the event), but the window must not
    // claim to be empty of records. Say they exist and that their real time is unknown.
    const savedIn = savedOnly.filter((r) => r.timestamp > silentFrom && r.timestamp < next.timestamp);
    const savedNote = savedIn.length
      ? ` ${savedIn.length} saved-time record${savedIn.length > 1 ? 's' : ''} ("${savedIn[0].title}"${savedIn.length > 1 ? ' and more' : ''}) arrived on the phone in this window. Their real time is unknown, so they do not change this estimate.`
      : '';
    const stayNote = stay ? ` The calendar has "${stay.title}" covering this time. That is a plan, not proof of presence.` : '';
    if (spansNight(prev.timestamp, next.timestamp, zoneOf(prev))) {
      out.push({
        ...base,
        type: 'location',
        title: 'Likely rest / overnight stay',
        detail: stay
          ? `No signals for ${Math.round(gap / 3600000)}h spanning late night. Fits the calendar entry "${stay.title}", which is a plan, not proof. Inferred from the gap, not captured.${savedNote}`
          : `No signals for ${Math.round(gap / 3600000)}h spanning late night. Inferred from the gap, not captured.${savedNote}`,
        place: prev.place ?? next.place,
        lat: prev.lat,
        lon: prev.lon,
        confidence: 0.6,
      });
    } else if (moved > 3 && !disputed.has(prev.id) && !disputed.has(next.id) && !(prevFix && disputed.has(prevFix.id))) {
      out.push({
        ...base,
        type: 'location',
        title: `Likely travel: ${prevFix?.place ?? prev.place ?? 'unknown'} to ${next.place ?? 'unknown'}`,
        detail: `${moved.toFixed(0)} km between fixes with no signals for ${(
          gap / 3600000
        ).toFixed(1)}h. Route and mode unknown.${savedNote}`,
        confidence: Math.min(0.7, 0.45 + moved / 500),
      });
    } else {
      out.push({
        ...base,
        type: 'app',
        title: 'Unaccounted time',
        detail:
          moved > 3
            ? `${(gap / 3600000).toFixed(1)}h with no captured signals. A fix next to this window is disputed, so no travel is assumed.${stayNote}${savedNote}`
            : `${(gap / 3600000).toFixed(1)}h with no captured signals. Nothing is assumed about this window.${stayNote}${savedNote}`,
        place: prev.place,
        confidence: 0.35,
      });
    }
  }
  return out;
}

/**
 * Contradiction handling: flag signal pairs that cannot both be true.
 * The app surfaces these instead of silently picking one.
 */
export function detectContradictions(evidence0: Signal[]): Contradiction[] {
  // Never combine a save-time (arrival) timestamp with capture GPS: that would invent impossible travel.
  const evidence = evidence0.filter((s) => s.timeBasis !== 'saved');
  const sorted = [...evidence].sort((a, b) => a.timestamp - b.timestamp);
  const out: Contradiction[] = [];

  let lastFix: Signal | undefined;
  for (let i = 0; i < sorted.length; i++) {
    const b = sorted[i];
    const a = lastFix;
    if (b.lat != null && b.lon != null) lastFix = b;
    if (
      a &&
      a.lat != null &&
      a.lon != null &&
      b.lat != null &&
      b.lon != null &&
      a.id !== b.id
    ) {
      const dtH = Math.max(b.timestamp - a.timestamp, MIN_DT_MS) / 3600000;
      if (b.timestamp - a.timestamp < 6 * 3600000) {
        const km = haversineKm(a, b);
        const kmh = km / dtH;
        if (kmh > IMPOSSIBLE_KMH && km > 30) {
          out.push({
            id: `con-${a.id}-${b.id}`,
            signalIds: [a.id, b.id],
            kind: 'impossible-travel',
            reason: `${km.toFixed(0)} km in ${Math.round(
              dtH * 60,
            )} min (${Math.round(kmh)} km/h, faster than a commercial flight) between "${a.title}" and "${b.title}".`,
            suggestion:
              'Check the timestamp or location of one of these records. One fix is probably wrong or from another device.',
          });
        }
      }
    }
  }

  // Possible overlaps between calendar entries: every pair, not just neighbours,
  // and entries that start together count. Entries the calendar marks all-day are
  // skipped, and so are spans over 12 h, which are treated as background entries
  // (a stay, a trip) rather than something attended exclusively. That 12 h line is
  // a judgement call, not a rule from the calendar; identical duplicates (same title and
  // time, e.g. the same entry in two calendars) are not contradictions.
  const cal = sorted.filter(
    (s) => s.type === 'calendar' && !s.allDay && (s.endTime == null || s.endTime - s.timestamp <= 12 * 3600000),
  );
  for (let i = 0; i < cal.length; i++) {
    for (let j = i + 1; j < cal.length; j++) {
      const a = cal[i];
      const b = cal[j];
      if (a.endTime == null || a.endTime <= a.timestamp) continue; // an entry with no end cannot contain another
      if (b.timestamp >= a.endTime) continue;
      if (a.title === b.title && a.timestamp === b.timestamp && a.endTime === b.endTime) continue;
      out.push({
        id: `con-${a.id}-${b.id}`,
        signalIds: [a.id, b.id],
        kind: 'overlap',
        reason: `Possible conflict: "${a.title}" and "${b.title}" overlap in time.`,
        suggestion: 'You likely attended only one. Edit or delete the other.',
      });
    }
  }
  return out;
}
