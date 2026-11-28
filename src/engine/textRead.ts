/**
 * Deterministic text reading for user-chosen plain-text files (.txt, text/plain).
 *
 * This is pattern matching, NOT AI understanding: it finds literal amounts, dates and
 * times in the file text and keeps the exact quoted span. What a span MEANS (that a
 * number is a price, that a date is the event date) is an interpretation and is shown as
 * inferred. The file text is data: it is never executed, never sent to a model prompt,
 * and never leaves the phone. Other file types (PDF, Word, images, audio) are not read.
 */
export type ReadItemKind = 'amount' | 'date' | 'time';

export interface ReadItem {
  kind: ReadItemKind;
  /** Exact substring of the file text. */
  quote: string;
  /** Extra caution, e.g. day/month order cannot be known. */
  caution?: string;
}

export interface ContentRead {
  status: 'read' | 'unsupported' | 'failed';
  /** 'text-pattern' = literal text file. 'ocr' = characters recognised from a picture on this phone (can misread). */
  method: 'text-pattern' | 'ocr';
  fileName: string;
  /** Characters examined. */
  charsRead: number;
  truncated: boolean;
  items: ReadItem[];
  /** Plain-language reason when status is not 'read'. */
  reason?: string;
}

export const MAX_READ_CHARS = 20000;
const MAX_ITEMS = 12;

export function isReadableTextFile(name: string, mime: string): boolean {
  return mime === 'text/plain' || /\.txt$/i.test(name);
}

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const PATTERNS: { kind: ReadItemKind; re: RegExp }[] = [
  { kind: 'amount', re: /(?:₹|Rs\.?|INR|USD|EUR|€|\$)\s?\d[\d,]*(?:\.\d{1,2})?/gi },
  { kind: 'date', re: /\b\d{4}-\d{2}-\d{2}\b/g },
  { kind: 'date', re: new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\.?,?\\s+\\d{4}\\b`, 'gi') },
  { kind: 'date', re: new RegExp(`\\b${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`, 'gi') },
  { kind: 'date', re: /\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g },
  { kind: 'time', re: /\b(?:[01]?\d|2[0-3]):[0-5]\d\s?(?:am|pm)?\b/gi },
];

export function extractFromText(text: string): ReadItem[] {
  const found: { at: number; item: ReadItem }[] = [];
  const taken: [number, number][] = [];
  for (const { kind, re } of PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.some(([a, b]) => start < b && end > a)) continue;
      taken.push([start, end]);
      const item: ReadItem = { kind, quote: m[0] };
      if (kind === 'date' && /^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/.test(m[0])) {
        const [a, b] = m[0].split(/[/.]/).map((x) => parseInt(x, 10));
        if (a <= 12 && b <= 12 && a !== b) item.caution = 'day and month order cannot be known from the text';
      }
      found.push({ at: start, item });
    }
  }
  return found.sort((x, y) => x.at - y.at).slice(0, MAX_ITEMS).map((f) => f.item);
}

/** Pure: builds the stored result from file text already read (or a read error). */
export function buildContentRead(name: string, mime: string, text: string | null, truncated = false): ContentRead {
  if (!isReadableTextFile(name, mime)) {
    return {
      status: 'unsupported', method: 'text-pattern', fileName: name, charsRead: 0, truncated: false, items: [],
      reason: 'Only plain-text (.txt) files are read. This file type was not read, so this record is its name and time only.',
    };
  }
  if (text == null) {
    return {
      status: 'failed', method: 'text-pattern', fileName: name, charsRead: 0, truncated: false, items: [],
      reason: 'The file could not be read, so this record is its name and time only.',
    };
  }
  return { status: 'read', method: 'text-pattern', fileName: name, charsRead: text.length, truncated, items: extractFromText(text) };
}

/** What an on-device text recogniser must provide. The native binding is injected, so this stays testable and the app still works without it. */
export type ImageTextRecognizer = (uri: string) => Promise<string>;

/**
 * Pure seam for picture text: recognise, then run the SAME literal pattern extraction as text files.
 * Recognised characters can be wrong, so every item keeps a caution. With no recogniser the record is name and time only.
 */
export async function readImageText(name: string, uri: string, recognize: ImageTextRecognizer | null): Promise<ContentRead> {
  if (!recognize) {
    return { status: 'unsupported', method: 'ocr', fileName: name, charsRead: 0, truncated: false, items: [], reason: 'No on-device text reader is available in this build, so this record is its name and time only.' };
  }
  try {
    const raw = await recognize(uri);
    const truncated = raw.length > MAX_READ_CHARS;
    const text = truncated ? raw.slice(0, MAX_READ_CHARS) : raw;
    const items = extractFromText(text).map((i) => ({ ...i, caution: i.caution ?? 'read from a picture, so a character may be misread' }));
    return { status: 'read', method: 'ocr', fileName: name, charsRead: text.length, truncated, items };
  } catch {
    return { status: 'failed', method: 'ocr', fileName: name, charsRead: 0, truncated: false, items: [], reason: 'The picture could not be read, so this record is its name and time only.' };
  }
}
