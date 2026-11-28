import { Signal } from '../types';
import { fmtDateLabelZ, fmtTimeZ, zoneOf } from './tz';

/**
 * "Where am I now" style questions. The app does not read live GPS at question time:
 * it answers from the newest RECORDED fix and says how old that fix is. Nothing is geocoded.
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

export function asksCurrentLocation(q: string): boolean {
  return NOW_LOC_RE.test(q);
}

const hasFix = (s: Signal) => s.lat != null && s.lon != null && s.source !== 'inferred' && s.timeBasis !== 'saved';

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
  return { kind: 'fix', headline: min <= 15 ? 'Most recent recorded location' : 'Last recorded location (not live)', lines, signal: f, ageMinutes: min };
}
