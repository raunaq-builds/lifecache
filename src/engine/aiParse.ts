import { Signal } from '../types';
import { recordHitsKeyword } from './query';

/**
 * EXPERIMENT (exp-parse): the on-device model only UNDERSTANDS the question: it
 * turns it into {from,to,kw}. Code then retrieves records and quotes them.
 * Nothing the model writes is shown to the user. Pure functions, no RN imports.
 */

const IST = 'Asia/Kolkata';
const DAY = 86400000;

export function istDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: IST });
}
export function istWeekday(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', { weekday: 'long', timeZone: IST });
}

/** Code-generated calendar so the model looks dates up instead of doing date arithmetic. */
export function calendarTable(now: number, days = 14): string {
  const lines: string[] = [];
  for (let i = 0; i <= days; i++) {
    const t = now - i * DAY;
    const lab = i === 0 ? 'today' : i === 1 ? 'yesterday' : `${i} days ago`;
    lines.push(`${istDate(t)} ${istWeekday(t)} (${lab})`);
  }
  return lines.join('\n');
}

export function buildParseSystem(now: number): string {
  return [
    `Today is ${istWeekday(now)} ${istDate(now)}.`,
    'You turn a question about a person\'s own life timeline into a search query. Output JSON only:',
    '{"from": first date YYYY-MM-DD or null, "to": last date YYYY-MM-DD or null, "kw": up to 6 lowercase single words likely to appear in a matching record, including synonyms and related words}',
    'Use null for from and to when the question names no time. Look dates up in this calendar:',
    calendarTable(now),
    'Examples:',
    'Q: Did I meet the dentist yesterday?',
    `A: {"from":"${istDate(now - DAY)}","to":"${istDate(now - DAY)}","kw":["dentist","doctor","clinic","appointment"]}`,
    'Q: What did I eat 10 days ago?',
    `A: {"from":"${istDate(now - 10 * DAY)}","to":"${istDate(now - 10 * DAY)}","kw":["eat","food","lunch","dinner","restaurant"]}`,
    'Q: Where are my notes about the budget?',
    'A: {"from":null,"to":null,"kw":["notes","budget","money"]}',
  ].join('\n');
}

export const PARSE_GRAMMAR = [
  'root ::= "{\\"from\\":" date ",\\"to\\":" date ",\\"kw\\":[" kws "]}"',
  'date ::= "null" | "\\"" dig dig dig dig "-" dig dig "-" dig dig "\\""',
  'dig ::= [0-9]',
  'let ::= [a-z]',
  'word ::= "\\"" let let let let? let? let? let? let? let? let? "\\""',
  'kws ::= (word ("," word ("," word ("," word ("," word ("," word)?)?)?)?)?)?',
].join('\n');

export interface ParsedQ {
  from: string | null;
  to: string | null;
  kw: string[];
}

/** Strict validation; null = unusable (grammar-valid is not enough). */
export function parseModelQuery(text: string): ParsedQ | null {
  let o: unknown;
  try {
    o = JSON.parse(text.trim());
  } catch {
    return null;
  }
  const r = o as { from?: unknown; to?: unknown; kw?: unknown };
  const okDate = (x: unknown) => x === null || (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x + 'T00:00:00+05:30')));
  if (!okDate(r.from) || !okDate(r.to) || !Array.isArray(r.kw)) return null;
  if ((r.from === null) !== (r.to === null)) return null;
  if (r.from && r.to && (r.from as string) > (r.to as string)) return null;
  const kw = (r.kw as unknown[]).filter((k): k is string => typeof k === 'string' && /^[a-z]{3,10}$/.test(k));
  return { from: r.from as string | null, to: r.to as string | null, kw: [...new Set(kw)] };
}

export interface Retrieval {
  records: Signal[];
  note: string;
}

/** Date window (IST days, inclusive) then keyword score; keep the records with the best score. */
export function retrieveParsed(p: ParsedQ, all: Signal[]): Retrieval {
  let pool = all;
  if (p.from && p.to) {
    const a = Date.parse(p.from + 'T00:00:00+05:30');
    const b = Date.parse(p.to + 'T00:00:00+05:30') + DAY;
    pool = pool.filter((s) => s.timestamp >= a && s.timestamp < b);
  }
  if (!p.kw.length) return { records: [...pool].sort((x, y) => x.timestamp - y.timestamp), note: 'date window only' };
  const scored = pool
    .map((s) => ({ s, n: p.kw.filter((k) => recordHitsKeyword(s, k)).length }))
    .filter((x) => x.n > 0);
  if (!scored.length) return { records: [], note: 'no record matches the date window and words' };
  const best = Math.max(...scored.map((x) => x.n));
  return { records: scored.filter((x) => x.n === best).map((x) => x.s).sort((x, y) => x.timestamp - y.timestamp), note: `best keyword score ${best}` };
}
