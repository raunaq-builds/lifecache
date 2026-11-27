/**
 * Opt-in photo-library scan for NEW photos since the last scan.
 *
 * - Nothing runs until the user grants media permission AND turns the
 *   source on in the Capture screen; the scan is visible there (count,
 *   last-scan time, and the imported records appear as normal Photo rows).
 * - Imports metadata only (title, timestamp, GPS when the photo carries
 *   it); the image file itself stays in the user's library.
 * - Records are labeled source 'sensor' so they are never confused with
 *   manual entries.
 * - Background re-scan is best-effort via BackgroundFetch (OS decides the
 *   cadence; no interval is guaranteed). A scan also runs on every app open.
 */
import * as MediaLibrary from 'expo-media-library/legacy';
import * as BackgroundFetch from 'expo-background-fetch';
import * as TaskManager from 'expo-task-manager';
import { store } from '../store';
import { isCaptureActive, getCaptureState, setLastPhotoScan } from './captureState';

export const PHOTO_SCAN_TASK = 'lifecache-photo-scan';

export interface ScanResult {
  scanned: boolean;
  added: number;
  reason?: string;
}

export async function scanNewPhotos(): Promise<ScanResult> {
  if (!isCaptureActive('photos')) return { scanned: false, added: 0, reason: 'off' };
  const perm = await MediaLibrary.getPermissionsAsync();
  if (!perm.granted) return { scanned: false, added: 0, reason: 'no-permission' };
  const since = getCaptureState().lastPhotoScan || 0;
  const page = await MediaLibrary.getAssetsAsync({
    first: 60,
    sortBy: [[MediaLibrary.SortBy.creationTime, false]],
    mediaType: [MediaLibrary.MediaType.photo],
    ...(since > 0 ? { createdAfter: since + 1 } : {}),
  });
  let added = 0;
  const inputs = [] as Parameters<typeof store.importMany>[0];
  for (const a of page.assets) {
    // Android includes GPS on image assets when present; fall back to the
    // info call for anything missing.
    let lat = a.location?.latitude;
    let lon = a.location?.longitude;
    if (lat == null || lon == null) {
      try {
        const info = await MediaLibrary.getAssetInfoAsync(a);
        if (info.location) {
          lat = info.location.latitude;
          lon = info.location.longitude;
        }
      } catch {
        // location read can fail; import without it
      }
    }
    inputs.push({
      type: 'photo',
      timestamp: Math.round(a.creationTime),
      title: a.filename || 'Photo',
      detail: 'Imported from photo library',
      lat,
      lon,
      source: 'sensor',
      confidence: 0.9,
    });
  }
  if (inputs.length) added = await store.importMany(inputs);
  setLastPhotoScan(Date.now());
  return { scanned: true, added };
}

// Headless best-effort re-scan. OS schedules this; cadence not guaranteed.
TaskManager.defineTask(PHOTO_SCAN_TASK, async () => {
  try {
    if (!isCaptureActive('photos')) return BackgroundFetch.BackgroundFetchResult.NoData;
    const r = await scanNewPhotos();
    return r.added > 0
      ? BackgroundFetch.BackgroundFetchResult.NewData
      : BackgroundFetch.BackgroundFetchResult.NoData;
  } catch {
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

export async function startPhotoBackgroundScan(): Promise<void> {
  try {
    await BackgroundFetch.registerTaskAsync(PHOTO_SCAN_TASK, {
      minimumInterval: 60 * 60, // ask for hourly; OS decides
      stopOnTerminate: false,
      startOnBoot: true,
    });
  } catch {
    // registration can fail before permissions; retried on next reconcile
  }
}

export async function stopPhotoBackgroundScan(): Promise<void> {
  try {
    await BackgroundFetch.unregisterTaskAsync(PHOTO_SCAN_TASK);
  } catch {
    // not registered
  }
}

export async function reconcilePhotoScan(): Promise<void> {
  if (isCaptureActive('photos')) await startPhotoBackgroundScan();
  else await stopPhotoBackgroundScan();
}
