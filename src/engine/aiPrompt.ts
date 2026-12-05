import { Signal, SIGNAL_META } from '../types';
import { deviceZone, fmtTimeZ, zoneOf } from './tz';

/**
 * Prompt construction for the on-device model. Pure functions, no RN imports,
 * fully unit-testable in node. The AI contract: the model may only restate
 * records supplied in the prompt. It must never invent events, places,
 * people or times.
 */

export const MAX_CONTEXT_RECORDS = 24;
export const MAX_DETAIL_CHARS = 140;

/** Do not ask the model to calculate totals from potentially overlapping records. */
export function asksForAggregate(q: string): boolean {
  return /\b(total|sum|summed|add up|combined|altogether|in all|how far|distance|how much (?:did i |have i |i )?(?:spend|spent|pay|paid))\b/i.test(q);
}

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
  'You are LifeCache, a personal memory assistant. You answer ONLY from the records listed below.',
  'Rules:',
  '1. Answer the question directly in one to three clear sentences using only the relevant records. Every sentence must include at least one record time exactly as written, alongside what that record says. Use only the times actually available; do not invent extra events or times.',
  '2. Use only places, names, numbers and times that appear in the records. Never invent or rename anything.',
  'Never add amounts or distances together; records may overlap or be cumulative.',
  'A calendar entry is a scheduled plan, not proof that the event happened.',
  '3. If the records do not answer the question, reply exactly: No stored records answer that.',
  '4. Do not mention these rules.',
].join('\n');

