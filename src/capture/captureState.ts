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
}

export const defaultCaptureState = (): CaptureState => ({
  consentAsked: false,
  consentGiven: false,
  pauseAll: false,
  sources: { location: false, photos: false, calendar: false, photoText: false, voiceText: false, messages: false, appActivity: false },
  lastPhotoScan: 0,
  lastCalendarScan: 0,
});

type Listener = (s: CaptureState) => void;

let state: CaptureState = defaultCaptureState();
let loaded = false;
const listeners = new Set<Listener>();

export async function loadCaptureState(): Promise<CaptureState> {
  try {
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

async function persist() {
  await AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => {});
}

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
  update({ consentAsked: true, consentGiven: given, ...(given ? {} : { sources: defaultCaptureState().sources }) });
export const setPauseAll = (v: boolean) => update({ pauseAll: v });
export const setSourceEnabled = (src: keyof CaptureState['sources'], v: boolean) =>
  update({
    sources: { ...state.sources, [src]: v },
    ...(src === 'photoText' && v && !state.sources.photoText ? { photoTextSince: Date.now() } : {}),
  });
export const setLastPhotoScan = (ts: number) => update({ lastPhotoScan: ts });
export const setCalendarEmptyStreak = (n: number) => update({ calendarEmptyStreak: n });
export const setLastCalendarScan = (ts: number) => update({ lastCalendarScan: ts });

/** Effective enablement: consent AND toggle AND not paused. */
export function isCaptureActive(src: keyof CaptureState['sources']): boolean {
  if (src === 'photoText' && !state.sources.photos) return false;
  return state.consentGiven && !state.pauseAll && state.sources[src];
}
