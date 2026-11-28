/**
 * Optional, separately consented text reading for photos and screenshots already captured by the photo source.
 * Runs on this phone only (ML Kit on-device recogniser, no network). Recognised characters can be wrong, so the
 * result keeps exact quoted spans with a misread caution and never says what they mean.
 *
 * Reading is a queue derived from the stored records, not from the scan watermark: a picture that was not read
 * (over the per-run cap, read failed, consent was off or paused, no recogniser) stays pending and is retried on a
 * later run, up to MAX_TRIES failures. Only records captured after the text source was switched on are read.
 */
import { readImageText, ImageTextRecognizer, ContentRead } from '../engine/textRead';
import type { Signal } from '../types';

export const MAX_TEXT_READS_PER_RUN = 20;
export const MAX_TRIES = 3;

/** Lazy so a build without the native module still runs; returns null when unavailable. */
export function nativeRecognizer(): ImageTextRecognizer | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-ml-kit/text-recognition');
    const TR = mod?.default ?? mod;
    if (!TR || typeof TR.recognize !== 'function') return null;
    return async (uri: string) => String((await TR.recognize(uri))?.text ?? '');
  } catch {
    return null;
  }
}

const READ_DETAIL = 'Text in the picture was read on this phone (it can be misread). Only exact quoted text is kept; what it means is not claimed';

/** Records whose text read was given up: shown as failed and retryable. */
export const isGivenUpTextRead = (s: Signal): boolean => (s.textReadTries ?? 0) >= MAX_TRIES && s.contentRead?.status === 'failed';

/** Explicit user retry: clears the give-up so the queue picks the record up again. */
export function retryPatch(): Partial<Signal> {
  return { textReadTries: 0, textReadDone: false, contentRead: undefined };
}

export function isPendingTextRead(s: Signal, since: number): boolean {
  return (
    (s.type === 'photo' || s.type === 'screenshot') &&
    s.source === 'sensor' &&
    typeof s.externalId === 'string' &&
    s.externalId.startsWith('photo:') &&
    !s.textReadDone &&
    s.contentRead?.status !== 'read' &&
    (s.textReadTries ?? 0) < MAX_TRIES &&
    s.createdAt >= since
  );
}

/** Visible, not silent: after the last try the record says the text was NOT read and can be retried. */
export function giveUpRead(title: string, why: string): ContentRead {
  return {
    status: 'failed', method: 'ocr', fileName: title, charsRead: 0, truncated: false, items: [],
    reason: `Text in this picture could NOT be read (${why}) after ${MAX_TRIES} tries. It is not processed. Use "Retry reading text" in Data to try again.`,
  };
}

export interface TextReadDeps {
  all: () => Signal[];
  update: (id: string, patch: Partial<Signal>) => Promise<void>;
  /** Image uri for a stored record's asset id; null if the file is gone. */
  uriOf: (assetId: string) => Promise<string | null>;
  recognize: ImageTextRecognizer | null;
  /** Re-checked before every read: false when consent is withdrawn, paused or the source is off. */
  allowed: () => boolean;
  since: number;
  max?: number;
}

/** Reads up to `max` pending pictures, newest first. Returns how many were attempted. */
export async function processPendingPhotoText(d: TextReadDeps): Promise<number> {
  if (!d.recognize) return 0; // nothing is consumed: they stay pending until a recogniser exists
  const max = d.max ?? MAX_TEXT_READS_PER_RUN;
  const queue = d.all().filter((s) => isPendingTextRead(s, d.since)).sort((a, b) => b.timestamp - a.timestamp);
  let n = 0;
  for (const s of queue) {
    if (n >= max || !d.allowed()) break;
    n++;
    const assetId = (s.externalId as string).slice('photo:'.length);
    const tries = s.textReadTries ?? 0;
    let uri: string | null = null;
    try {
      uri = await d.uriOf(assetId);
    } catch {
      uri = null;
    }
    if (!uri) {
      await d.update(s.id, { textReadTries: tries + 1, ...(tries + 1 >= MAX_TRIES ? { contentRead: giveUpRead(s.title, 'the file could not be opened') } : {}) });
      continue;
    }
    const r = await readImageText(s.title, uri, d.recognize);
    if (!d.allowed()) break; // consent withdrawn while reading: store nothing from this read
    if (r.status === 'failed') {
      await d.update(s.id, { textReadTries: tries + 1, ...(tries + 1 >= MAX_TRIES ? { contentRead: giveUpRead(s.title, 'the reader failed') } : {}) });
    } else if (r.status === 'read' && r.items.length) {
      await d.update(s.id, { contentRead: r, textReadDone: true, detail: `${s.detail ?? ''}. ${READ_DETAIL}` });
    } else {
      await d.update(s.id, { textReadDone: true }); // read fine, no amounts/dates/times found
    }
  }
  return n;
}
