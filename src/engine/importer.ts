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
  /** Rows that referenced attachment files. Files never travel with JSON, so
   * references are dropped on import and counted here for an honest report. */
  attachmentsSkipped: number;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

/** Parse + validate a pasted JSON import. Pure and deterministic. */
export function parseImport(text: string): ImportResult {
  const errors: string[] = [];
  const valid: NewSignal[] = [];
  let rejected = 0;
  let attachmentsSkipped = 0;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { valid, errors: [`Not valid JSON: ${(e as Error).message.slice(0, 120)}`], rejected: 0, attachmentsSkipped };
  }
  if (!Array.isArray(parsed)) {
    return { valid, errors: ['Expected a JSON array of records.'], rejected: 0, attachmentsSkipped };
  }
  if (parsed.length === 0) {
    return { valid, errors: ['The array is empty - nothing to import.'], rejected: 0, attachmentsSkipped };
  }
  if (parsed.length > IMPORT_MAX_RECORDS) {
    return {
      valid,
      errors: [`Too many records: ${parsed.length}. Limit is ${IMPORT_MAX_RECORDS} per import.`],
      rejected: parsed.length,
      attachmentsSkipped,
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
    // Accept the export format too: "timestamp" (ms epoch) with optional "tz",
    // so an exported file can be re-imported on any device.
    let ts = NaN;
    if (typeof rec.timestamp === 'number' && isFinite(rec.timestamp)) {
      ts = rec.timestamp;
    } else {
      ts = new Date(String(rec.at)).getTime();
    }
    if (isNaN(ts)) {
      rejected++;
      return errors.push(`${row}: bad timestamp (need ISO "at" like 2026-11-24T09:12:00+05:30, or numeric "timestamp")`);
    }
    let tz: string | undefined;
    if (typeof rec.tz === 'string' && rec.tz) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: rec.tz });
        tz = rec.tz;
      } catch {
        // unknown zone: drop it, the record keeps its epoch time
      }
    }
    if (rec.attachmentUri || rec.attachmentName) attachmentsSkipped++;
    const num = (v: unknown): number | undefined =>
      typeof v === 'number' && isFinite(v) ? v : undefined;
    // Span records (calendar entries) keep their end through export/import.
    let endTime: number | undefined;
    const endRaw = typeof rec.endTime === 'number' ? rec.endTime : rec.endAt != null ? new Date(String(rec.endAt)).getTime() : NaN;
    if (isFinite(endRaw) && endRaw > ts) endTime = endRaw;
    // Coordinates must be a valid pair, else both are dropped.
    let lat = num(rec.lat);
    let lon = num(rec.lon);
    if (lat == null || lon == null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      lat = undefined;
      lon = undefined;
    }
    valid.push({
      type: rec.type as SignalType,
      ...(endTime ? { endTime } : {}),
      ...(rec.timeBasis === 'saved' ? { timeBasis: 'saved' as const } : {}),
      title: clip(rec.title.trim(), MAX_TITLE),
      timestamp: ts,
      tz,
      detail: typeof rec.detail === 'string' ? clip(rec.detail, MAX_DETAIL) : undefined,
      place: typeof rec.place === 'string' ? clip(rec.place, MAX_PLACE) : undefined,
      lat,
      lon,
      people: Array.isArray(rec.people)
        ? rec.people.slice(0, MAX_PEOPLE).map((p) => clip(String(p), 60))
        : undefined,
      source: 'import',
      confidence: 0.9,
    });
  });

  return { valid, errors, rejected, attachmentsSkipped };
}
