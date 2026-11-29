import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Capture consent + toggle state. Every background capture source is gated
 * on BOTH a persisted UI consent/toggle here AND the OS permission; either
 * being off stops capture. pauseAll forces every source off while it is on.
 */

const KEY = 'lifecache.capture.v1';

export interface CaptureState {
  consentAsked: boolean;
  consentGiven: boolean;
  pauseAll: boolean;
  /** Increments on pause transitions, including a pause followed by a resume. */
  pauseGeneration: number;
  sources: {
    location: boolean;
    photos: boolean;
    calendar: boolean;
    /** Separate opt-in: read the text inside new photos/screenshots on this phone. Needs `photos` on as well. */
    photoText: boolean;
    /** Independent opt-ins, all disabled for existing and new installations. */
    voiceText: boolean;
    messages: boolean;
    appActivity: boolean;
  };
  /** Epoch ms when text reading was switched on. Only records captured after this are read. */
  photoTextSince?: number;
  /** Epoch ms of last photo library scan (watermark). */
  lastPhotoScan: number;
  /** Epoch ms of last calendar scan. */
  lastCalendarScan: number;
  /** Consecutive scans that returned zero events while calendar records exist (deletion needs two). */
  calendarEmptyStreak?: number;
  /** Activity collection never reaches before the most recent opt-in or resume. */
  appActivitySince: number;
  lastActivityScan: number;
  /** Changes on consent, activity-toggle and pause transitions to invalidate in-flight reads. */
  activityGeneration: number;
  /** SMS inbox collection begins only after opt-in or resume. */
  messagesSince: number;
  lastMessagesScan: number;
  messagesGeneration: number;
  /** Invalidates in-flight voice inference on pause, consent or switch changes. */
  voiceGeneration: number;
}

export const defaultCaptureState = (): CaptureState => ({
  consentAsked: false,
  consentGiven: false,
  pauseAll: false,
  pauseGeneration: 0,
  sources: { location: false, photos: false, calendar: false, photoText: false, voiceText: false, messages: false, appActivity: false },
  lastPhotoScan: 0,
  lastCalendarScan: 0,
  appActivitySince: 0,
  lastActivityScan: 0,
  activityGeneration: 0,
  messagesSince: 0,
  lastMessagesScan: 0,
  messagesGeneration: 0,
  voiceGeneration: 0,
});

type Listener = (s: CaptureState) => void;

let state: CaptureState = defaultCaptureState();
let loaded = false;
let persistQueue: Promise<void> = Promise.resolve();
const listeners = new Set<Listener>();

export async function loadCaptureState(): Promise<CaptureState> {
  try {
    await persistQueue;
    const raw = await AsyncStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<CaptureState>;
      const defaults = defaultCaptureState();
      state = { ...defaults, ...saved, sources: { ...defaults.sources, ...saved.sources } };
    }
  } catch {
    state = defaultCaptureState();
  }
  loaded = true;
  return state;
}

function persist() {
  const snapshot = JSON.stringify(state);
  // Preserve the order of rapid on/off and pause/resume transitions even if
  // storage completes writes out of order. A failed write must not block later ones.
  persistQueue = persistQueue.then(() => AsyncStorage.setItem(KEY, snapshot)).catch(() => {});
}

/** Wait for queued consent changes; useful to reconcile after rapid transitions. */
export const flushCaptureState = (): Promise<void> => persistQueue;

export function getCaptureState(): CaptureState {
  return state;
}

export function isLoaded(): boolean {
  return loaded;
}

export function subscribeCapture(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function update(next: Partial<CaptureState>) {
  state = { ...state, ...next, sources: { ...state.sources, ...(next.sources ?? {}) } };
  persist();
  for (const fn of [...listeners]) fn(state);
}

export const setConsent = (given: boolean) =>
  update({ consentAsked: true, consentGiven: given, ...(given ? {} : { sources: defaultCaptureState().sources, activityGeneration: state.activityGeneration + 1, messagesGeneration: state.messagesGeneration + 1, voiceGeneration: state.voiceGeneration + 1 }) });
export const setPauseAll = (v: boolean) => {
  if (v === state.pauseAll) return;
  const now = Date.now();
  update({ pauseAll: v, pauseGeneration: state.pauseGeneration + 1, activityGeneration: state.activityGeneration + 1, messagesGeneration: state.messagesGeneration + 1, voiceGeneration: state.voiceGeneration + 1,
    ...(!v && state.sources.appActivity ? { appActivitySince: now, lastActivityScan: now } : {}),
    ...(!v && state.sources.messages ? { messagesSince: now, lastMessagesScan: now } : {}) });
};
export const setSourceEnabled = (src: keyof CaptureState['sources'], v: boolean) => {
  const changed = state.sources[src] !== v;
  const now = Date.now();
  update({
    sources: { ...state.sources, [src]: v },
    ...(src === 'voiceText' && changed ? { voiceGeneration: state.voiceGeneration + 1 } : {}),
    ...(src === 'photoText' && v && !state.sources.photoText ? { photoTextSince: now } : {}),
    ...(src === 'appActivity' && changed ? {
      activityGeneration: state.activityGeneration + 1,
      ...(v ? { appActivitySince: now, lastActivityScan: now } : {}),
    } : {}),
    ...(src === 'messages' && changed ? {
      messagesGeneration: state.messagesGeneration + 1,
      ...(v ? { messagesSince: now, lastMessagesScan: now } : {}),
    } : {}),
  });
};
export const setLastPhotoScan = (ts: number) => update({ lastPhotoScan: ts });
export const setCalendarEmptyStreak = (n: number) => update({ calendarEmptyStreak: n });
export const setLastCalendarScan = (ts: number) => update({ lastCalendarScan: ts });
export const setLastActivityScan = (ts: number) => update({ lastActivityScan: ts });
export const initializeActivityWatermark = (ts: number) => update({
  appActivitySince: ts, lastActivityScan: ts, activityGeneration: state.activityGeneration + 1,
});
export const setLastMessagesScan = (ts: number) => update({ lastMessagesScan: ts });
export const initializeMessagesWatermark = (ts: number) => update({
  messagesSince: ts, lastMessagesScan: ts, messagesGeneration: state.messagesGeneration + 1,
});

/** Effective enablement: consent AND toggle AND not paused. */
export function isCaptureActive(src: keyof CaptureState['sources']): boolean {
  if (src === 'photoText' && !state.sources.photos) return false;
  return state.consentGiven && !state.pauseAll && state.sources[src];
}
