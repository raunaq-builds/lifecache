import { EventCluster, Signal } from '../types';
import { dayKeyInZone, dayStartInZone, deviceZone, fmtTimeZ, zoneOf } from './tz';
import { clusterSignals, haversineKm } from './cluster';
import { inferGaps, detectContradictions } from './inference';
import { inferUnverifiedPlans } from './corroboration';

export function dayStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export const DAY_MS = 24 * 60 * 60 * 1000;

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  let h = d.getHours();
  const m = d.getMinutes().toString().padStart(2, '0');
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}

export function fmtDateLabel(ts: number, now = Date.now()): string {
  const d0 = dayStart(ts);
  const today = dayStart(now);
  const diffDays = Math.round((d0 - today) / DAY_MS);
  const base = new Date(ts).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  if (diffDays === 0) return `Today · ${base}`;
  if (diffDays === -1) return `Yesterday · ${base}`;
  return base;
}

export interface DayRecap {
  date: number;
  /** Zone this recap's wall times are rendered in. */
  tz: string;
  headline: string;
  lines: string[];
  stats: { label: string; value: string }[];
  signals: Signal[];
  clusters: EventCluster[];
  evidenceCount: number;
  inferredCount: number;
}

function distTravelledKm(signals: Signal[]): number {
  const locs = signals
    .filter((s) => s.lat != null && s.lon != null && s.timeBasis !== 'saved')
    .sort((a, b) => a.timestamp - b.timestamp);
  let km = 0;
  for (let i = 1; i < locs.length; i++) {
    const d = haversineKm(locs[i - 1], locs[i]);
    if (d < 500) km += d; // ignore contradiction-scale jumps
  }
  return km;
}

/**
 * Rule-based day recap. Deterministic: no model, no network.
 * Every line is built from actual stored records.
 */
