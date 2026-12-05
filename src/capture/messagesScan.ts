import { PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { store } from '../store';
import { getCaptureState, initializeMessagesWatermark, isCaptureActive, isLoaded, loadCaptureState, setLastMessagesScan } from './captureState';
import { scanSmsWindow, smsQueryStart } from './messagesCore';
import type { InboxSms, SmsScanResult } from './messagesCore';

interface MessagesNative {
  hasAccessAsync(): Promise<boolean>;
  queryInboxAsync(from: number, until: number): Promise<InboxSms[]>;
}

const native = Platform.OS === 'android' ? requireOptionalNativeModule<MessagesNative>('LifeCacheMessages') : null;
export const SMS_SCAN_TASK = 'lifecache-sms-inbox';
export const hasSmsAccess = async (): Promise<boolean> => !!native && native.hasAccessAsync();
export async function requestSmsAccess(): Promise<boolean> {
  if (!native || Platform.OS !== 'android') return false;
  const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_SMS);
  return result === PermissionsAndroid.RESULTS.GRANTED && await native.hasAccessAsync();
}

let inFlight: Promise<SmsScanResult> | null = null;
export function scanSmsInbox(): Promise<SmsScanResult> {
  if (inFlight) return inFlight;
  inFlight = runSmsScan().finally(() => { inFlight = null; });
  return inFlight;
}

async function runSmsScan(): Promise<SmsScanResult> {
  if (!isLoaded()) await loadCaptureState();
  if (!store.isReady) await store.load(() => []);
  if (!isCaptureActive('messages')) return { scanned: false, added: 0, reason: 'off' };
  if (!native) return { scanned: false, added: 0, reason: 'unavailable' };
  const snapshot = getCaptureState();
  const generation = snapshot.messagesGeneration;
  const active = () => isCaptureActive('messages') && getCaptureState().messagesGeneration === generation;
  const now = Date.now();
  const from = smsQueryStart(snapshot.messagesSince, snapshot.lastMessagesScan);
  if (from === null) {
    if (active()) initializeMessagesWatermark(now);
    return { scanned: false, added: 0, reason: 'initialized' };
  }
  return scanSmsWindow({
    from, now, active,
    hasAccess: () => native.hasAccessAsync(),
    query: (start, end) => native.queryInboxAsync(start, end),
    save: (inputs) => store.importUnique(inputs),
    hadPersistFailure: () => store.hadPersistFailure,
    advance: setLastMessagesScan,
  });
}

TaskManager.defineTask(SMS_SCAN_TASK, async () => {
  try {
    const result = await scanSmsInbox();
    return result.reason === 'storage-failed' ? BackgroundTask.BackgroundTaskResult.Failed : BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

let reconcileQueue: Promise<void> = Promise.resolve();
export function reconcileSmsScan(): Promise<void> {
  reconcileQueue = reconcileQueue.catch(() => {}).then(async () => {
    const granted = isCaptureActive('messages') && !!native && await native.hasAccessAsync();
    if (granted && isCaptureActive('messages')) {
      await BackgroundTask.registerTaskAsync(SMS_SCAN_TASK, { minimumInterval: 15 });
      if (!(await TaskManager.isTaskRegisteredAsync(SMS_SCAN_TASK))) throw new Error('Android did not retain the SMS scan registration');
    } else {
      await BackgroundTask.unregisterTaskAsync(SMS_SCAN_TASK).catch(() => {});
    }
  });
  return reconcileQueue;
}

export async function isSmsScanRegistered(): Promise<boolean> {
  if (!isCaptureActive('messages') || !native || !(await native.hasAccessAsync())) return false;
  const registered = await TaskManager.isTaskRegisteredAsync(SMS_SCAN_TASK);
  return registered && isCaptureActive('messages');
}
