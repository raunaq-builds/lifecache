import { Contradiction, EventCluster, Signal, SignalType } from '../types';
import { haversineKm } from './cluster';
import { zoneOf } from './tz';

/** A calendar block this short or shorter is expected to be where it says. */
export const CAL_MAX_SPAN_MS = 6 * 60 * 60 * 1000;
/** A fix this far from a short calendar block's place disagrees with it. */
export const CAL_MISMATCH_KM = 8;
/** Records within this window of a planned block count as corroboration. */
export const CORROBORATION_PAD_MS = 30 * 60 * 1000;

export interface EventConfidence {
  /** 0..1. Agreement between independent kinds of records, not model certainty. */
  score: number;
  label: 'one kind of record' | 'two kinds agree' | 'several kinds agree' | 'disputed';
  /** Plain-language reasons, shown to the user. */
  reasons: string[];
  sourceTypes: SignalType[];
  disputed: boolean;
}

/**
 * Evidence confidence for one reconstructed event.
 * Deterministic and explainable: it rises with the number of independent
 * record TYPES that agree (a photo plus a location fix plus a calendar
 * block), is scaled by the records' own confidence, and is capped when
 * a contradiction touches the event. It never claims an event is certain.
 */
export function eventConfidence(
  cluster: EventCluster,
  contradictions: Contradiction[] = [],
): EventConfidence {
  const ev = cluster.signals.filter((s) => s.source !== 'inferred');
  const types = [...new Set(ev.map((s) => s.type))];
  const ids = new Set(ev.map((s) => s.id));
  const disputed = contradictions.some((c) => c.signalIds.some((id) => ids.has(id)));
  const base = types.length >= 4 ? 0.9 : types.length === 3 ? 0.82 : types.length === 2 ? 0.7 : 0.5;
  const meanConf = ev.length ? ev.reduce((a, s) => a + s.confidence, 0) / ev.length : 0;
  let score = Math.min(0.95, base * (0.6 + 0.4 * meanConf));
  const reasons: string[] = [];
  reasons.push(
    types.length === 1
      ? `Only one kind of record (${types[0]}).`
      : `${types.length} kinds of records fall in this time window: ${types.join(', ')}. They may still come from one source, so this is agreement, not proof.`,
  );
  const placed = ev.filter((s) => s.place).length;
  if (placed === 0) reasons.push('None of these records names a place.');
  if (disputed) {
    score = Math.min(score, 0.45);
    reasons.push('A record in this event conflicts with another record. See "worth a look".');
  }
  const label: EventConfidence['label'] = disputed
    ? 'disputed'
    : types.length >= 3
      ? 'several kinds agree'
      : types.length === 2
        ? 'two kinds agree'
        : 'one kind of record';
  return { score: Math.round(score * 100) / 100, label, reasons, sourceTypes: types, disputed };
}

/**
 * Calendar-vs-location contradictions: a short calendar block with a place,
 * while a location fix inside the block is far from that place.
 */
export function detectPlaceMismatches(evidence: Signal[]): Contradiction[] {
  const out: Contradiction[] = [];
  const cal = evidence.filter(
    (s) =>
      s.type === 'calendar' &&
      s.lat != null &&
      s.lon != null &&
      s.endTime != null &&
      s.endTime - s.timestamp <= CAL_MAX_SPAN_MS,
  );
  const fixes = evidence.filter((s) => s.type === 'location' && s.lat != null && s.lon != null);
  for (const c of cal) {
    for (const f of fixes) {
      if (f.timestamp < c.timestamp || f.timestamp > c.endTime!) continue;
      const km = haversineKm(c, f);
      if (km > CAL_MISMATCH_KM) {
        out.push({
          id: `con-place-${c.id}-${f.id}`,
          signalIds: [c.id, f.id],
          kind: 'place-mismatch',
          reason: `"${c.title}" is planned at ${c.place ?? 'a fixed place'}, but "${f.title}" was recorded ${km.toFixed(0)} km away during it.`,
          suggestion: 'The plan may have changed, or the fix is wrong. LifeCache keeps both and picks neither.',
        });
        break;
      }
    }
  }
  return out;
}

let seq = 0;
const newId = () => `inf-corr-${Date.now().toString(36)}-${(seq++).toString(36)}`;

/**
 * Missing-event inference from plans: a past calendar block that no other
 * kind of record corroborates. Output is source 'inferred', never evidence.
 */
export function inferUnverifiedPlans(evidence: Signal[], now: number): Signal[] {
  const out: Signal[] = [];
  for (const c of evidence) {
    if (c.type !== 'calendar' || c.endTime == null || c.endTime > now) continue;
    if (c.endTime - c.timestamp > CAL_MAX_SPAN_MS) continue;
    const lo = c.timestamp - CORROBORATION_PAD_MS;
    const hi = c.endTime + CORROBORATION_PAD_MS;
    const other = evidence.some(
      (s) => s.id !== c.id && s.type !== 'calendar' && s.timestamp >= lo && s.timestamp <= hi,
    );
    if (other) continue;
    out.push({
      id: newId(),
      type: 'calendar',
      timestamp: c.timestamp,
      endTime: c.endTime,
      tz: zoneOf(c),
      title: `Planned, not confirmed: ${c.title}`,
      detail: 'Only the calendar entry exists. No photo, location, message or document backs it up. Inferred, not captured.',
      place: c.place,
      lat: c.lat,
      lon: c.lon,
      people: [],
      source: 'inferred',
      confidence: 0.4,
      createdAt: now,
      updatedAt: now,
    });
  }
  return out;
}
