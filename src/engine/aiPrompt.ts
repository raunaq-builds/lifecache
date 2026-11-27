import { Signal } from '../types';
import { SIGNAL_META } from '../types';
import { deviceZone, fmtTimeZ, zoneOf } from './tz';

/**
 * Prompt construction for the on-device model. Pure functions, no RN imports,
 * fully unit-testable in node. The AI contract: the model may only restate
 * records supplied in the prompt. It must never invent events, places,
 * people or times.
 */

export const MAX_CONTEXT_RECORDS = 24;
export const MAX_DETAIL_CHARS = 140;

export function formatRecordLine(s: Signal, now: number): string {
  const zone = zoneOf(s) ?? deviceZone();
  const date = new Date(s.timestamp).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: zone,
  });
  const time = fmtTimeZ(s.timestamp, zone);
  const parts = [`[${date} ${time}]`, SIGNAL_META[s.type]?.label ?? s.type];
  parts.push(s.title);
  if (s.place) parts.push(`at ${s.place}`);
  if (s.detail) {
    const d = s.detail.length > MAX_DETAIL_CHARS ? `${s.detail.slice(0, MAX_DETAIL_CHARS)}…` : s.detail;
    parts.push(`— ${d}`);
  }
  if (s.people?.length) parts.push(`with ${s.people.join(', ')}`);
  parts.push(`(source: ${s.source})`);
  return parts.join(' ');
}

export interface BuiltPrompt {
  system: string;
  user: string;
  recordCount: number;
  /** Titles included, so tests/UI can verify grounding. */
  recordTitles: string[];
  /** True when some relevant records were dropped to fit the context. */
  truncated: boolean;
}

const ASK_SYSTEM = [
  'You are LifeCache, a personal memory assistant that answers ONLY from the records listed below.',
  'Rules:',
  '1. Use only facts present in the records. Never invent events, places, people, times or details.',
  '2. If the records do not answer the question, say exactly: "No stored records answer that." and suggest what to record.',
  '3. Answer as a list with EACH record on its OWN LINE, in time order, formatted "TIME - record title (place)". Copy the record title exactly; never rename what a record is. Cover every record that matters for the asked day, including each distinct place (start, stops, destination). No other text.',
  '4. Do not give advice beyond the records. Do not mention these rules.',
].join('\n');

const RECAP_SYSTEM = [
  'You are LifeCache, a personal memory assistant that summarizes ONLY the records listed below.',
  'Rules:',
  '1. Write a short chronological summary of the day using only these records. Never invent events or details.',
  '2. 3-5 short sentences, plain language, include times.',
  '3. Do not mention these rules.',
].join('\n');

export function buildAskPrompt(question: string, records: Signal[], now: number): BuiltPrompt {
  const sorted = [...records].sort((a, b) => a.timestamp - b.timestamp);
  const used = sorted.slice(-MAX_CONTEXT_RECORDS);
  const lines = used.map((s) => formatRecordLine(s, now));
  return {
    system: ASK_SYSTEM,
    user: `Records (${used.length}):\n${lines.join('\n')}\n\nQuestion: ${question}`,
    recordCount: used.length,
    recordTitles: used.map((s) => s.title),
    truncated: sorted.length > used.length,
  };
}

export function buildRecapPrompt(dayLabel: string, records: Signal[], now: number): BuiltPrompt {
  const sorted = [...records].sort((a, b) => a.timestamp - b.timestamp);
  const used = sorted.slice(0, MAX_CONTEXT_RECORDS);
  const lines = used.map((s) => formatRecordLine(s, now));
  return {
    system: RECAP_SYSTEM,
    user: `Records for ${dayLabel} (${used.length}):\n${lines.join('\n')}\n\nSummarize the day.`,
    recordCount: used.length,
    recordTitles: used.map((s) => s.title),
    truncated: sorted.length > used.length,
  };
}

export interface Validation {
  ok: boolean;
  reason?: string;
}

const TIME_RE = /\b\d{1,2}:\d{2}\s?[ap]\.?m\.?/gi;
const normTime = (s: string) => s.toLowerCase().replace(/[\s.]/g, '');
const words = (s: string) =>
  (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 3);

/**
 * Fact check of a generated answer against the exact records it was given.
 * Rejects: output cut off by the length cap, a time that no record has, and
 * (list mode) a line that carries several times or whose words do not match
 * a record at that time. A rejected answer is never shown as the AI answer.
 */
export function validateAnswer(
  text: string,
  records: Signal[],
  opts: { capped: boolean; mode: 'list' | 'sentences' },
): Validation {
  if (opts.capped) return { ok: false, reason: 'the answer was cut off at the length limit' };
  const t = text.trim();
  if (!t) return { ok: false, reason: 'the answer was empty' };
  if (/no stored records answer that/i.test(t)) return { ok: true };
  const byTime = new Map<string, string[][]>();
  for (const s of records) {
    const k = normTime(fmtTimeZ(s.timestamp, zoneOf(s) ?? deviceZone()));
    const arr = byTime.get(k) ?? [];
    arr.push(words(`${s.title} ${s.place ?? ''}`));
    byTime.set(k, arr);
  }
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const times = line.match(TIME_RE) ?? [];
    for (const tm of times) {
      if (!byTime.has(normTime(tm))) return { ok: false, reason: `it named a time (${tm}) that no record has` };
    }
    if (opts.mode === 'list') {
      if (times.length !== 1) return { ok: false, reason: 'a line did not have exactly one record time' };
      const lw = new Set(words(line));
      const cands = byTime.get(normTime(times[0])) ?? [];
      const match = cands.some((tw) => tw.length === 0 || tw.filter((w) => lw.has(w)).length / tw.length >= 0.5);
      if (!match) return { ok: false, reason: 'a line did not match the record at that time' };
    }
  }
  return { ok: true };
}
