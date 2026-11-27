/**
 * Consent-based background location capture.
 *
 * Transparency contract (user-facing):
 * - Starts ONLY after in-app consent + the OS "Allow all the time" grant.
 * - While it runs, Android requires a persistent foreground-service
 *   notification; that notification is the visible recording indicator and
 *   carries Pause / Resume / Open controls (see notificationControl.ts).
 * - Pause-all and the location toggle both stop the task for real
 *   (stopLocationUpdatesAsync), not just hide UI.
 * - OS scheduling is best-effort: OEM battery savers can kill the service;
 *   the app never claims otherwise. Records are labeled source 'sensor'.
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { store } from '../store';
import { getCaptureState, isCaptureActive, isLoaded, loadCaptureState } from './captureState';
import { syncControlNotification } from './notificationControl';

export const LOCATION_TASK = 'lifecache-location-updates';

// TaskManager tasks must be defined at module scope so the headless
// background runtime registers them before events arrive.
let lastSaved: { t: number; lat: number; lon: number } | null = null;

function nearDuplicate(t: number, lat: number, lon: number): boolean {
  const near = (a: { t: number; lat: number; lon: number } | null) => {
    if (!a) return false;
    const dLat = (a.lat - lat) * 111000;
    const dLon = (a.lon - lon) * 111000 * Math.cos((lat * Math.PI) / 180);
    return Math.abs(a.t - t) < 120000 && Math.hypot(dLat, dLon) < 30;
  };
  if (near(lastSaved)) return true;
  for (const s of store.all) {
    if (s.type === 'location' && s.source === 'sensor' && s.lat != null && s.lon != null && near({ t: s.timestamp, lat: s.lat, lon: s.lon })) return true;
  }
  return false;
}

async function saveLocation(loc: Location.LocationObject): Promise<boolean> {
  try {
    const ts = Math.round(loc.timestamp ?? Date.now());
    if (nearDuplicate(ts, loc.coords.latitude, loc.coords.longitude)) {
      console.warn('[LC-LOC] duplicate of a fix saved within 2 min / 30 m: not saved again');
      return true;
    }
    lastSaved = { t: ts, lat: loc.coords.latitude, lon: loc.coords.longitude };
    await store.add({
      type: 'location',
      timestamp: Math.round(loc.timestamp ?? Date.now()),
      title: 'Location update',
      detail: `${loc.coords.latitude.toFixed(5)}, ${loc.coords.longitude.toFixed(5)}${loc.coords.accuracy ? ` (±${Math.round(loc.coords.accuracy)}m)` : ''}`,
      lat: loc.coords.latitude,
      lon: loc.coords.longitude,
      source: 'sensor',
      confidence: 0.9,
    });
    console.warn(`[LC-LOC] saved lat=${loc.coords.latitude} lon=${loc.coords.longitude}`);
    return true;
  } catch (e) {
    console.warn(`[LC-LOC] save failed: ${String((e as Error)?.message)}`);
    return false;
  }
}

TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  // [LC-LOC] lines separate scheduler delivery, consent gate and save result.
  console.warn(`[LC-LOC] task fired error=${error ? String((error as unknown as { message?: string }).message) : 'none'}`);
  if (error) return;
  // Headless safety: when the OS starts the process to deliver updates (app
  // killed, boot restart), no React effect has ever run, so persisted consent
  // and records exist on disk only. Load BOTH before any gate check or write:
  // gating on the in-memory defaults would silently drop every fix, and
  // writing to an unloaded store would clobber the user's records.
  if (!isLoaded()) await loadCaptureState();
  if (!store.isReady) await store.load(() => []); // never seed demo data headless
  // Consent/pause is re-checked on every event: a task event can land just
  // after the user paused, and it must not write.
  const active = isCaptureActive('location');
  const { locations } = (data ?? {}) as { locations?: Location.LocationObject[] };
  console.warn(`[LC-LOC] events=${locations?.length ?? 0} captureActive=${active}`);
  if (!active) return;
  // Save EVERY fix in the delivery: Android batches multiple fixes into one
  // task event, and dropping all but the first silently loses movement.
  let savedAny = false;
  for (const loc of locations ?? []) {
    if (await saveLocation(loc)) savedAny = true;
  }
  if (savedAny) await syncControlNotification();
});

export async function hasLocationPermission(): Promise<boolean> {
  const fg = await Location.getForegroundPermissionsAsync();
  const bg = await Location.getBackgroundPermissionsAsync();
  return fg.granted && bg.granted;
}

/**
 * Ask for foreground then background ("all the time") permission. The UI
 * consent sheet runs BEFORE this; this only triggers system dialogs.
 * Returns true only when background access is granted.
 */
export async function requestLocationPermission(): Promise<boolean> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return false;
  const bg = await Location.requestBackgroundPermissionsAsync();
  return bg.granted;
}

export async function isLocationCaptureRunning(): Promise<boolean> {
  try {
    return await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    return false;
  }
}

export async function startLocationCapture(): Promise<boolean> {
  if (!isCaptureActive('location')) return false;
  if (!(await hasLocationPermission())) return false;
  try { await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    // High uses GPS where available; Balanced relies on network/wifi fixes
    // and delivered nothing on a device without them. Costs more battery.
    accuracy: Location.Accuracy.High,
    // Best-effort cadence, tuned for battery. Not a guarantee: the OS may
    // deliver more or less often, and OEM killers can stop the service.
    timeInterval: 5 * 60 * 1000,
    distanceInterval: 100,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'LifeCache capture',
      notificationBody: 'Location capture started (best effort)',
      notificationColor: '#6EE7B7',
    },
  }); } catch (e) {
    const er = e as { message?: string; code?: string; cause?: unknown };
    console.warn(`[LC-LOC] start rejected: code=${er?.code} msg=${er?.message} cause=${String(er?.cause)}`);
    throw e;
  }
  await syncControlNotification();
  // First fix right after the user turns capture on: records one position now
  // instead of waiting for the OS schedule, and logs whether the provider
  // answers at all ([LC-LOC] lines separate provider, delivery and save).
  void (async () => {
    try {
      const perms = await Location.getForegroundPermissionsAsync();
      console.warn(`[LC-LOC] started; fg=${perms.granted} bg=${(await Location.getBackgroundPermissionsAsync()).granted} hasStarted=${await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)}`);
      console.warn(`[LC-LOC] providers ${JSON.stringify(await Location.getProviderStatusAsync())}`);
      const fix = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false }),
        new Promise<null>((res) => setTimeout(() => res(null), 20000)),
      ]);
      if (!fix) {
        console.warn('[LC-LOC] first fix: provider returned nothing in 20s');
        return;
      }
      console.warn(`[LC-LOC] first fix ok lat=${fix.coords.latitude} lon=${fix.coords.longitude}`);
      if (isCaptureActive('location') && (await saveLocation(fix))) await syncControlNotification();
    } catch (e) {
      console.warn(`[LC-LOC] first fix failed: ${String((e as Error)?.message)}`);
    }
  })();
  return true;
}

export async function stopLocationCapture(): Promise<void> {
  const running = await isLocationCaptureRunning();
  if (running) {
    try {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    } catch {
      // already stopped
    }
  }
  await syncControlNotification();
}

/** Call after any consent/toggle/pause change: state -> actual task. */
export async function reconcileLocationCapture(): Promise<void> {
  const shouldRun = isCaptureActive('location');
  const running = await isLocationCaptureRunning();
  if (shouldRun && !running) await startLocationCapture();
  if (!shouldRun && running) await stopLocationCapture();
  await syncControlNotification();
}
