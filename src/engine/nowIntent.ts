import { Signal } from '../types';
import { fmtDateLabelZ, fmtTimeZ, zoneOf } from './tz';
import { isSampleSignal } from '../data/demoSeed';

/**
 * Default "where am I now" answer uses the newest RECORDED fix and its age.
 * A separate explicit foreground action may request a fresh fix; nothing is geocoded.
 */
const NOW_LOC_RE =
  /\b(where\s+am\s+i|where\s+i\s+am|(my|the)\s+(current|present|latest|last(\s+known)?)\s+(location|position|fix)|(current|present|latest|last(\s+known)?)\s+(location|position|fix)|location\s+(right\s+)?now|mera\s+(current\s+|abhi\s+ka\s+)?location|abhi\s+kahan|kahan\s+hu(n)?(\s+main)?(\s+abhi)?)\b/i;

export interface NowAnswer {
  kind: 'fix' | 'none';
  headline: string;
  lines: string[];
  signal?: Signal;
  ageMinutes?: number;
}

/** A foreground, on-demand fix is separate from the saved-fix answer. */
export function formatFreshLocation(fix: { latitude: number; longitude: number; accuracy: number | null; timestamp: number }, now: number): string | null {
  if (![fix.latitude, fix.longitude, fix.timestamp].every(Number.isFinite) || Math.abs(fix.latitude) > 90 || Math.abs(fix.longitude) > 180 || fix.timestamp > now + 5000 || now - fix.timestamp > 120000) return null;
  const age = Math.max(0, Math.round((now - fix.timestamp) / 1000));
  const accuracy = fix.accuracy != null && Number.isFinite(fix.accuracy) && fix.accuracy >= 0 ? ` Estimated accuracy: ±${Math.round(fix.accuracy)} m.` : ' Accuracy unavailable.';
  return `Fresh device fix: ${fix.latitude.toFixed(5)}, ${fix.longitude.toFixed(5)}. Measured ${age < 2 ? 'just now' : `${age} seconds ago`}.${accuracy} This is a measurement, not a named address.`;
}

export function asksCurrentLocation(q: string): boolean {
  return NOW_LOC_RE.test(q);
}

const hasFix = (s: Signal) => s.lat != null && s.lon != null && s.source !== 'inferred' && s.timeBasis !== 'saved' && !isSampleSignal(s);

function ageText(min: number): string {
  if (min < 1) return 'under a minute ago';
  if (min < 60) return `${Math.round(min)} min ago`;
  const h = min / 60;
  if (h < 48) return `${h.toFixed(h < 10 ? 1 : 0)} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export function latestFixAnswer(q: string, all: Signal[], now: number): NowAnswer | null {
  if (!asksCurrentLocation(q)) return null;
  const fixes = all.filter(hasFix).filter((s) => s.timestamp <= now + 5 * 60000).sort((a, b) => b.timestamp - a.timestamp);
  if (!fixes.length) {
    return {
      kind: 'none',
      headline: 'No recorded location yet',
      lines: ['There is no captured location fix in your records. Turn on Location capture in the Data tab and the app will start recording one.'],
    };
  }
  const f = fixes[0];
  const tz = zoneOf(f);
  const min = Math.max(0, (now - f.timestamp) / 60000);
  const where = f.place ? `${f.place} (${f.lat!.toFixed(4)}, ${f.lon!.toFixed(4)})` : `${f.lat!.toFixed(4)}, ${f.lon!.toFixed(4)}`;
  const lines = [
    `Last recorded location: ${where}.`,
    `Recorded ${fmtDateLabelZ(f.timestamp, now, tz)} at ${fmtTimeZ(f.timestamp, tz)} (${ageText(min)}).`,
    'This is the newest saved fix, not a live reading. Your phone may have moved since.',
  ];
  if (min > 60) lines.push('This fix is more than an hour old.');
  return { kind: 'fix', headline: 'Last recorded location (not live)', lines, signal: f, ageMinutes: min };
}
