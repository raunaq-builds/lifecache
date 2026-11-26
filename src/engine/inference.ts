import { Contradiction, Signal } from '../types';
import { haversineKm } from './cluster';
import { dayKeyInZone, partsInZone, zoneOf } from './tz';

/** Silence longer than this between two consecutive signals becomes a candidate gap. */
export const GAP_THRESHOLD_MS = 2.5 * 60 * 60 * 1000; // 2.5 h
/** Implied speed above this between two fixes is physically impossible. */
export const IMPOSSIBLE_KMH = 250;

function hours(ts: number, tz: string): number {
  return partsInZone(ts, tz).hour;
}

function spansNight(a: number, b: number, tz: string): boolean {
  if (b - a < 4 * 60 * 60 * 1000) return false;
  if (dayKeyInZone(a, tz) !== dayKeyInZone(b, tz)) return true;
  return hours(a, tz) >= 22 || hours(b, tz) <= 6;
}

let seq = 0;
const newId = () =>
  `inf-${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;

/**
 * Missing-event inference: rule-based gap filling.
 * Every output is source 'inferred' with a confidence well below real evidence.
 * This is deterministic heuristics, not an AI model.
 */
export function inferGaps(evidence: Signal[], now: number): Signal[] {
  const sorted = [...evidence].sort((a, b) => a.timestamp - b.timestamp);
  const out: Signal[] = [];
  // Anchor movement to the last fix that actually has coordinates,
  // so a coord-less voice note in between does not hide a drive leg.
  let prevFix: Signal | undefined;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const next = sorted[i];
    if (prev.lat != null && prev.lon != null) prevFix = prev;
    const gap = next.timestamp - prev.timestamp;
    if (gap < GAP_THRESHOLD_MS) continue;

    const moved =
      prevFix && next.lat != null && next.lon != null
        ? haversineKm(prevFix, next)
        : 0;

    // Anchor the window at its start and keep its end, so the UI can show
    // an interval ("9:40 PM - 4:22 AM") instead of a misleading instant,
    // and overnight rest groups with the evening it began on.
    const base = {
      id: newId(),
      timestamp: prev.timestamp,
      endTime: next.timestamp,
      source: 'inferred' as const,
      tz: zoneOf(prev),
      people: [],
      createdAt: now,
      updatedAt: now,
    };

    if (spansNight(prev.timestamp, next.timestamp, zoneOf(prev))) {
      out.push({
        ...base,
        type: 'location',
        title: 'Likely rest / overnight stay',
        detail: `No signals for ${Math.round(gap / 3600000)}h spanning late night. Inferred from the gap, not captured.`,
        place: prev.place ?? next.place,
        lat: prev.lat,
        lon: prev.lon,
        confidence: 0.8,
      });
    } else if (moved > 3) {
      out.push({
        ...base,
        type: 'location',
        title: `Likely travel: ${prevFix?.place ?? prev.place ?? 'unknown'} to ${next.place ?? 'unknown'}`,
        detail: `${moved.toFixed(0)} km between fixes with no signals for ${(
          gap / 3600000
        ).toFixed(1)}h. Route and mode unknown.`,
        confidence: Math.min(0.7, 0.45 + moved / 500),
      });
    } else {
      out.push({
        ...base,
        type: 'app',
        title: 'Unaccounted time',
        detail: `${(gap / 3600000).toFixed(1)}h with no captured signals. Nothing is assumed about this window.`,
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
export function detectContradictions(evidence: Signal[]): Contradiction[] {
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
      const dtH = (b.timestamp - a.timestamp) / 3600000;
      if (dtH > 0 && dtH < 6) {
        const km = haversineKm(a, b);
        const kmh = km / dtH;
        if (kmh > IMPOSSIBLE_KMH && km > 30) {
          out.push({
            id: `con-${a.id}-${b.id}`,
            signalIds: [a.id, b.id],
            kind: 'impossible-travel',
            reason: `${km.toFixed(0)} km in ${Math.round(
              dtH * 60,
            )} min (${Math.round(kmh)} km/h) between "${a.title}" and "${b.title}".`,
            suggestion:
              'Check the timestamp or location of one of these records. One fix is probably wrong or from another device.',
          });
        }
      }
    }
  }

  // Overlapping calendar commitments
  const cal = sorted.filter((s) => s.type === 'calendar');
  for (let i = 1; i < cal.length; i++) {
    const a = cal[i - 1];
    const b = cal[i];
    if (a.endTime && b.timestamp < a.endTime && a.timestamp < b.timestamp) {
      out.push({
        id: `con-${a.id}-${b.id}`,
        signalIds: [a.id, b.id],
        kind: 'overlap',
        reason: `"${a.title}" and "${b.title}" overlap in time.`,
        suggestion: 'You likely attended only one. Edit or delete the other.',
      });
    }
  }
  return out;
}
