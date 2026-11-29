import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { store } from '../store';
import { getCaptureState, initializeActivityWatermark, isCaptureActive, isLoaded, loadCaptureState, setLastActivityScan } from './captureState';
import { activityQueryStart, scanActivityWindow } from './activityCore';
import type { ActivityScanResult, ForegroundActivity } from './activityCore';

interface ActivityNative {
  hasAccessAsync(): Promise<boolean>;
  openSettingsAsync(): Promise<void>;
  queryForegroundAsync(from: number, until: number): Promise<ForegroundActivity[]>;
}

const native = Platform.OS === 'android' ? requireOptionalNativeModule<ActivityNative>('LifeCacheActivity') : null;
export const ACTIVITY_SCAN_TASK = 'lifecache-app-activity';
export const hasActivityAccess = async (): Promise<boolean> => !!native && native.hasAccessAsync();
export async function openActivitySettings(): Promise<void> {
  if (!native) throw new Error('App activity capture is unavailable on this device');
  await native.openSettingsAsync();
}

let inFlight: Promise<ActivityScanResult> | null = null;

export function scanAppActivity(): Promise<ActivityScanResult> {
  if (inFlight) return inFlight;
  inFlight = runActivityScan().finally(() => { inFlight = null; });
  return inFlight;
}

async function runActivityScan(): Promise<ActivityScanResult> {
  if (!isLoaded()) await loadCaptureState();
  if (!store.isReady) await store.load(() => []);
  if (!isCaptureActive('appActivity')) return { scanned: false, added: 0, reason: 'off' };
  if (!native) return { scanned: false, added: 0, reason: 'unavailable' };
  const snapshot = getCaptureState();
  const generation = snapshot.activityGeneration;
  const active = () => isCaptureActive('appActivity') && getCaptureState().activityGeneration === generation;
  const now = Date.now();
  const from = activityQueryStart(snapshot.appActivitySince, snapshot.lastActivityScan);
  // Missing or corrupt watermarks never cause a historical import.
  if (from === null) {
    if (active()) initializeActivityWatermark(now);
    return { scanned: false, added: 0, reason: 'initialized' };
  }
  return scanActivityWindow({
    from, now, active,
    hasAccess: () => native.hasAccessAsync(),
    query: (start, end) => native.queryForegroundAsync(start, end),
    save: (inputs) => store.importUnique(inputs),
    hadPersistFailure: () => store.hadPersistFailure,
    advance: setLastActivityScan,
  });
}

TaskManager.defineTask(ACTIVITY_SCAN_TASK, async () => {
  try {
    const result = await scanAppActivity();
    return result.reason === 'storage-failed' ? BackgroundTask.BackgroundTaskResult.Failed : BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Android schedules this best-effort; registration does not promise a run. */
let reconcileQueue: Promise<void> = Promise.resolve();
export function reconcileActivityScan(): Promise<void> {
  // Serialize transitions so a slow permission check cannot re-register after pause/off.
  reconcileQueue = reconcileQueue.catch(() => {}).then(async () => {
    const granted = isCaptureActive('appActivity') && !!native && await native.hasAccessAsync();
    if (granted && isCaptureActive('appActivity')) {
      await BackgroundTask.registerTaskAsync(ACTIVITY_SCAN_TASK, { minimumInterval: 15 });
      if (!(await TaskManager.isTaskRegisteredAsync(ACTIVITY_SCAN_TASK))) {
        throw new Error('Android did not retain the activity scan registration');
      }
    } else {
      await BackgroundTask.unregisterTaskAsync(ACTIVITY_SCAN_TASK).catch(() => {});
    }
  });
  return reconcileQueue;
}

export async function isActivityScanRegistered(): Promise<boolean> {
  if (!isCaptureActive('appActivity') || !native || !(await native.hasAccessAsync())) return false;
  const registered = await TaskManager.isTaskRegisteredAsync(ACTIVITY_SCAN_TASK);
  return registered && isCaptureActive('appActivity');
}
