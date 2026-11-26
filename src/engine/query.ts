import { Signal } from '../types';
import { buildDayRecap, DAY_MS, dayStart } from './recap';
import { fmtDateLabelZ, deviceZone } from './tz';

export interface ParsedQuery {
  raw: string;
  dayFrom?: number;
  dayTo?: number;
  keywords: string[];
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
  ('what,happened,did,do,was,were,is,the,a,an,my,me,i,on,at,in,during,of,to,for,when,where,show,tell,about,with,and,or,that,this,go,went,had,have,has,there,here,day,please,kya,ka,ki,hai,tha,thi,mein,ko,se,par,pe,bata,batao,dikhao'.split(',')),
);

function lastWeekday(weekday: number, now: number, goBackOneExtra: boolean): number {
  const today = dayStart(now);
  const todayWd = new Date(today).getDay();
  let diff = (todayWd - weekday + 7) % 7;
  if (diff === 0 || goBackOneExtra) diff = diff === 0 ? 7 : diff + 7;
  return today - diff * DAY_MS;
}

/** Deterministic natural-language-ish date + keyword parsing. No model involved. */
export function parseQuery(raw: string, now: number): ParsedQuery {
  const text = raw.toLowerCase().trim();
  let dayFrom: number | undefined;
  let dayTo: number | undefined;
  const consumed = new Set<string>();
  const words = text.replace(/[?!.,]/g, ' ').split(/\s+/).filter(Boolean);

  const today0 = dayStart(now);
  if (/\btoday\b|\baaj\b/.test(text)) {
    dayFrom = today0; dayTo = today0 + DAY_MS;
  } else if (/\byesterday\b|\bkal\b/.test(text)) {
    dayFrom = today0 - DAY_MS; dayTo = today0;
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
    && !WEEKDAYS[w] && !(w in MONTHS) && !/^\d+$/.test(w));

  return { raw, dayFrom, dayTo, keywords };
}

export interface QueryAnswer {
  dateLabel: string;
  matched: Signal[];
  recapLines: string[];
  headline: string;
  evidenceCount: number;
  inferredCount: number;
  emptyText?: string;
}

/** Answer a question from the user's actual stored records. */
export function answerQuery(raw: string, all: Signal[], now: number): QueryAnswer {
  const q = parseQuery(raw, now);
  let pool = all;
  if (q.dayFrom != null && q.dayTo != null) {
    pool = pool.filter((s) => s.timestamp >= q.dayFrom! && s.timestamp < q.dayTo!);
  }
  let matched = pool;
  if (q.keywords.length) {
    const scored = pool
      .map((s) => {
        const hay = `${s.title} ${s.detail ?? ''} ${s.place ?? ''} ${(s.people ?? []).join(' ')} ${s.type}`.toLowerCase();
        let score = 0;
        for (const k of q.keywords) if (hay.includes(k)) score += k.length;
        return { s, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    matched = scored.map((x) => x.s);
  }
  matched = [...matched].sort((a, b) => a.timestamp - b.timestamp);

  const dateLabel =
    q.dayFrom != null ? fmtDateLabelZ(q.dayFrom, now, deviceZone()) : 'All recorded time';

  if (!matched.length) {
    return {
      dateLabel,
      matched: [],
      recapLines: [],
      headline: 'Nothing found',
      evidenceCount: 0,
      inferredCount: 0,
      emptyText:
        'No stored records match that. Try another day, or add what you remember from the + tab.',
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
  };
}
