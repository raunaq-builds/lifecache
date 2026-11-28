import type { NewSignal } from '../store';

export const FIRST_SCAN_CAP = 60;
export const PAGE_SIZE = 100;
export const MAX_PAGES_PER_SCAN = 20;

export interface PhotoAsset {
  id: string;
  filename?: string;
  creationTime: number;
  /** File-save time (ms). Not a capture time. */
  modificationTime?: number;
  albumId?: string;
  /** Where the image file can be opened on this phone (never uploaded). */
  uri?: string;
  location?: { latitude: number; longitude: number } | null;
}

export interface PhotoPage {
  assets: PhotoAsset[];
  endCursor?: string;
  hasNextPage: boolean;
}

/** The slice of the media library this scan needs. Injected so it can be tested without a device. */
export interface PhotoLib {
  getPage(o: { first: number; after?: string; ascending: boolean; createdAfter?: number; createdBefore?: number }): Promise<PhotoPage>;
  albumTitles(): Promise<Record<string, string>>;
  /** Optional: newest files by file-save time, no capture-date filter (one page). */
  getRecentBySaveTime?(first: number): Promise<PhotoAsset[]>;
  locationOf(a: PhotoAsset): Promise<{ latitude: number; longitude: number } | null>;
}

export interface CoreResult {
  inputs: NewSignal[];
  /** New watermark: advance only as far as this scan really covered. */
  watermark: number;
  /** True when the per-scan page cap stopped the scan early; the rest is picked up next time. */
  partial: boolean;
  firstScan: boolean;
  /** externalId -> image uri, for the optional on-device text read. */
  uris: Record<string, string>;
}

export const isScreenshot = (a: PhotoAsset, albums: Record<string, string>): boolean =>
  /screenshot/i.test(a.albumId ? albums[a.albumId] ?? '' : '') || /^screenshot/i.test(a.filename ?? '');

/**
 * Plan one scan. First scan: nothing by default (from now); newest FIRST_SCAN_CAP photos only on explicit opt-in (the
 * UI says so). Later scans: everything created since the watermark, oldest
 * first, in pages, up to a frozen upper bound taken at scan start, so
 * photos taken mid-scan wait for the next scan instead of being lost.
 * Records carry externalId so overlap is harmless.
 */
export type FirstScanMode = 'from-now' | 'history';

/**
 * With no watermark yet, the default is "from now": turning photo capture on starts processing from that
 * moment and imports nothing already in the library. Earlier photos are a separate, explicit opt-in
 * (`mode: 'history'`, newest FIRST_SCAN_CAP only).
 */
export async function planPhotoScan(lib: PhotoLib, since: number, startedAt: number, mode: FirstScanMode = 'from-now'): Promise<CoreResult> {
  const firstScan = since <= 0;
  if (firstScan && mode === 'from-now') return { inputs: [], watermark: startedAt, partial: false, firstScan: true };
  const albums = await lib.albumTitles().catch(() => ({} as Record<string, string>));
  const assets: PhotoAsset[] = [];
  let partial = false;
  if (firstScan) {
    const p = await lib.getPage({ first: FIRST_SCAN_CAP, ascending: false, createdBefore: startedAt });
    assets.push(...p.assets);
  } else {
    let after: string | undefined;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES_PER_SCAN) {
        partial = true;
        break;
      }
      const p = await lib.getPage({ first: PAGE_SIZE, after, ascending: true, createdAfter: since, createdBefore: startedAt });
      assets.push(...p.assets);
      if (!p.hasNextPage || !p.endCursor || p.endCursor === after) break;
      after = p.endCursor;
    }
  }
  // Undated fallback: files with no capture date (MediaStore DATE_TAKEN null,
  // common for screenshots) are invisible to the date filters above. Look at
  // the newest FIRST_SCAN_CAP files by save time only, keep the undated ones
  // saved since the last scan, and label the time as file-save time. Same
  // consent scope as before: newest 60 on first scan, new files after.
  const undated: PhotoAsset[] = [];
  if (lib.getRecentBySaveTime) {
    const recent = await lib.getRecentBySaveTime(FIRST_SCAN_CAP).catch(() => [] as PhotoAsset[]);
    for (const a of recent) {
      const m = a.modificationTime ?? 0;
      if ((a.creationTime ?? 0) > 0 || m <= 0 || m > startedAt) continue;
      if (!firstScan && m <= since) continue;
      undated.push(a);
    }
  }
  const undatedIds = new Set(undated.map((a) => a.id));
  for (const a of undated) assets.push({ ...a, creationTime: a.modificationTime as number });
  const inputs: NewSignal[] = [];
  const uris: Record<string, string> = {};
  for (const a of assets) {
    if (a.uri) uris[`photo:${a.id}`] = a.uri;
    const loc = a.location ?? (await lib.locationOf(a).catch(() => null));
    const shot = isScreenshot(a, albums);
    inputs.push({
      type: shot ? 'screenshot' : 'photo',
      timestamp: Math.round(a.creationTime),
      title: a.filename || (shot ? 'Screenshot' : 'Photo'),
      detail: undatedIds.has(a.id)
        ? 'File has no capture date. Time shown is when the file was saved to the phone, not when it was taken. Name and time only; the picture is not analysed'
        : shot
        ? 'Screenshot file from the photo library (name and time only; its content is not read)'
        : 'Imported from photo library (name, time and GPS only; the picture is not analysed)',
      lat: loc?.latitude,
      lon: loc?.longitude,
      source: 'sensor',
      confidence: undatedIds.has(a.id) ? 0.5 : 0.9,
      ...(undatedIds.has(a.id) ? { timeBasis: 'saved' as const } : {}),
      externalId: `photo:${a.id}`,
    } as NewSignal);
  }
  const last = assets.length ? Math.max(...assets.map((a) => a.creationTime)) : since;
  const first = assets.length ? Math.min(...assets.map((a) => a.creationTime)) : since;
  // Partial scans: step the watermark 1s BACK from the newest asset actually
  // read. Android MediaStore DATE_ADDED has whole-second precision and the
  // boundary operator of the createdAfter filter is not reliable across
  // platform versions, so assets sharing the boundary second could otherwise
  // be skipped forever. The overlap this creates is harmless: externalId
  // dedup (store.importUnique) absorbs it.
  // Exception: when everything read sits in ONE second (first === last), a
  // stepped-back watermark would re-read the identical page set forever and
  // never advance; accept the boundary risk instead and move forward.
  const watermark = !partial ? startedAt : first === last ? last : Math.max(since, last - 1000);
  return { inputs, watermark, partial, firstScan, uris };
}
