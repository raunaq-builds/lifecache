/**
 * Opt-in photo-library scan for NEW photos since the last scan.
 *
 * - Nothing runs until the user grants media permission AND turns the
 *   source on in the Capture screen; the scan is visible there (count,
 *   last-scan time, and the imported records appear as normal Photo rows).
 * - Imports metadata only (title, timestamp, GPS when the photo carries
 *   it); the image file itself stays in the user's library. Files in a
 *   Screenshots album (or named Screenshot...) become Screenshot records.
 *   Pictures and screenshots are NOT analysed unless the separate "Read text in new photos" source is on (on-device text reading, quoted literally).
 * - First scan imports nothing (capture starts from now); the newest 60 earlier photos are a separate opt-in. Later scans page through all
 *   photos created since the last scan, up to a bound frozen at scan start.
 * - Records are labeled source 'sensor' so they are never confused with
 *   manual entries.
 * - Background re-scan is best-effort via expo-background-task / WorkManager (OS decides the
 *   cadence; no interval is guaranteed). A scan also runs on every app open.
 */
import * as MediaLibrary from 'expo-media-library/legacy';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { store } from '../store';
import { isCaptureActive, getCaptureState, setLastPhotoScan, isLoaded, loadCaptureState } from './captureState';
import { planPhotoScan, PhotoLib, PhotoAsset } from './photoScanCore';
import { processPendingPhotoText, nativeRecognizer } from './photoText';

export const PHOTO_SCAN_TASK = 'lifecache-photo-scan';

export interface ScanResult {
  scanned: boolean;
  added: number;
  reason?: string;
}

let inFlight: Promise<ScanResult> | null = null;