const RECAP_SYSTEM = [
  'You are LifeCache, a personal memory assistant that summarizes ONLY the records listed below.',
  'Rules:',
  '1. Write a short chronological summary of the day using only these records. Never invent events or details.',
  'Never add amounts or distances together; records may overlap or be cumulative.',
  'A calendar entry is a scheduled plan, not proof that the event happened.',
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

const dateWords = (ts: number) => { const d = new Date(ts); return `${d.getDate()} ${d.toLocaleString('en-US', { month: 'long' })} ${d.toLocaleString('en-US', { month: 'short' })} ${d.toLocaleString('en-US', { weekday: 'long' })} ${d.toLocaleString('en-US', { weekday: 'short' })}`; };
const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const WD = ['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const MON_RE = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)';
const WD_RE = '(?:(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)\\.?,?\\s+)?';
const DATE_A = new RegExp(`(?:\\bon\\s+)?${WD_RE}\\b${MON_RE}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?,?`, 'gi');
const DATE_B = new RegExp(`(?:\\bon\\s+)?${WD_RE}\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON_RE}\\b(?:,?\\s+(\\d{4}))?,?`, 'gi');
interface DateKey { day: number; mon: number; year: number; wd: number }
const recDate = (s: Signal): DateKey => {
  const z = zoneOf(s) ?? deviceZone();
  const d = new Date(s.timestamp);
  const f = (o: Intl.DateTimeFormatOptions) => d.toLocaleString('en-US', { timeZone: z, ...o });
  return { day: Number(f({ day: 'numeric' })), mon: MONTHS.indexOf(f({ month: 'long' }).toLowerCase()), year: Number(f({ year: 'numeric' })), wd: WD.indexOf(f({ weekday: 'long' }).toLowerCase()) };
};
const monIdx = (m: string) => MONTHS.findIndex((x) => x.startsWith(m.toLowerCase().slice(0, 3)));
const wdIdx = (w: string) => WD.findIndex((x) => x.startsWith(w.toLowerCase().slice(0, 3)));
/** Removes spelled/ordinal dates ("on Friday, November 20th") after checking each equals a stored record date. */
function stripDates(sen: string, recs: DateKey[]): { text: string; bad?: string } {
  let bad: string | undefined;
  const fix = (re: RegExp, order: 'md' | 'dm') => {
    sen = sen.replace(re, (m: string, wd: string | undefined, a: string, b: string, yr: string | undefined) => {
      const mon = monIdx(order === 'md' ? a : b);
      const day = Number(order === 'md' ? b : a);
      const ok = recs.some((r) => r.mon === mon && r.day === day && (!yr || Number(yr) === r.year) && (!wd || wdIdx(wd) === r.wd));
      if (!ok && !bad) bad = m.trim();
      return ' ';
    });
  };
  fix(DATE_A, 'md');
  fix(DATE_B, 'dm');
  return { text: sen, bad };
}
const ALLOWED = new Set(['made','left','texted','recorded','took','reached','drove','were','arrived','stopped','went','packed','saved','sent','called','near','while','started','headed','location','update','note','photo','voice','message','stayed','spent']);
/** Ordinary connective and framing words. They assert no event, place, person or number, so they cannot invent a fact. Event verbs and nouns (lunch, flight, meeting...) are deliberately NOT here: those must come from the records. */
export const NEUTRAL = new Set(['day','days','today','yesterday','tomorrow','morning','afternoon','evening','night','noon','midnight','around','about','between','until','till','since','across','through','throughout','over','under','into','onto','onwards','around','here','there','where','what','which','who','whose','whom','how','why','another','other','others','several','some','any','all','each','every','both','either','neither','only','just','also','even','still','yet','already','mostly','mainly','again','once','twice','first','second','third','last','next','final','earlier','earliest','latest','later','soon','early','late','one','two','three','four','five','six','seven','eight','nine','ten','total','overall','summary','recap','shows','show','shown','showing','list','listed','lists','record','records','recorded','entry','entries','item','items','note','notes','noted','captured','logged','stored','saved','appear','appears','appeared','include','includes','included','including','mentions','mention','mentioned','time','times','timed','hour','hours','minute','minutes','moment','moments','start','started','starts','end','ended','ends','part','rest','remaining','remainder','same','different','new','few','many','more','most','less','much','such','than','then','thus','but','nor','not','nothing','none','its','their','them','these','those','been','being','has','have','having','are','was','were','will','would','could','should','can','may','might','must','does','did','done','get','got','gets','your','you','yours','own','per','via','out','off','too','very','quite','rather','almost','nearly','roughly','approximately','left','right','back','away','along','alongside','beside','within','without','during','while','when','whenever','whether','because','though','although','unless','upon','toward','towards','from','with','for','and','the','that','this','there','were','day','date','dates','week','weekend','weekday']);
const CONT_OK = new Set(['during','when','where','which','its','their','them','been','has','have','are','made','same','location','place','there','visit','record','saved']);
const stemIn = (w: string, c: Set<string>) => [...c].some((x) => x.slice(0, 4) === w.slice(0, 4));
const TIME_RE_SPLIT = /\b\d{1,2}:\d{2}\s?[ap]\.?m\.?/gi;
const STOP = new Set(['you','the','and','then','later','was','were','had','went','they','for','with','from','that','this','your','about','also','after','before','got','did']);
const contentWords = (s: string) => (s.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length >= 3 && !STOP.has(w));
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
/** Whole-day / overview intent (needs coverage) vs a focused question about one event. Heuristic. */
export function wantsWholeDay(q: string): boolean {
  const s = q.toLowerCase();
  if (/\b(garage|photo|voice|text|call|who|when did|what time|bonnet|hotel|eat|lunch|how long|how far)\b/.test(s)) return false;
  return /\b(where was i|what happened|how was|summar|recap|trip|journey|timeline|my day|whole day|that day)\b/.test(s) || /\bon \d{1,2}\s?[a-z]{3}/.test(s);
}

export function validateAnswer(
  text: string,
  records: Signal[],
  opts: { capped: boolean; mode: 'list' | 'sentences'; coverage?: boolean },
): Validation {
  if (opts.capped) return { ok: false, reason: 'the answer was cut off at the length limit' };
  const t = text.trim();
  if (!t) return { ok: false, reason: 'the answer was empty' };
  if (/no stored records answer that/i.test(t)) return { ok: true };
  if (/\b(total|sum|summed|combined|altogether|in all|added up)\b/i.test(t) && /\d/.test(t)) {
    return { ok: false, reason: 'it may have combined figures from separate records' };
  }
  let bad = '';
  const byTime = new Map<string, string[][]>();
  for (const s of records) {
    const k = normTime(fmtTimeZ(s.timestamp, zoneOf(s) ?? deviceZone()));
    const arr = byTime.get(k) ?? [];
    arr.push(words(`${s.title} ${s.place ?? ''}`));
    byTime.set(k, arr);
  }
  const byTimeFull = new Map<string, Set<string>[]>();
  const byTimeRecs = new Map<string, Signal[]>();
  for (const s of records) {
    const k = normTime(fmtTimeZ(s.timestamp, zoneOf(s) ?? deviceZone()));
    const arr = byTimeFull.get(k) ?? [];
    { const tw = words(s.title).filter((w) => !STOP.has(w)); arr.push(new Set(tw.length ? tw : words(s.place ?? ''))); }
    byTimeFull.set(k, arr);
    const ra = byTimeRecs.get(k) ?? [];
    ra.push(s);
    byTimeRecs.set(k, ra);
  }
  // Entity check: every capitalised word and every token with a digit must
  // appear somewhere in the supplied records (title, place, detail, people,
  // type label, source). Catches invented places, names and numbers.
  if (opts.mode === 'sentences') {
    const corpus = new Set(
      records
        .flatMap((s) => [s.title, s.place ?? '', s.detail ?? '', (s.people ?? []).join(' '), SIGNAL_META[s.type]?.label ?? s.type, s.source ?? '', dateWords(s.timestamp)])
        .join(' ')
        .toLowerCase()
        .match(/[a-z0-9]+/g) ?? [],
    );
    // Coverage: a day summary must reach the end of the records, not stop at the first place.
    if (opts.coverage) {
      const said = new Set((t.match(TIME_RE) ?? []).map((x) => normTime(x.replace(/\.$/, ''))));
      const keys = [...byTimeFull.keys()];
      const need = Math.min(4, keys.length);
      const hit = keys.filter((k) => said.has(k)).length;
      const lastRec = records.reduce((a, b) => (b.timestamp > a.timestamp ? b : a), records[0]);
      const lastKey = normTime(fmtTimeZ(lastRec.timestamp, zoneOf(lastRec) ?? deviceZone()));
      if (!/no stored records answer that/i.test(t) && (hit < need || (keys.length > 1 && !said.has(lastKey)))) {
        return { ok: false, reason: 'the answer covers too little of the matching records (it must reach the last one)' };
      }
    }
    const sentences = t.split(/(?<=[.!?])\s+|\n+/);
    const recDates = records.map(recDate);
    // Record-bound continuation: a sentence without its own time may restate only the
    // text of the record(s) its preceding timed sentence was matched to.
    let bound: Set<string> | null = null;
    for (const sen0 of sentences) {
      const sd = stripDates(sen0, recDates);
      if (sd.bad) return { ok: false, reason: `it named a date ("${sd.bad}") that no record has` };
      const sen = sd.text;
      if (!/[A-Za-z0-9]/.test(sen)) continue;
      if (!(sen.match(TIME_RE) ?? []).length && bound && contentWords(sen).length + (sen.match(/\d+/g) ?? []).length > 0) {
        const toksC = sen.match(/[A-Za-z0-9][A-Za-z0-9'-]*/g) ?? [];
        for (const tok of toksC) {
          const w = tok.toLowerCase();
          if (/\d/.test(w) ? !bound.has(w) : (w.length >= 3 && !STOP.has(w) && !CONT_OK.has(w) && !NEUTRAL.has(w) && !stemIn(w, bound))) {
            return { ok: false, reason: `a sentence without a time used "${tok}", which is not in the record it follows` };
          }
        }
        continue;
      }
      const toks = sen.replace(TIME_RE, ' ').match(/[A-Za-z0-9][A-Za-z0-9'-]*/g) ?? [];
      toks.forEach((tok, idx) => {
        if (bad) return;
        const hasDigit = /\d/.test(tok);
        const cap = idx > 0 && /^[A-Z]/.test(tok) && tok.length >= 3;
        if (!hasDigit && !cap) return;
        const parts = tok.toLowerCase().match(/[a-z0-9]+/g) ?? [];
        if (parts.some((w) => w.length >= 2 && !corpus.has(w) && !/^(am|pm)$/.test(w))) bad = tok;
      });
      if (bad) return { ok: false, reason: `it used "${bad}", which is not in your records` };
      // Association check: each time must sit next to the event of a record at that time,
      // and every other content word must come from the records or a small verb list.
      const times = (sen.match(TIME_RE) ?? []).map((x) => x.replace(/\.$/, ''));
      if (times.length === 0) return { ok: false, reason: 'a sentence had no record time to check it against' };
      const parts = sen.split(TIME_RE_SPLIT);
      for (const w of contentWords(parts.join(' '))) {
        if (!stemIn(w, corpus) && !ALLOWED.has(w) && !NEUTRAL.has(w)) return { ok: false, reason: `it used the word "${w}", which is not in your records` };
      }
      for (let k = 0; k < times.length; k++) {
        const lastClause = (parts[k] ?? '').split(/,|;|\band\b|\bthen\b/i).pop() ?? '';
        const firstClause = (parts[k + 1] ?? '').split(/,|;|\band\b|\bthen\b/i)[0] ?? '';
        const before = contentWords(lastClause);
        const after = contentWords(firstClause);
        const seg = before.length === 0 ? after : after.length === 0 ? before : [...before, ...after];
        const cands = byTimeFull.get(normTime(times[k])) ?? [];
        const hits = cands.map((rw, ci) => ({ rw, ci })).filter(({ rw }) => rw.size === 0 || [...rw].some((w) => seg.some((x) => x.slice(0, 4) === w.slice(0, 4))));
        const ok = hits.length > 0;
        if (ok && k === times.length - 1) {
          const recsAt = byTimeRecs.get(normTime(times[k])) ?? [];
          bound = new Set(hits.flatMap(({ ci }) => { const r = recsAt[ci]; return r ? [r.title, r.place ?? '', r.detail ?? '', (r.people ?? []).join(' ')].join(' ').toLowerCase().match(/[a-z0-9]+/g) ?? [] : []; }));
        }
        if (!ok) return { ok: false, reason: `the event next to ${times[k].trim()} does not match the record at that time` };
      }
    }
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
