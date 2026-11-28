/**
 * Optional, separately consented text reading for new photos and screenshots.
 * Runs on this phone only (ML Kit on-device recogniser, no network). Recognised characters can
 * be wrong, so the result keeps the exact quoted spans with a misread caution and never says what they mean.
 * Without the native module (or when it fails) the record stays name and time only.
 */
import { readImageText, ImageTextRecognizer, ContentRead } from '../engine/textRead';
import type { NewSignal } from '../store';

export const MAX_TEXT_READS_PER_SCAN = 20;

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

/** Fills contentRead on up to MAX_TEXT_READS_PER_SCAN photo/screenshot inputs. Pure apart from the injected recogniser. */
export async function attachPhotoText(
  inputs: NewSignal[],
  uris: Record<string, string>,
  recognize: ImageTextRecognizer | null,
  stillAllowed: () => boolean = () => true,
): Promise<number> {
  let reads = 0;
  for (const i of inputs) {
    if (reads >= MAX_TEXT_READS_PER_SCAN || !stillAllowed()) break;
    const uri = i.externalId ? uris[i.externalId] : undefined;
    if (!uri || (i.type !== 'photo' && i.type !== 'screenshot')) continue;
    reads++;
    const r: ContentRead = await readImageText(i.title, uri, recognize);
    if (r.status === 'read' && r.items.length) {
      i.contentRead = r;
      i.detail = `${i.detail ?? ''}. ${READ_DETAIL}`;
    } else if (r.status === 'failed') {
      i.contentRead = r;
    }
  }
  return reads;
}