/** One scan at a time: a foreground tap and the background task share the same run. */
export function scanNewPhotos(): Promise<ScanResult> {
  if (inFlight) return inFlight;
  inFlight = runScan().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

const lib: PhotoLib = {
  async getPage(o) {
    const page = await MediaLibrary.getAssetsAsync({
      first: o.first,
      ...(o.after ? { after: o.after } : {}),
      sortBy: [[MediaLibrary.SortBy.creationTime, !o.ascending ? false : true]],
      mediaType: [MediaLibrary.MediaType.photo],
      ...(o.createdAfter ? { createdAfter: o.createdAfter } : {}),
      ...(o.createdBefore ? { createdBefore: o.createdBefore } : {}),
    });
    return {
      assets: page.assets as unknown as PhotoAsset[],
      endCursor: page.endCursor,
      hasNextPage: page.hasNextPage,
    };
  },
  async getRecentBySaveTime(first) {
    const page = await MediaLibrary.getAssetsAsync({
      first,
      sortBy: [[MediaLibrary.SortBy.modificationTime, false]],
      mediaType: [MediaLibrary.MediaType.photo],
    });
    return page.assets as unknown as PhotoAsset[];
  },
  async albumTitles() {
    const out: Record<string, string> = {};
    for (const al of await MediaLibrary.getAlbumsAsync()) out[al.id] = al.title;
    return out;
  },
  async locationOf(a) {
    const info = await MediaLibrary.getAssetInfoAsync(a as never);
    return info.location ? { latitude: info.location.latitude, longitude: info.location.longitude } : null;
  },
};

/**
 * Explicit opt-in only: import the newest FIRST_SCAN_CAP photos that were already in the library before capture started.
 * Never called by the automatic or background scan. Does not move an existing watermark.
 */
export async function importEarlierPhotos(): Promise<ScanResult> {
  if (!isLoaded()) await loadCaptureState();
  if (!store.isReady) await store.load(() => []);
  if (!isCaptureActive('photos')) return { scanned: false, added: 0, reason: 'off' };
  const perm = await MediaLibrary.getPermissionsAsync();
  if (!perm.granted) return { scanned: false, added: 0, reason: 'no-permission' };
  const startedAt = Date.now();
  const plan = await planPhotoScan(lib, 0, startedAt, 'history');
  if (!isCaptureActive('photos')) return { scanned: false, added: 0, reason: 'off' };
  const added = plan.inputs.length ? await store.importUnique(plan.inputs) : 0;
  if (!(getCaptureState().lastPhotoScan > 0)) setLastPhotoScan(startedAt);
  return { scanned: true, added };
}

/** Optional text reading: its own consent, its own queue, retried on every scan until each picture is read or given up. */
export async function readPendingPhotoText(): Promise<number> {
  if (!isCaptureActive('photoText')) return 0;
  try {
    return await processPendingPhotoText({
      all: () => store.all,
      update: (id, patch) => store.update(id, patch),
      uriOf: async (assetId) => {
        const info = await MediaLibrary.getAssetInfoAsync(assetId);
        return info?.localUri ?? info?.uri ?? null;
      },
      recognize: nativeRecognizer(),
      allowed: () => isCaptureActive('photoText'),
      since: getCaptureState().photoTextSince ?? Number.MAX_SAFE_INTEGER,
    });
  } catch {
    return 0;
  }
}

async function runScan(): Promise<ScanResult> {
  // Headless safety: the BackgroundFetch task can run in a process where no
  // UI ever mounted, so persisted consent and records must be loaded before
  // the gate check and any write. Never seed demo data headless.
  if (!isLoaded()) await loadCaptureState();
  if (!store.isReady) await store.load(() => []);
  if (!isCaptureActive('photos')) return { scanned: false, added: 0, reason: 'off' };
  const perm = await MediaLibrary.getPermissionsAsync();
  if (!perm.granted) return { scanned: false, added: 0, reason: 'no-permission' };
  const startedAt = Date.now();
  const plan = await planPhotoScan(lib, getCaptureState().lastPhotoScan || 0, startedAt);
  // Consent may have been withdrawn while the library was read.
  if (!isCaptureActive('photos')) return { scanned: false, added: 0, reason: 'off' };
  const added = plan.inputs.length ? await store.importUnique(plan.inputs) : 0;
  setLastPhotoScan(plan.watermark);
  await readPendingPhotoText();
  return { scanned: true, added };
}

// Headless best-effort re-scan. OS schedules this; cadence not guaranteed.
TaskManager.defineTask(PHOTO_SCAN_TASK, async () => {
  try {
    // Headless safety: load persisted consent before the gate check (no UI
    // may ever have mounted in this process).
    if (!isLoaded()) await loadCaptureState();
    if (!isCaptureActive('photos')) return BackgroundTask.BackgroundTaskResult.Success;
    const r = await scanNewPhotos();
    // Counts only, no record content: lets a device test see that the task body ran headless.
    console.log(`LC-HEADLESS photo-scan scanned=${r.scanned} added=${r.added}`);
    return r.added > 0
      ? BackgroundTask.BackgroundTaskResult.Success
      : BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

let lastRegistrationError: string | null = null;

export async function startPhotoBackgroundScan(): Promise<void> {
  lastRegistrationError = null;
  try {
    // 15 minutes is the platform minimum; the OS treats it as a minimum delay, not a schedule.
    await BackgroundTask.registerTaskAsync(PHOTO_SCAN_TASK, { minimumInterval: 15 });
    if (!(await TaskManager.isTaskRegisteredAsync(PHOTO_SCAN_TASK))) {
      lastRegistrationError = 'Android did not keep the task after registering it.';
    }
  } catch (e) {
    lastRegistrationError = String((e as Error)?.message ?? e).slice(0, 160);
  }
  console.log(`LC-HEADLESS registration ${lastRegistrationError ? 'FAILED: ' + lastRegistrationError : 'ok'}`);
}

export async function stopPhotoBackgroundScan(): Promise<void> {
  try {
    await BackgroundTask.unregisterTaskAsync(PHOTO_SCAN_TASK);
  } catch {
    // not registered
  }
}

export interface BackgroundScanStatus {
  registered: boolean;
  detail: string;
}

/** What is actually registered with Android right now (not what we asked for). */
export async function getBackgroundScanStatus(): Promise<BackgroundScanStatus> {
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(PHOTO_SCAN_TASK);
    if (registered) return { registered: true, detail: 'Registered with Android. It runs when the OS allows (at best about every 15 minutes), not while the app is force-stopped.' };
    return { registered: false, detail: lastRegistrationError ? `Not registered: ${lastRegistrationError}` : 'Not registered. New photos are picked up when you open the app.' };
  } catch (e) {
    return { registered: false, detail: `Could not check: ${String((e as Error)?.message ?? e).slice(0, 120)}` };
  }
}

export async function reconcilePhotoScan(): Promise<void> {
  if (isCaptureActive('photos')) await startPhotoBackgroundScan();
  else await stopPhotoBackgroundScan();
}
