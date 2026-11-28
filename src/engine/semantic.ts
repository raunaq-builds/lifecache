import { Signal } from '../types';
import { parseQuery } from './query';

/** Text embedded for a record. Must stay identical to what the eval used. */
export function recordText(s: Signal): string {
  return `${s.type}: ${s.title}. ${s.detail ?? ''} ${s.place ?? ''}`;
}

export const SEM_THRESHOLD = 0.3; // legacy cosine floor, kept for reference; accept rule is now evidence-based
export const SEM_MARGIN = 0.06;
export const SEM_MAX = 3;

export interface SemanticResult {
  mode: 'day' | 'ranked' | 'abstain';
  shown: Signal[];
  scores: number[];
  /** Why nothing was suggested (abstain only). */
  reason?: string;
  /** Deterministic explanation shown with the cards, e.g. a sum and its source records. */
  note?: string;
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

// ---- lexical evidence layer. Constants are starting values, not tuned on any question set. ----
const IRREG: Record<string, string> = {
  slept: 'sleep', sona: 'sleep', soya: 'sleep', drove: 'drive', paid: 'pay', spent: 'spend',
  texted: 'text', msg: 'text', message: 'text', messages: 'text',
};
export const stem = (w: string): string =>
  (IRREG[w] ?? w).replace(/^(.{3,}?)(ing|ed|es|s)$/, '$1').replace(/^(.{3,})e$/, '$1');
const RAW_GROUPS: string[][] = [
  ['call', 'phone', 'dial', 'rang'],
  ['text', 'whatsapp', 'sms'],
  ['sleep', 'hotel', 'stay', 'room'],
  ['cost', 'price', 'bill', 'rs', 'pay', 'spend', 'kharcha', 'kitna'],
  ['repair', 'fix', 'mechanic', 'garage', 'workshop', 'replace', 'hose', 'radiator', 'breakdown', 'puncture'],
  ['food', 'meal', 'breakfast', 'lunch', 'dinner', 'dhaba', 'chai', 'snack', 'restaurant', 'khana', 'nashta'],
  ['reach', 'arrive', 'pahunch', 'pahunche'],
];
const GROUPS: string[][] = RAW_GROUPS.map((g) => g.map(stem));
/** Very common verbs and generic nouns that carry no topic. Everything else in a question must appear in some record. */
const GENERIC = new Set('take took make made get got go went come came give gave put set see saw look find found use used need want know think say said tell told ask asked hear heard send sent help leave left stop stopped start started end ended keep kept let try tried work worked call called show showed plan planned buy bought order ordered eat ate time hour hours minute minutes day days night week long far near problem issue thing things charge charged charges recommend recommended suggest suggested save saved record recordings recording note notes total contact anyone anything everything someone something any all some more most other another also over after before between since while kya aaya hua kiya'.split(' ').map((x) => stem(x)));
const DATE_WORDS = new Set('yesterday today tomorrow ago morning evening afternoon tonight weekend month year current currently now latest recent recently present'.split(' '));
const SOFT = new Set('first last trip day night time during made along around near way week weekend today yesterday tomorrow kal aaj parso current currently now latest recent recently present abhi'.split(' '));
/** Mutually exclusive choices: an explicit one in the question must not be matched to a record that names a different one. */
const MEALS = ['breakfast', 'lunch', 'dinner', 'supper'].map(stem);
const PEOPLE = ['family', 'friend', 'group', 'mom', 'papa', 'ghar', ...GROUPS[1]];
const groupOf = (s: string) => GROUPS.find((g) => g.includes(s)) ?? [s];
const STOP = new Set('a an the i me my we did do does is was were are of to in on at for and or what which who when where how much many any there it that this with from by be have had has show tell about'.split(' '));
const words = (t: string) => t.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const contentStems = (q: string) => words(q).filter((w) => !STOP.has(w)).map(stem);

export const STRONG_COS = 0.5;
export const LEX_COV = 0.4;
export const LEX_MIN_COS = 0.18;
export const TIE = 0.05;

const hasAmount = (s: Signal) => {
  const t = recordText(s).replace(/\d[\d,]*\s*km\b/gi, '');
  return /(?:Rs\.?|₹|INR)\s?\d|\d\s?(?:rs|rupees?|₹)\b|\b\d{1,3}(?:,\d{3})+\b|\b\d{3,}\b/i.test(t);
};
/** Exact stem hit counts fully, a synonym-group-only hit counts 0.7. */
const hitW = (w: string, st: Set<string>) => (st.has(w) ? 1 : groupOf(w).some((g) => st.has(g)) ? 0.7 : 0);
const kmOf = (s: Signal): number | undefined => {
  const m = recordText(s).match(/(\d[\d,]*)\s*km\b/i);
  return m ? Number(m[1].replace(/,/g, '')) : undefined;
};
/** Explicit sums only: a distance question and records that state "N km". */
const asksDistance = (q: string) => /\b(how far|distance|odometer|kilomet\w*|km)\b/i.test(q);
const asksAmount = (q: string) => /\b(how much|cost|price|paid|pay|kitna|kharcha)\b/i.test(q);

/**
 * Date window from the deterministic parser, then evidence-based ranking inside it.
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

  const qs = contentStems(question);
  const rstems = pool.map((s) => new Set(words(recordText(s)).map(stem)));
  const rIdx = new Map(pool.map((s, i) => [s.id, i] as const));
  // Unsupported-content guard: a topical word (concept group or any non-generic word of 4+ letters)
  // that no record contains means the question asks about something the records do not hold.
  {
    const raw = words(question).filter((w) => !STOP.has(w));
    for (const w of raw) {
      if (/\d/.test(w) || MONTH_RE.test(w) || DAY_RE.test(w) || DATE_WORDS.has(w)) continue;
      const st = stem(w);
      const g = groupOf(st);
      const grouped = g.length > 1;
      if (!grouped && (GENERIC.has(st) || w.length < 4)) continue;
      if (!rstems.some((set) => g.some((x) => set.has(x)))) {
        return { mode: 'abstain', shown: [], scores: [], reason: `No record mentions "${w}" or anything like it.` };
      }
    }
  }
  // Distance: never add distances. Report a stated figure only when exactly one record states one, and name it as reported.
  if (asksDistance(question) && /\b(total|how far|in all|odometer|distance)\b/i.test(question)) {
    const rs = pool.filter((s) => kmOf(s) !== undefined);
    if (rs.length === 1) {
      return { mode: 'ranked', shown: rs, scores: [1],
        note: `This record reports ${kmOf(rs[0])} km. It is a figure written in the record, not a total calculated from your movement.` };
    }
    return { mode: 'abstain', shown: [], scores: [],
      reason: rs.length ? `${rs.length} records mention distances (they may overlap or be cumulative), so no total is given.` : 'No record states a distance.' };
  }
  const idfN = pool.length;
  const idf = (w: string) => Math.log(1 + idfN / (1 + rstems.filter((st) => groupOf(w).some((x) => st.has(x))).length));
  const needAmt = asksAmount(question);
  const qsC = words(question).filter((w) => !STOP.has(w) && !SOFT.has(w)).map(stem);
  const qsCov = qsC.length ? qsC : qs;
  const qMeals = MEALS.filter((m) => qs.includes(m));
  const asksWho = /\b(who|kisko|kisse|kaun)\b/i.test(question);
  const sc = pool
    .map((s, i) => ({ s, st: rstems[i], v: vecs.get(s.id) }))
    .filter((x): x is { s: Signal; st: Set<string>; v: number[] } => !!x.v)
    .filter((x) => !needAmt || hasAmount(x.s))
    .filter((x) => !qMeals.length || qMeals.some((m) => x.st.has(m)) || !MEALS.some((m) => x.st.has(m)))
    .map((x) => {
      let hit = 0, tot = 0;
      for (const w of qsCov) { const wt = idf(w); tot += wt; hit += wt * hitW(w, x.st); }
      const cov = tot ? hit / tot : 0;
      const cos = dot(qVec, x.v);
      return { s: x.s, cos, cov, score: 0.6 * cos + 0.4 * cov + (asksWho && PEOPLE.some((p) => x.st.has(p)) ? 0.08 : 0) };
    })
    .sort((a, b) => b.score - a.score);
  if (!sc.length) return { mode: 'abstain', shown: [], scores: [], reason: 'No record of the kind this question needs.' };
  const top = sc[0];
  if (needAmt) {
    const topical = qs.filter((w) => !groupOf(w).includes('cost'));
    const stT = rstems[rIdx.get(top.s.id) ?? 0];
    let h = 0, t = 0;
    for (const w of topical) { const wt = idf(w); t += wt; h += wt * hitW(w, stT); }
    if (t > 0 && h / t < LEX_COV) {
      return { mode: 'abstain', shown: [], scores: [], reason: 'No record with an amount clearly matches what the question asks about.' };
    }
  }
  if (!(top.cos >= STRONG_COS || (top.cov >= LEX_COV && top.cos >= LEX_MIN_COS))) {
    return { mode: 'abstain', shown: [], scores: [], reason: 'No record supports an answer to this question.' };
  }
  const topicalHit = (x: { s: Signal }) => {
    const st = rstems[rIdx.get(x.s.id) ?? 0];
    return qs.filter((w) => !groupOf(w).includes('cost')).some((w) => hitW(w, st) > 0);
  };
  const keep = sc.filter((x, j) => top.score - x.score <= TIE && (j === 0 || (x.cov > 0 && (!needAmt || topicalHit(x))))).slice(0, SEM_MAX);
  return { mode: 'ranked', shown: keep.map((x) => x.s), scores: keep.map((x) => x.cos) };
}
