import { Signal } from '../types';
import { parseQuery } from './query';

/** Text embedded for a record. Must stay identical to what the eval used. */
export function recordText(s: Signal): string {
  return `${s.type}: ${s.title}. ${s.detail ?? ''} ${s.place ?? ''}`;
}

export const SEM_THRESHOLD = 0.3; // chosen on development data only
export const SEM_MARGIN = 0.06;
export const SEM_MAX = 3;

export interface SemanticResult {
  mode: 'day' | 'ranked' | 'abstain';
  shown: Signal[];
  scores: number[];
  /** Why nothing was suggested (abstain only). */
  reason?: string;
  dateLabelFrom?: number;
  dateLabelTo?: number;
}

const MONTH_RE = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i;
const DAY_RE = /^(mon|tues|wednes|thurs|fri|satur|sun)day$/i;

/** Capitalised words (not the first word) that no record contains. */
export function unsupportedNames(question: string, records: Signal[]): string[] {
  const corpus = new Set(records.map(recordText).join(' ').toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const words = question.replace(/[?.!,]/g, '').split(/\s+/).slice(1);
  const out: string[] = [];
  for (const w of words) {
    if (!/^[A-Z][a-z]+$/.test(w) || MONTH_RE.test(w) || DAY_RE.test(w)) continue;
    const lw = w.toLowerCase();
    let found = false;
    for (const c of corpus) if (c === lw || (c.length > 3 && lw.startsWith(c))) { found = true; break; }
    if (!found) out.push(w);
  }
  return out;
}

const dot = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
export function normalize(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

/**
 * Date window from the deterministic parser, then semantic ranking inside it.
 * `vecs` maps record id -> normalised embedding. The result is a SUGGESTION:
 * callers must label it as an AI guess, never as a confirmed answer.
 */
export function semanticAnswer(
  question: string,
  all: Signal[],
  now: number,
  qVec: number[],
  vecs: Map<string, number[]>,
): SemanticResult {
  const q = parseQuery(question, now);
  const pool = q.dayFrom != null && q.dayTo != null
    ? all.filter((s) => s.timestamp >= q.dayFrom! && s.timestamp < q.dayTo!)
    : all;
  if (q.dayFrom != null && q.keywords.length === 0) {
    const shown = [...pool].sort((a, b) => a.timestamp - b.timestamp);
    return { mode: 'day', shown, scores: [], dateLabelFrom: q.dayFrom, dateLabelTo: q.dayTo };
  }
  const names = unsupportedNames(question, all);
  if (names.length) return { mode: 'abstain', shown: [], scores: [], reason: `No record mentions ${names.join(', ')}.` };
  const sc = pool
    .map((s) => ({ s, v: vecs.get(s.id) }))
    .filter((x): x is { s: Signal; v: number[] } => !!x.v)
    .map((x) => ({ s: x.s, sim: dot(qVec, x.v) }))
    .sort((a, b) => b.sim - a.sim);
  if (!sc.length || sc[0].sim < SEM_THRESHOLD) {
    return { mode: 'abstain', shown: [], scores: [], reason: 'No record is similar enough to the question.' };
  }
  const top = sc[0].sim;
  const keep = sc.filter((x) => x.sim >= top - SEM_MARGIN).slice(0, SEM_MAX);
  return { mode: 'ranked', shown: keep.map((x) => x.s), scores: keep.map((x) => x.sim) };
}
