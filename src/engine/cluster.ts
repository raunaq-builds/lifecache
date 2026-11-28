import { EventCluster, Signal, SignalType } from '../types';

/** Gap beyond which two consecutive signals are treated as separate events. */
export const CLUSTER_GAP_MS = 60 * 60 * 1000; // 60 min
/** Movement beyond this between consecutive signals forces a new event. */
export const CLUSTER_SPLIT_KM = 1.5;
/**
 * The distance split applies only to a pause at one place followed by a move. Fixes
 * closer in time than this, at a speed a vehicle can do, are one journey, not a string
 * of separate stops. Judgement call, not derived from data.
 */
export const CLUSTER_MOVE_MIN_GAP_MS = 15 * 60 * 1000;
/** Faster than this between consecutive fixes is a jump, not travel: always a new event. */
export const CLUSTER_JUMP_KMH = 250;

/** A span longer than this (an overnight stay, an all-day entry) does not count as "covering" what happens inside it. */
export const COVER_MAX_SPAN_MS = 6 * 60 * 60 * 1000;

/** Last moment a record is known to occupy: its end for a short span, else its own time. */
export function effectiveEnd(s: { timestamp: number; endTime?: number }): number {
  return s.endTime != null && s.endTime > s.timestamp && s.endTime - s.timestamp <= COVER_MAX_SPAN_MS
    ? s.endTime
    : s.timestamp;
}

/** Callers must only pass fixes known to carry coordinates. */
export function haversineKm(
  a: { lat?: number; lon?: number },
  b: { lat?: number; lon?: number },
): number {
  const R = 6371;
  const dLat = ((b.lat! - a.lat!) * Math.PI) / 180;
  const dLon = ((b.lon! - a.lon!) * Math.PI) / 180;
  const la1 = (a.lat! * Math.PI) / 180;
  const la2 = (b.lat! * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const TYPE_WORD: Record<SignalType, string> = {
  photo: 'Photo moment',
  screenshot: 'Screenshot',
  voice: 'Voice note',
  location: 'Stop',
  calendar: 'Plans',
  message: 'Conversation',
  document: 'Paperwork',
  app: 'Screen time',
};

function dominantType(signals: Signal[]): SignalType {
  const counts = new Map<SignalType, number>();
  for (const s of signals) counts.set(s.type, (counts.get(s.type) ?? 0) + 1);
  let best: SignalType = signals[0].type;
  let bestN = 0;
  for (const [t, n] of counts) {
    if (n > bestN) {
      best = t;
      bestN = n;
    }
  }
  return best;
}

function clusterTitle(members: Signal[]): string {
  // A calendar entry is the strongest human-authored label for an event.
  const cal = members.find((s) => s.type === 'calendar' && s.title);
  if (cal) return cal.title;
  const place = members.find((s) => s.place)?.place;
  const dom = dominantType(members);
  const word = TYPE_WORD[dom];
  if (place) return `${word} at ${place}`;
  return word;
}

function clusterPlace(members: Signal[]): string | undefined {
  const counts = new Map<string, number>();
  for (const s of members) {
    if (s.place) counts.set(s.place, (counts.get(s.place) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestN = 0;
  for (const [p, n] of counts) {
    if (n > bestN) {
      best = p;
      bestN = n;
    }
  }
  return best;
}

/**
 * Temporal event alignment + clustering.
 * Inferred signals never anchor a cluster: they are attached to the cluster
 * they fall inside (or listed separately by callers).
 */
export function clusterSignals(signals: Signal[]): EventCluster[] {
  const evidence = signals
    .filter((s) => s.source !== 'inferred')
    .sort((a, b) => a.timestamp - b.timestamp);

  const groups: Signal[][] = [];
  let current: Signal[] = [];
  let last: Signal | undefined;
  let runEnd = 0;
  for (const s of evidence) {
    if (last) {
      // Span events (calendar blocks) extend the group to their end time, and
      // the gap is measured from the latest end seen so far in the group, so
      // a record inside a calendar block stays with that block.
      const gap = s.timestamp - runEnd;
      let split = gap > CLUSTER_GAP_MS;
      if (
        !split &&
        last.timeBasis !== 'saved' &&
        s.timeBasis !== 'saved' &&
        last.lat != null &&
        last.lon != null &&
        s.lat != null &&
        s.lon != null &&
        haversineKm(last, s) > CLUSTER_SPLIT_KM
      ) {
        const dtMs = s.timestamp - last.timestamp;
        const km = haversineKm(last, s);
        const kmh = dtMs > 0 ? km / (dtMs / 3600000) : Infinity;
        const continuousMove = dtMs < CLUSTER_MOVE_MIN_GAP_MS && kmh <= CLUSTER_JUMP_KMH;
        if (!continuousMove) split = true;
      }
      if (split) {
        groups.push(current);
        current = [];
        runEnd = 0;
      }
    }
    current.push(s);
    runEnd = Math.max(runEnd, effectiveEnd(s));
    last = s;
  }
  if (current.length) groups.push(current);

  return groups.map((members, i) => {
    const typeCounts: Partial<Record<SignalType, number>> = {};
    for (const s of members)
      typeCounts[s.type] = (typeCounts[s.type] ?? 0) + 1;
    return {
      id: `cluster-${members[0].id}-${i}`,
      title: clusterTitle(members),
      start: members[0].timestamp,
      end: Math.max(...members.map(effectiveEnd)),
      place: clusterPlace(members),
      signals: members,
      typeCounts,
      evidenceCount: members.length,
      inferredCount: 0,
    };
  });
}