export function buildDayRecap(dayTs: number, all: Signal[], now: number, tz?: string): DayRecap {
  const zone =
    tz ?? all.find((s) => s.source !== 'inferred')?.tz ?? deviceZone();
  const key = dayKeyInZone(dayTs, zone);
  const evidence = all.filter(
    (s) => s.source !== 'inferred' && dayKeyInZone(s.timestamp, zone) === key,
  );
  const allEvidence = all.filter((s) => s.source !== 'inferred');
  const inferred = [...inferGaps(allEvidence, now), ...inferUnverifiedPlans(allEvidence, now)].filter((s) => dayKeyInZone(s.timestamp, zone) === key);
  // Plans that start on an earlier day but are still running are shown on the days they cover,
  // labelled as a plan: a calendar entry is not proof anyone was there.
  const carried = allEvidence.filter(
    (s) =>
      s.type === 'calendar' &&
      s.endTime != null &&
      dayKeyInZone(s.timestamp, zone) < key &&
      dayKeyInZone(s.endTime, zone) >= key,
  );
  const clusters = clusterSignals(evidence);
  const places = [...new Set(evidence.map((s) => s.place).filter(Boolean))] as string[];
  // A fix another record contradicts must not feed a distance figure presented as fact.
  const disputedIds = new Set(detectContradictions(allEvidence).flatMap((c) => c.signalIds));
  const kmSignals = evidence.filter((s) => !disputedIds.has(s.id));
  const droppedFixes = evidence.length - kmSignals.length;
  const km = distTravelledKm(kmSignals);
  const typeCounts = new Map<string, number>();
  for (const s of evidence) typeCounts.set(s.type, (typeCounts.get(s.type) ?? 0) + 1);

  // Sort by real time, evidence before its inferred window on ties.
  // (A string sort would put "10:00 AM" before "9:00 AM".)
  const timed: { ts: number; rank: number; text: string }[] = clusters.map((c) => {
    const span =
      c.end - c.start > 60000
        ? `${fmtTimeZ(c.start, zone)} – ${fmtTimeZ(c.end, zone)}`
        : fmtTimeZ(c.start, zone);
    // Content read from files on this phone, quoted literally. What a quoted figure means stays unclaimed.
    const readSigs = c.signals.filter((m) => m.contentRead?.status === 'read');
    const quotes = readSigs.flatMap((m) => (m.contentRead as NonNullable<typeof m.contentRead>).items.map((i) => i.quote)).slice(0, 3);
    const fromPicture = readSigs.some((m) => m.contentRead?.method === 'ocr');
    const unreadN = c.signals.filter((m) => m.contentRead?.method === 'ocr' && m.contentRead.status === 'failed').length;
    const savedN = c.signals.filter((m) => m.timeBasis === 'saved').length;
    const extra =
      (quotes.length ? ` · ${fromPicture ? 'text read from a picture' : 'text in file'}: ${quotes.join(', ')} (quoted${fromPicture ? ', may be misread' : ''}, meaning not checked)` : '') +
      (unreadN ? ` · text in ${unreadN} picture${unreadN > 1 ? 's' : ''} could NOT be read (retryable)` : '') +
      (savedN ? ` · ${savedN} saved-time record${savedN > 1 ? 's' : ''} (real time unknown)` : '');
    return {
      ts: c.start,
      rank: 0,
      text: `${span} · ${c.title}${c.signals.length > 1 ? ` (${c.signals.length} signals)` : ''}${extra}`,
    };
  });
  for (const c of carried) {
    timed.push({ ts: dayTs - 1, rank: -1, text: `Continuing plan: ${c.title}${c.place ? ` at ${c.place}` : ''} (calendar plan, not proof of presence)` });
  }
  for (const inf of inferred) {
    const span = inf.endTime
      ? `${fmtTimeZ(inf.timestamp, zone)} – ${fmtTimeZ(inf.endTime, zone)}`
      : fmtTimeZ(inf.timestamp, zone);
    timed.push({ ts: inf.timestamp, rank: 1, text: `${span} · ${inf.title} (inferred)` });
  }
  const lines = timed
    .sort((a, b) => a.ts - b.ts || a.rank - b.rank)
    .map((x) => x.text);

  const headline =
    evidence.length === 0
      ? 'Nothing recorded on this day yet'
      : `${clusters.length} event${clusters.length === 1 ? '' : 's'} · ${evidence.length} signal${evidence.length === 1 ? '' : 's'}${
          places.length ? ` · ${places.length} place${places.length === 1 ? '' : 's'}` : ''
        }`;

  const stats: { label: string; value: string }[] = [
    { label: 'Signals', value: String(evidence.length) },
    { label: 'Events', value: String(clusters.length) },
    { label: 'Inferences', value: String(inferred.length) },
  ];
  if (km > 0.5)
    stats.push({
      label: droppedFixes > 0 ? 'Between fixes (straight-line, disputed excluded)' : 'Between recorded fixes (straight-line)',
      value: `${km.toFixed(0)} km`,
    });
  if (places.length) stats.push({ label: 'Places', value: places.slice(0, 3).join(', ') + (places.length > 3 ? ` +${places.length - 3}` : '') });

  return {
    date: dayStartInZone(dayTs, zone),
    tz: zone,
    headline,
    lines,
    stats,
    signals: [...evidence, ...inferred].sort((a, b) => a.timestamp - b.timestamp),
    clusters,
    evidenceCount: evidence.length,
    inferredCount: inferred.length,
  };
}

/** All distinct days that hold at least one signal, newest first. */
export interface DayRef {
  /** Epoch ms of local midnight for this day in its zone. */
  anchor: number;
  tz: string;
}

/** Days that hold records, grouped in each record's own zone. */
export function daysWithSignals(all: Signal[]): DayRef[] {
  const set = new Map<string, DayRef>();
  for (const s of all) {
    const tz = zoneOf(s);
    const key = `${tz}|${dayKeyInZone(s.timestamp, tz)}`;
    if (!set.has(key)) set.set(key, { anchor: dayStartInZone(s.timestamp, tz), tz });
  }
  return [...set.values()].sort((a, b) => b.anchor - a.anchor);
}
