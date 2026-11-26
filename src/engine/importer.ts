import { SignalType, SIGNAL_META } from '../types';
import { NewSignal } from '../store';

export const IMPORT_MAX_RECORDS = 500;
const MAX_TITLE = 200;
const MAX_DETAIL = 2000;
const MAX_PLACE = 200;
const MAX_PEOPLE = 20;

export interface ImportResult {
  valid: NewSignal[];
  errors: string[];
  rejected: number;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** Parse + validate a pasted JSON import. Pure and deterministic. */
export function parseImport(text: string): ImportResult {
  const errors: string[] = [];
  const valid: NewSignal[] = [];
  let rejected = 0;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { valid, errors: [`Not valid JSON: ${(e as Error).message.slice(0, 120)}`], rejected: 0 };
  }
  if (!Array.isArray(parsed)) {
    return { valid, errors: ['Expected a JSON array of records.'], rejected: 0 };
  }
  if (parsed.length === 0) {
    return { valid, errors: ['The array is empty - nothing to import.'], rejected: 0 };
  }
  if (parsed.length > IMPORT_MAX_RECORDS) {
    return {
      valid,
      errors: [`Too many records: ${parsed.length}. Limit is ${IMPORT_MAX_RECORDS} per import.`],
      rejected: parsed.length,
    };
  }

  parsed.forEach((r, i) => {
    const row = `#${i + 1}`;
    if (typeof r !== 'object' || r === null) {
      rejected++;
      return errors.push(`${row}: not an object`);
    }
    const rec = r as Record<string, unknown>;
    if (typeof rec.type !== 'string' || !(rec.type in SIGNAL_META)) {
      rejected++;
      return errors.push(`${row}: unknown type "${String(rec.type)}"`);
    }
    if (typeof rec.title !== 'string' || !rec.title.trim()) {
      rejected++;
      return errors.push(`${row}: missing title`);
    }
    const ts = new Date(String(rec.at)).getTime();
    if (isNaN(ts)) {
      rejected++;
      return errors.push(`${row}: bad "at" timestamp (use ISO like 2026-11-24T09:12:00+05:30)`);
    }
    const num = (v: unknown): number | undefined =>
      typeof v === 'number' && isFinite(v) ? v : undefined;
    valid.push({
      type: rec.type as SignalType,
      title: clip(rec.title.trim(), MAX_TITLE),
      timestamp: ts,
      detail: typeof rec.detail === 'string' ? clip(rec.detail, MAX_DETAIL) : undefined,
      place: typeof rec.place === 'string' ? clip(rec.place, MAX_PLACE) : undefined,
      lat: num(rec.lat),
      lon: num(rec.lon),
      people: Array.isArray(rec.people)
        ? rec.people.slice(0, MAX_PEOPLE).map((p) => clip(String(p), 60))
        : undefined,
      source: 'import',
      confidence: 0.9,
    });
  });

  return { valid, errors, rejected };
}
