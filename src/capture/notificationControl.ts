/**
 * Persistent control notification for background capture: the always-visible
 * recording indicator with real Pause / Resume / Open actions.
 *
 * - Status text reflects ACTUAL task state (isLocationCaptureRunning), never
 *   just the toggle: if the OS killed the service the notification says so.
 * - Action taps are handled in a module-scope response listener and call the
 *   same start/stop functions as the in-app buttons. If Android could not
 *   deliver the action (app process dead), the tap falls back to opening the
 *   app on the Capture screen; state is reconciled there. No fake buttons.
 * - The notification is posted as ongoing while capture is active and is
 *   cancelled when capture is fully off/paused-by-user... kept visible while
 *   paused so the user can resume; it is always dismissible by system rules
 *   on some OEM skins, and the app never claims otherwise.
 */
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { getCaptureState, setPauseAll, isCaptureActive } from './captureState';
import { store } from '../store';

/** True only when a real sensor location record has been saved. */
function hasSavedFix(): boolean {
  return store.all.some((s) => s.type === 'location' && s.source === 'sensor');
}

export const CONTROL_CHANNEL = 'capture-control';
export const CONTROL_CATEGORY = 'capture-control-v1';
export const CONTROL_NOTIF_ID = 'lifecache-capture-control';
const ACTION_PAUSE = 'pause';
const ACTION_RESUME = 'resume';
const ACTION_OPEN = 'open';

export async function setupNotificationControl(): Promise<void> {
  if (Platform.OS === 'web') return;
  await Notifications.setNotificationChannelAsync(CONTROL_CHANNEL, {
    name: 'Capture controls',
    // Expo exposes these Android enum values through its generated module.
    // eslint-disable-next-line import/namespace
    importance: Notifications.AndroidImportance.LOW, // no sound/vibration
    // eslint-disable-next-line import/namespace
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  }).catch(() => {});
  await Notifications.setNotificationCategoryAsync(CONTROL_CATEGORY, [
    { identifier: ACTION_PAUSE, buttonTitle: 'Pause', options: { opensAppToForeground: false } },
    { identifier: ACTION_RESUME, buttonTitle: 'Resume (opens app)', options: { opensAppToForeground: true } },
    { identifier: ACTION_OPEN, buttonTitle: 'Open', options: { opensAppToForeground: true } },
  ]).catch(() => {});
}

/** True when the location FGS is actually running right now. */
async function actuallyRunning(): Promise<boolean> {
  try {
    const mod = await import('./locationCapture');
    return await mod.isLocationCaptureRunning();
  } catch {
    return false;
  }
}

/** Android only lets a location foreground service start from a foreground app. */
function waitForeground(ms: number): Promise<void> {
  if (AppState.currentState === 'active') return Promise.resolve();
  return new Promise((res) => {
    const t = setTimeout(() => { sub.remove(); res(); }, ms);
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') { clearTimeout(t); sub.remove(); res(); }
    });
  });
}

let resuming = false;
let resumeFailed = false;

export async function syncControlNotification(): Promise<void> {
  if (Platform.OS === 'web') return;
  const s = getCaptureState();
  const locActive = isCaptureActive('location') && (resuming || (await actuallyRunning()));
  const photosActive = isCaptureActive('photos');
  let activityRegistered = false;
  if (isCaptureActive('appActivity')) {
    try { activityRegistered = await (await import('./activityScan')).isActivityScanRegistered(); } catch { /* no native module or registration */ }
  }
  let smsRegistered = false;
  if (isCaptureActive('messages')) {
    try { smsRegistered = await (await import('./messagesScan')).isSmsScanRegistered(); } catch { /* no native module or registration */ }
  }
  if (!s.consentGiven || (!locActive && !photosActive && !activityRegistered && !smsRegistered && !s.pauseAll)) {
    await Notifications.dismissNotificationAsync(CONTROL_NOTIF_ID).catch(() => {});
    return;
  }
  const body = s.pauseAll
    ? resumeFailed
      ? 'Could not resume in the background. Open LifeCache to resume.'
      : 'Capture paused — tap Resume to continue'
    : [
        locActive ? (hasSavedFix() ? 'Location on' : resuming ? 'Resuming, waiting for first location fix' : 'Location started, no fix saved yet') : 'Location off',
        photosActive ? 'Photo scan on' : null,
        activityRegistered ? 'App activity scan registered' : null,
        smsRegistered ? 'SMS scan registered' : null,
      ]
        .filter(Boolean)
        .join(' · ');
  await Notifications.scheduleNotificationAsync({
    identifier: CONTROL_NOTIF_ID,
    content: {
      title: 'LifeCache capture',
      body,
      categoryIdentifier: CONTROL_CATEGORY,
      sticky: true,
      autoDismiss: false,
      data: { screen: 'capture' },
      ...(Platform.OS === 'android' ? { channelId: CONTROL_CHANNEL } : {}),
    },
    trigger: null,
  }).catch(() => {});
}

/**
 * Handle a control action. Wired once at app start via
 * Notifications.addNotificationResponseReceivedListener. Returns the action
 * handled, or null when the response was not for this notification.
 */
export async function handleControlResponse(
  response: Notifications.NotificationResponse,
  applyPause: (v: boolean) => Promise<void>,
): Promise<string | null> {
  const id = response.notification.request.identifier;
  const action = response.actionIdentifier;
  console.warn('[LC-NOTIF] response id=' + id + ' action=' + action);
  if (id !== CONTROL_NOTIF_ID) return null;
  if (action === ACTION_PAUSE) {
    await applyPause(true);
    console.warn('[LC-NOTIF] pause applied');
    return 'pause';
  }
  if (action === ACTION_RESUME) {
    // Show the resumed state at once; starting the location service and waiting
    // for its first fix can take many seconds and must not leave "paused" on screen.
    setPauseAll(false);
    resuming = true;
    resumeFailed = false;
    try {
      await syncControlNotification();
      await waitForeground(8000);
      console.warn(`[LC-NOTIF] resume: app state ${AppState.currentState}`);
      await applyPause(false);
    } finally {
      resuming = false;
    }
    // Never claim a resume that did not start the service.
    if (isCaptureActive('location') && !(await actuallyRunning())) {
      resumeFailed = true;
      await applyPause(true);
      console.warn('[LC-NOTIF] resume FAILED: service did not start, back to paused');
    } else {
      console.warn('[LC-NOTIF] resume applied, service running');
    }
    await syncControlNotification();
    resumeFailed = false;
    return 'open';
  }
  return 'open'; // body tap or Open button: caller navigates
}

export { setPauseAll };
