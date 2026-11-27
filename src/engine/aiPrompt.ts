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
  '3. Answer as a short list, one line per place or event in time order, like "7:00 AM - Pack the car at home, Pitampura". Keep each line under 12 words: time, what, where. Each line starts with the time only (never the date). Use the own wording of the records and keep its type: a text message is not a photo, a note is not a payment. Do not mention record type or source. Include every distinct place for the asked day (start, stops, destination). No other text.',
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
