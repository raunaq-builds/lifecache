import { Signal } from '../types';
import { buildDayRecap, DAY_MS, dayStart } from './recap';
import { fmtDateLabelZ, deviceZone } from './tz';

export interface ParsedQuery {
  raw: string;
  dayFrom?: number;
  dayTo?: number;
  keywords: string[];
  weekLabel?: string;
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

const STOP = new Set(
  ('hua,huye,kiya,ago,days,din,pehle,parso,before,after,spend,spent,what,happened,did,do,was,were,is,the,a,an,my,me,i,on,at,in,during,of,to,for,when,where,show,tell,about,with,and,or,that,this,go,went,had,have,has,there,here,day,please,kya,ka,ki,hai,tha,thi,mein,ko,se,par,pe,bata,batao,dikhao,anyone,anybody,anything,something,everything,any,all,can,you,how,much,many,long,time,from,get,got,does,done,are,been,ever,again,also,which,who,whom,whose,why,yes,last,next,previous,pichhle,pichla,week,weeks,this'.split(',')),
);

const SYN_GROUPS: string[][] = [
  ['eat', 'ate', 'eating', 'food', 'meal', 'lunch', 'dinner', 'breakfast', 'restaurant', 'cafe', 'dhaba', 'snack'],
  ['car', 'vehicle', 'auto', 'gaadi'],
  ['hotel', 'stay', 'lodge', 'checkin', 'checked'],
  ['fix', 'repair', 'mechanic', 'garage', 'workshop', 'motors'],
  ['text', 'message', 'sms', 'texted'],
  ['photo', 'picture', 'pic', 'image', 'photos'],
  ['voice', 'audio', 'recording', 'memo', 'recorded'],
  ['call', 'phone', 'called'],
  ['pay', 'paid', 'bill', 'receipt', 'payment', 'invoice', 'upi', 'price'],
  ['expense', 'expenses', 'cost', 'costs'],
  ['petrol', 'fuel', 'gasoline', 'diesel', 'gas'],
  ['waterfall', 'waterfalls', 'falls', 'kempty'],
  ['night', 'overnight', 'sleep', 'slept'],
  ['arrive', 'arrived', 'reached', 'reach', 'pahunch', 'pahunchey', 'safely'],
  ['breakdown', 'broke', 'broken', 'breakdown', 'stalled', 'pulled', 'bonnet', 'coolant', 'engine', 'roadside'],
  ['mechanic', 'garage', 'workshop', 'motors', 'repair', 'fix', 'fixed', 'hose'],
  ['sunset', 'dusk', 'evening'],
  ['tell', 'told', 'family'],
];
const GENERIC = new Set(['stop', 'visit', 'place', 'trip', 'event', 'record', 'records', 'thing', 'things']);
function related(k: string): Set<string> {
  const s = new Set([k]);
  for (const g of SYN_GROUPS) if (g.includes(k)) g.forEach((x) => s.add(x));
  return s;
}

function lastWeekday(weekday: number, now: number, goBackOneExtra: boolean): number {
  const today = dayStart(now);
  const todayWd = new Date(today).getDay();
  let diff = (todayWd - weekday + 7) % 7;
  if (diff === 0 || goBackOneExtra) diff = diff === 0 ? 7 : diff + 7;
  return today - diff * DAY_MS;
}

/** Deterministic natural-language-ish date + keyword parsing. No model involved. */
export function parseQuery(raw: string, now: number): ParsedQuery {
  const text = raw.toLowerCase().trim().replace(/\bbreak\s+down\b/g, 'breakdown').replace(/\bbroke\s+down\b/g, 'breakdown');
  let weekLabel: string | undefined;
  let dayFrom: number | undefined;
  let dayTo: number | undefined;
  const consumed = new Set<string>();
  const words = text.replace(/[?!.,]/g, ' ').split(/\s+/).filter(Boolean);


  const NUMW: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7 };
  const today00 = dayStart(now);
  const ago = text.match(/\b(\d{1,2}|one|two|three|four|five|six|seven|ek|do|teen|char|chaar|paanch|panch|chhe|saat)\s+(?:days?\s+ago|din\s+(?:pehle|pehle|purane))\b/);
  if (ago) {
    const n = /^\d/.test(ago[1]) ? parseInt(ago[1], 10) : NUMW[ago[1]];
    dayFrom = today00 - n * DAY_MS; dayTo = dayFrom + DAY_MS;
    consumed.add(ago[1]);
  }
  if (dayFrom == null && /\bday before yesterday\b|\bparso\b/.test(text)) {
    dayFrom = today00 - 2 * DAY_MS; dayTo = dayFrom + DAY_MS;
  }
  if (dayFrom == null && /\b(last|previous|pichhle|pichla)\s+(weekend)\b/.test(text)) {
    // Most recent completed Saturday + Sunday.
    const wd = new Date(today00).getDay();
    const sinceSat = wd === 6 ? 7 : (wd + 1) % 7 === 0 ? 7 : (wd + 1) % 7;
    dayFrom = today00 - sinceSat * DAY_MS; dayTo = dayFrom + 2 * DAY_MS;
    consumed.add('weekend'); weekLabel = 'Last weekend (Sat-Sun)';
  }
  if (dayFrom == null) {
    const od = text.match(/\b(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b(?!\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/);
    if (od) {
      const dom = parseInt(od[1], 10);
      const base = new Date(now);
      let d = new Date(base.getFullYear(), base.getMonth(), dom);
      if (d.getTime() >= today00 + DAY_MS) d = new Date(base.getFullYear(), base.getMonth() - 1, dom);
      dayFrom = dayStart(d.getTime()); dayTo = dayFrom + DAY_MS;
    }
  }
  const today0 = dayStart(now);
  if (dayFrom != null) {
    // resolved above
  } else if (/\btoday\b|\baaj\b/.test(text)) {
    dayFrom = today0; dayTo = today0 + DAY_MS;
  } else if (/\byesterday\b|\bkal\b/.test(text)) {
    dayFrom = today0 - DAY_MS; dayTo = today0;
  }

  if (dayFrom == null) {
    const wk = text.match(/\b(last|previous|pichhle|pichla|this)\s+(week|hafte|hafta)\b/);
    if (wk) {
      const t0 = dayStart(now);
      const mondayOffset = (new Date(t0).getDay() + 6) % 7;
      const thisMonday = t0 - mondayOffset * DAY_MS;
      const isThis = wk[1] === 'this';
      dayFrom = isThis ? thisMonday : thisMonday - 7 * DAY_MS;
      dayTo = dayFrom + 7 * DAY_MS;
      weekLabel = `${isThis ? 'This week' : 'Last week'} (Mon-Sun)`;
      consumed.add(wk[1]); consumed.add(wk[2]);
    }
  }
  if (dayFrom == null) {
    const m = text.match(/\b(?:last|pichhle|pichla)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
    if (m) {
      dayFrom = lastWeekday(WEEKDAYS[m[1]], now, true);
      dayTo = dayFrom + DAY_MS;
      consumed.add(m[1]);
    }
  }
  if (dayFrom == null) {
    const m = text.match(/\b(?:on\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
    if (m) {
      dayFrom = lastWeekday(WEEKDAYS[m[1]], now, false);
      dayTo = dayFrom + DAY_MS;
      consumed.add(m[1]);
    }
  }
  if (dayFrom == null) {
    const m = text.match(/\b(\d{1,2})(?:\s*(?:st|nd|rd|th))?\s+(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|september|oct|october|nov|november|dec|december)\b/)
      || text.match(/\b(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|september|oct|october|nov|november|dec|december)\s+(\d{1,2})(?:\s*(?:st|nd|rd|th))?\b/);
    if (m) {
      const isDayFirst = /^\d/.test(m[1]);
      const day = parseInt(isDayFirst ? m[1] : m[2], 10);
      const month = MONTHS[isDayFirst ? m[2] : m[1]];
      const year = new Date(now).getFullYear();
      const d = new Date(year, month, day);
      dayFrom = dayStart(d.getTime());
      dayTo = dayFrom + DAY_MS;
    }
  }

  const keywords = words.filter((w) => w.length > 2 && !STOP.has(w) && !consumed.has(w)
    && !WEEKDAYS[w] && !(w in MONTHS) && !/^\d+(st|nd|rd|th)?$/.test(w));

  return { raw, dayFrom, dayTo, keywords, weekLabel };
}

export interface QueryAnswer {
  dateLabel: string;
  matched: Signal[];
  recapLines: string[];
  headline: string;
  evidenceCount: number;
  inferredCount: number;
  emptyText?: string;
  /** Question words that no record in the asked date range mentions. */
  unsupported: string[];
  /** True when no single record satisfies every question word together. */
  partial: boolean;
}

/** Answer a question from the user's actual stored records. */
export function answerQuery(raw: string, all: Signal[], now: number): QueryAnswer {
  const q = parseQuery(raw, now);
  let pool = all;
  if (q.dayFrom != null && q.dayTo != null) {
    // A calendar span that began earlier but is still running belongs to the days it covers (as a plan).
    pool = pool.filter(
      (s) =>
        (s.timestamp >= q.dayFrom! && s.timestamp < q.dayTo!) ||
        (s.type === 'calendar' && s.endTime != null && s.timestamp < q.dayFrom! && s.endTime >= q.dayFrom!),
    );
  }
  let matched = pool;
  const unsupported: string[] = [];
  let partialMatch = false;
  if (q.keywords.length) {
    // Whole-word matching (a prefix of 4+ letters covers plurals): "eat" must
    // not match "created". Every question word must be backed by some record.
    const tokensOf = (s: Signal) =>
      `${s.title} ${s.detail ?? ''} ${s.place ?? ''} ${(s.people ?? []).join(' ')} ${s.type}`.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    const hit = (k: string, tok: string) => {
      for (const r of related(k)) {
        if (tok === r || (r.length >= 4 && tok.startsWith(r)) || (tok.length >= 4 && r.startsWith(tok))) return true;
      }
      return false;
    };
    const content = q.keywords.filter((k) => !GENERIC.has(k));
    const kws = content.length ? content : q.keywords;
    const toks = pool.map((s) => ({ s, tok: tokensOf(s) }));
    for (const k of kws) if (!toks.some((x) => x.tok.some((w) => hit(k, w)))) unsupported.push(k);
    const scored = toks
      .map(({ s, tok }) => {
        let score = 0, all = true;
        for (const k of kws) { if (tok.some((w) => hit(k, w))) score += k.length; else all = false; }
        return { s, score, all };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    const strict = scored.filter((x) => x.all);
    partialMatch = kws.length > 1 && strict.length === 0;
    matched = (strict.length ? strict : scored).map((x) => x.s);
  }
  matched = [...matched].sort((a, b) => a.timestamp - b.timestamp);

  const dateLabel =
    q.weekLabel ?? (q.dayFrom != null ? fmtDateLabelZ(q.dayFrom, now, deviceZone()) : 'All recorded time');

  if (!matched.length) {
    return {
      dateLabel,
      matched: [],
      recapLines: [],
      headline: 'Nothing found',
      evidenceCount: 0,
      inferredCount: 0,
      unsupported,
      partial: false,
      emptyText: unsupported.length
        ? `Nothing in your records${q.dayFrom != null ? ' for that period' : ''} mentions: ${unsupported.join(', ')}. Not enough evidence to answer.`
        : 'No stored records match that. Try another day, or add what you remember from the + tab.',
    };
  }

  // Reconstruct via the same recap pipeline used for days so answers stay consistent.
  const recap = buildDayRecap(q.dayFrom ?? matched[0].timestamp, matched.length === pool.length ? all : matched, now);
  const ev = matched.filter((s) => s.source !== 'inferred');
  const inf = matched.filter((s) => s.source === 'inferred');
  return {
    dateLabel,
    matched,
    recapLines: q.dayFrom != null ? recap.lines : [],
    headline: `${ev.length} piece${ev.length === 1 ? '' : 's'} of evidence${inf.length ? ` · ${inf.length} inferred` : ''}`,
    evidenceCount: ev.length,
    inferredCount: inf.length,
    unsupported,
    partial: partialMatch,
  };
}
