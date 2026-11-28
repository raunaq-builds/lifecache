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
  label: 'one kind of record' | 'two kinds agree' | 'several kinds agree' | 'plan only' | 'save time only' | 'disputed';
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
  // A calendar entry is a plan, not proof the event happened, so it never
  // counts toward agreement; it is only mentioned.
  // Records with no capture date carry the time they were SAVED to the phone.
  // Sharing a save minute is not agreement, so they never count as a kind.
  const savedOnly = ev.filter((s) => s.timeBasis === 'saved');
  const types = [...new Set(ev.filter((s) => s.type !== 'calendar' && s.timeBasis !== 'saved').map((s) => s.type))];
  const hasPlan = ev.some((s) => s.type === 'calendar');
  const ids = new Set(ev.map((s) => s.id));
  const disputed = contradictions.some((c) => c.signalIds.some((id) => ids.has(id)));
  const base = types.length === 0 ? (savedOnly.length ? 0.2 : 0.3) : types.length >= 4 ? 0.9 : types.length === 3 ? 0.82 : types.length === 2 ? 0.7 : 0.5;
  const meanConf = ev.length ? ev.reduce((a, s) => a + s.confidence, 0) / ev.length : 0;
  let score = Math.min(0.95, base * (0.6 + 0.4 * meanConf));
  const reasons: string[] = [];
  if (hasPlan) reasons.push('Includes a calendar entry. A plan is not proof it happened, so it is not counted as agreement.');
  if (savedOnly.length) reasons.push(`${savedOnly.length} record${savedOnly.length > 1 ? 's have' : ' has'} no capture date. Its time is when the file was saved to this phone, not when it was taken, so it is not counted as agreement.`);
  reasons.push(
    types.length === 0
      ? savedOnly.length && !hasPlan
        ? 'Only records with a save time: nothing confirms when this happened.'
        : 'Only a calendar entry: planned, nothing else confirms it.'
      : types.length === 1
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
    : types.length === 0
      ? savedOnly.length && !hasPlan
        ? 'save time only'
        : 'plan only'
      : types.length >= 3
      ? 'several kinds agree'
      : types.length === 2
        ? 'two kinds agree'
        : 'one kind of record';
  return { score: Math.round(score * 100) / 100, label, reasons, sourceTypes: types, disputed };
}

const norm = (t?: string) => (t ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
type Coords = { lat: number; lon: number };
/** A place name that other records put in clearly different spots is ambiguous: it is left unresolved, not guessed. */
function knownPlaces(evidence: Signal[]): Map<string, Coords> {
  const known = new Map<string, Coords>();
  const ambiguous = new Set<string>();
  for (const s of evidence) {
    if (s.type === 'calendar' || !s.place || s.lat == null || s.lon == null) continue;
    const k = norm(s.place);
    const prev = known.get(k);
    if (!prev) known.set(k, { lat: s.lat, lon: s.lon });
    else if (haversineKm(prev, s) > CAL_MISMATCH_KM) ambiguous.add(k);
  }
  for (const k of ambiguous) known.delete(k);
  return known;
}
function withCoords(s: Signal, known: Map<string, Coords>): Signal {
  if (s.lat != null && s.lon != null) return s;
  const k = s.place ? known.get(norm(s.place)) : undefined;
  return k ? { ...s, lat: k.lat, lon: k.lon } : s;
}

/**
 * Calendar-vs-location contradictions: a short calendar block with a place,
 * while a location fix inside the block is far from that place.
 */
export function detectPlaceMismatches(evidence: Signal[]): Contradiction[] {
  const out: Contradiction[] = [];
  // Phone calendar entries carry place TEXT only. Resolve it on the device,
  // from other records that name the same place and have coordinates. No
  // geocoding service is used; an unresolvable place is simply not judged.
  const known = knownPlaces(evidence);
  const cal = evidence
    .filter((s) => s.type === 'calendar' && s.endTime != null && s.endTime - s.timestamp <= CAL_MAX_SPAN_MS)
    .map((s) => withCoords(s, known))
    .filter((s) => s.lat != null && s.lon != null);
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

const idFor = (kind: string, from: number, id: string) => `inf-${kind}-${from}-${id}`;

/**
 * Missing-event inference from plans: a past calendar block that no other
 * kind of record corroborates. Output is source 'inferred', never evidence.
 */
/** Record kinds that can show a person was at/doing the planned thing. Screenshots and app records say little about where someone was. */
const CONFIRMING: SignalType[] = ['photo', 'location', 'voice', 'message', 'document'];

/**
 * A plan with a named place is only confirmed by a record that can be tied to that place:
 * close coordinates, or the same place name. A record that says nothing about where it
 * was does not confirm a plan that is about a place. A plan with no place is matched by time only.
 */
function tiedToPlace(plan: Signal, rec: Signal): boolean {
  if (!plan.place) return true;
  if (plan.lat != null && plan.lon != null && rec.lat != null && rec.lon != null) return haversineKm(plan, rec) <= CAL_MISMATCH_KM;
  if (rec.place) {
    const a = norm(plan.place);
    const b = norm(rec.place);
    return a === b || a.includes(b) || b.includes(a);
  }
  return false;
}

export function inferUnverifiedPlans(evidence: Signal[], now: number): Signal[] {
  const out: Signal[] = [];
  const known = knownPlaces(evidence);
  for (const c0 of evidence) {
    if (c0.type !== 'calendar' || c0.endTime == null || c0.endTime > now) continue;
    if (c0.endTime - c0.timestamp > CAL_MAX_SPAN_MS) continue;
    const c = withCoords(c0, known);
    const lo = c.timestamp - CORROBORATION_PAD_MS;
    const hi = c.endTime! + CORROBORATION_PAD_MS;
    const other = evidence.some(
      (s) =>
        s.id !== c.id &&
        s.timeBasis !== 'saved' &&
        CONFIRMING.includes(s.type) &&
        s.timestamp >= lo &&
        s.timestamp <= hi &&
        // When both know where they are, a record far from the plan does not confirm it.
        !(c.lat != null && c.lon != null && s.lat != null && s.lon != null && haversineKm(c, s) > CAL_MISMATCH_KM) &&
        tiedToPlace(c, s),
    );
    if (other) continue;
    out.push({
      id: idFor("plan", c.timestamp, c.id),
      type: 'calendar',
      timestamp: c.timestamp,
      endTime: c.endTime,
      tz: zoneOf(c),
      title: `Planned, not confirmed: ${c.title}`,
      detail: 'Only the calendar entry exists. No photo, location, message or document that can be tied to it backs it up. Inferred, not captured.',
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
