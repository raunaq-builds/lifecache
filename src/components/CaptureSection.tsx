import React, { useEffect, useState } from 'react';
import { store } from '../store';
import { View, Text, StyleSheet, Pressable, Switch, Platform } from 'react-native';
import { theme } from '../theme';
import { Card, SectionLabel, Badge } from './ui';
import {
  CaptureState,
  getCaptureState,
  subscribeCapture,
  setConsent,
  setPauseAll,
  setSourceEnabled,
} from '../capture/captureState';
import {
  hasLocationPermission,
  requestLocationPermission,
  isLocationCaptureRunning,
  reconcileLocationCapture,
} from '../capture/locationCapture';
import { isGivenUpTextRead, retryPatch } from '../capture/photoText';
import { scanNewPhotos, readPendingPhotoText, importEarlierPhotos, reconcilePhotoScan, getBackgroundScanStatus, BackgroundScanStatus } from '../capture/photoScan';
import { scanCalendar } from '../capture/calendarScan';
import { hasActivityAccess, openActivitySettings, reconcileActivityScan, scanAppActivity } from '../capture/activityScan';
import { hasSmsAccess, reconcileSmsScan, requestSmsAccess, scanSmsInbox } from '../capture/messagesScan';
import { deleteVoiceModel, downloadVoiceModel, voiceModelReady } from '../capture/voiceTranscription';
import { setupNotificationControl, syncControlNotification } from '../capture/notificationControl';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as Notifications from 'expo-notifications';

/**
 * Capture dashboard: consent, pause-all, per-source controls, honest status.
 * Every control reconciles actual OS task state; the status line reflects
 * whether the location service is really running, not just the toggle.
 */
export function CaptureSection() {
  const [state, setState] = useState<CaptureState>(getCaptureState());
  const [locPerm, setLocPerm] = useState(false);
  const [photoPerm, setPhotoPerm] = useState(false);
  const [calPerm, setCalPerm] = useState(false);
  const [activityPerm, setActivityPerm] = useState(false);
  const [smsPerm, setSmsPerm] = useState(false);
  const [locRunning, setLocRunning] = useState(false);
  const lastRunLogged = React.useRef<boolean | null>(null);
  const [scanMsg, setScanMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceProgress, setVoiceProgress] = useState(0);
  const [bgStatus, setBgStatus] = useState<BackgroundScanStatus | null>(null);
  const [lastFix, setLastFix] = useState<number | null>(null);

  useEffect(() => {
    const calc = () => {
      let m: number | null = null;
      for (const s of store.all) {
        if (s.type === 'location' && s.source === 'sensor' && (m === null || s.timestamp > m)) m = s.timestamp;
      }
      setLastFix(m);
    };
    calc();
    const un = store.subscribe(calc);
    return () => {
      un();
    };
  }, []);

  const refreshPerms = async () => {
    setLocPerm(await hasLocationPermission().catch(() => false));
    const run = await isLocationCaptureRunning().catch(() => false);
    if (run !== lastRunLogged.current) {
      lastRunLogged.current = run;
      console.warn(`[LC-UI] location task running=${run} pauseAll=${getCaptureState().pauseAll}`);
    }
    setLocRunning(run);
    const mp = await MediaLibrary.getPermissionsAsync().catch(() => null);
    setPhotoPerm(!!mp?.granted);
    setBgStatus(await getBackgroundScanStatus());
    let cp: { granted?: boolean } | null = null;
    try {
      const Calendar = require('expo-calendar/legacy') as typeof import('expo-calendar/legacy');
      cp = await Calendar.getCalendarPermissionsAsync().catch(() => null);
    } catch {
      cp = null; // calendar module not in this build
    }
    setCalPerm(!!cp?.granted);
    setActivityPerm(await hasActivityAccess().catch(() => false));
    setSmsPerm(await hasSmsAccess().catch(() => false));
  };

  useEffect(() => {
    if (Platform.OS === 'web') return;
    void voiceModelReady().then(setVoiceReady).catch(() => setVoiceReady(false));
    const un = subscribeCapture((s) => {
      setState(s);
      refreshPerms();
    });
    void Promise.resolve().then(refreshPerms);
    const t = setInterval(refreshPerms, 5000); // status reflects OS truth
    return () => {
      un();
      clearInterval(t);
    };
  }, []);

  if (Platform.OS === 'web') return null;

  const applyPause = async (v: boolean) => {
    setPauseAll(v);
    await reconcileLocationCapture();
    await reconcilePhotoScan();
    await reconcileActivityScan().catch(() => {});
    await reconcileSmsScan().catch(() => {});
    await syncControlNotification();
  };

  const giveConsent = async () => {
    await setupNotificationControl();
    await Notifications.requestPermissionsAsync().catch(() => null);
    setConsent(true);
    await syncControlNotification();
  };

  const toggleLocation = async (v: boolean) => {
    setBusy(true);
    try {
      if (v) {
        const ok = await requestLocationPermission();
        if (!ok) {
          setScanMsg('Location permission not granted (needs "Allow all the time" for background). Capture stays off.');
          setSourceEnabled('location', false);
          return;
        }
        setSourceEnabled('location', true);
      } else {
        setSourceEnabled('location', false);
      }
      await reconcileLocationCapture();
    } finally {
      setBusy(false);
      refreshPerms();
    }
  };

  const toggleCalendar = async (v: boolean) => {
    setBusy(true);
    try {
      if (v) {
        let Calendar: typeof import('expo-calendar/legacy');
        try {
          Calendar = require('expo-calendar/legacy');
        } catch {
          setScanMsg('Calendar import is not available in this build.');
          setSourceEnabled('calendar', false);
          return;
        }
        const p = await Calendar.requestCalendarPermissionsAsync();
        if (!p.granted) {
          setScanMsg('Calendar permission not granted. Calendar import stays off.');
          setSourceEnabled('calendar', false);
          return;
        }
        setSourceEnabled('calendar', true);
        const r = await scanCalendar();
        setScanMsg(r.scanned ? `Calendar: ${r.added} entr${r.added === 1 ? 'y' : 'ies'} from the last 30 days imported.` : 'Calendar scan did not run.');
      } else {
        setSourceEnabled('calendar', false);
      }
    } catch (e) {
      const why = String((e as { message?: string } | null)?.message ?? e).slice(0, 140);
      console.warn(`[LC-CAL] import failed: ${why}`);
      setScanMsg(`Calendar import failed (${why}). Nothing was changed.`);
      setSourceEnabled('calendar', false);
    } finally {
      setBusy(false);
    }
  };

  const toggleActivity = async (v: boolean) => {
    setBusy(true);
    try {
      if (v && !(await hasActivityAccess())) {
        setScanMsg('Grant Usage Access in Android settings, then return and turn App activity on.');
        await openActivitySettings();
        return;
      }
      setSourceEnabled('appActivity', v);
      await reconcileActivityScan();
      await syncControlNotification();
      if (v) {
        const result = await scanAppActivity();
        setScanMsg(result.scanned ? 'App activity capture starts from now.' : 'App activity is enabled; a scan could not run yet.');
      }
    } catch {
      if (v) {
        setSourceEnabled('appActivity', false);
        await reconcileActivityScan().catch(() => {});
      }
      await syncControlNotification();
      setScanMsg('App activity capture could not be started. Check Usage Access and try again.');
    } finally {
      setBusy(false);
      void refreshPerms();
    }
  };

  const toggleSms = async (v: boolean) => {
    setBusy(true);
    try {
      if (v && !(await requestSmsAccess())) {
        setScanMsg('SMS permission was not granted. SMS capture stays off.');
        return;
      }
      setSourceEnabled('messages', v);
      await reconcileSmsScan();
      await syncControlNotification();
      if (v) {
        const result = await scanSmsInbox();
        setScanMsg(result.scanned ? 'SMS inbox capture starts from now.' : 'SMS capture is enabled; a scan could not run yet.');
      }
    } catch {
      if (v) {
        setSourceEnabled('messages', false);
        await reconcileSmsScan().catch(() => {});
      }
      await syncControlNotification();
      setScanMsg('SMS capture could not be started. Check permission and try again.');
    } finally {
      setBusy(false);
      void refreshPerms();
    }
  };

  const togglePhotos = async (v: boolean) => {
    setBusy(true);
    try {
      if (v) {
        const p = await MediaLibrary.requestPermissionsAsync();
        if (!p.granted) {
          setScanMsg('Photo library permission not granted. Scan stays off.');
          setSourceEnabled('photos', false);
          return;
        }
        setSourceEnabled('photos', true);
        const r = await scanNewPhotos();
        setScanMsg(r.scanned ? 'Photo capture is on. It starts from now: photos already in your library are not imported unless you choose "Import earlier photos".' : 'Scan did not run.');
      } else {
        setSourceEnabled('photos', false);
      }
      await reconcilePhotoScan();
      await syncControlNotification();
    } finally {
      setBusy(false);
      refreshPerms();
    }
  };

  const importEarlier = async () => {
    setBusy(true);
    try {
      const r = await importEarlierPhotos();
      setScanMsg(
        r.scanned
          ? `Imported ${r.added} earlier photo${r.added === 1 ? '' : 's'} (newest 60 already in your library, name, time and GPS only).`
          : r.reason === 'no-permission'
            ? 'No photo permission.'
            : 'Photo capture is off.',
      );
    } finally {
      setBusy(false);
    }
  };

  const retryText = async () => {
    setBusy(true);
    try {
      const failed = store.all.filter(isGivenUpTextRead);
      for (const f of failed) await store.update(f.id, retryPatch());
      const n = await readPendingPhotoText();
      setScanMsg(failed.length ? `Retrying ${failed.length} picture${failed.length === 1 ? '' : 's'}; tried ${n} now.` : 'No pictures are waiting for a text retry.');
    } finally {
      setBusy(false);
    }
  };

  const scanNow = async () => {
    setBusy(true);
    const r = await scanNewPhotos();
    setScanMsg(
      r.scanned
        ? `Scan done: ${r.added} new photo${r.added === 1 ? '' : 's'} since last scan.`
        : r.reason === 'no-permission'
          ? 'No photo permission.'
          : 'Photo scan is off.',
    );
    setBusy(false);
  };

  // RECORDING only when a real fix has been saved. A started service alone is
  // not capture: the OS may deliver nothing (no signal, battery saver).
  const locStatus = !state.sources.location
    ? 'OFF'
    : locRunning
      ? lastFix
        ? 'RECORDING'
        : 'STARTED, NO FIX YET'
      : state.pauseAll
        ? 'PAUSED'
        : 'NOT RUNNING';
  const locDetail = lastFix
    ? `Last saved fix: ${new Date(lastFix).toLocaleString()}`
    : 'No location fix saved yet.';

  return (
    <View>
      <SectionLabel>Background capture</SectionLabel>
      <Card>
        {!state.consentGiven ? (
          <>
            <Text style={styles.body}>
              LifeCache can keep recording in the background while the app is minimized or the screen
              is locked. Before anything records, you pick the sources below. A persistent
              notification shows what is recording, with Pause / Resume / Open controls. Pause-all
              stops capture for real, and you can delete any record anytime.
            </Text>
            <Text style={styles.body}>
              Honest limits: Android battery savers (especially on some phone brands) can stop
              background work; when that happens the status here and in the notification shows it.
              Location updates arrive about every few minutes or ~100 m moved, on the OS schedule. Location uses GPS (high accuracy), which uses more battery than low-power location; turn Location off or Pause to stop it.
            </Text>
            <Pressable style={styles.btn} onPress={giveConsent}>
              <Text style={styles.btnText}>I understand — set up capture controls</Text>
            </Pressable>
          </>
        ) : (
          <>
            <View style={styles.row}>
              <Text style={styles.name}>Pause all capture</Text>
              <Switch
                accessibilityLabel="Pause all capture"
                accessibilityState={{ checked: state.pauseAll }}
                value={state.pauseAll}
                onValueChange={applyPause}
              />
            </View>

            <View style={styles.divider} />

            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>Location</Text>
                <Text style={styles.meta}>
                  Records where you were, in the background. Needs system &quot;Allow all the time&quot;.
                  Status: {locStatus}. {locDetail}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <Badge
                  label={locStatus}
                  color={locStatus === 'RECORDING' && !state.pauseAll ? theme.evidence : theme.inferred}
                  filled={locStatus === 'RECORDING' && !state.pauseAll}
                />
                <Switch
                  accessibilityLabel="Location capture"
                  accessibilityState={{ checked: state.sources.location }}
                  value={state.sources.location}
                  disabled={busy || state.pauseAll}
                  onValueChange={toggleLocation}
                />
              </View>
            </View>
            {!locPerm && state.sources.location ? (
              <Text style={styles.warn}>System permission missing — open settings to grant it.</Text>
            ) : null}

            <View style={styles.divider} />

            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>New photos</Text>
                <Text style={styles.meta}>
                  Imports new photos and screenshots since the last scan (name, time, GPS if the photo has it).
                  Pictures are not analysed unless you also turn on the separate text-reading switch below. Images stay in your library; only the record appears here. Capture starts from the moment you turn it on; photos already in your library are not touched unless you choose to import earlier ones. Scans on app open and
                  in the background when the OS allows it.
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <Badge
                  label={state.sources.photos ? (state.pauseAll ? 'PAUSED' : 'ON') : 'OFF'}
                  color={state.sources.photos && !state.pauseAll ? theme.evidence : theme.inferred}
                  filled={state.sources.photos && !state.pauseAll}
                />
                <Switch
                  accessibilityLabel="New photos capture"
                  accessibilityState={{ checked: state.sources.photos }}
                  value={state.sources.photos}
                  disabled={busy || state.pauseAll}
                  onValueChange={togglePhotos}
                />
              </View>
            </View>
            {state.sources.photos ? (
              <Pressable style={[styles.btn, styles.btnGhost]} onPress={scanNow} disabled={busy || state.pauseAll}>
                <Text style={[styles.btnText, styles.btnGhostText]}>Scan now</Text>
              </Pressable>
            ) : null}
            {state.sources.photos ? (
              <Pressable style={[styles.btn, styles.btnGhost]} onPress={importEarlier} disabled={busy || state.pauseAll} accessibilityLabel="Import earlier photos">
                <Text style={[styles.btnText, styles.btnGhostText]}>Import earlier photos (newest 60, optional)</Text>
              </Pressable>
            ) : null}
            {state.sources.photos ? (
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.name}>Read text in new photos (optional)</Text>
                  <Text style={styles.meta}>
                    Reads the words in new photos and screenshots on this phone only; nothing is uploaded. Only exact quoted text is kept (amounts, dates, times) and it can be misread. What it means is never claimed. Off by default. Only photos captured after you turn this on are read, a few at a time, and anything not read yet is retried later.
                  </Text>
                </View>
                <Switch
                  accessibilityLabel="Read text in new photos"
                  accessibilityState={{ checked: state.sources.photoText }}
                  value={state.sources.photoText}
                  disabled={busy || state.pauseAll}
                  onValueChange={(v) => { setSourceEnabled('photoText', v); if (v) void readPendingPhotoText(); }}
                />
              </View>
            ) : null}
            {state.sources.photos && state.sources.photoText ? (
              <Pressable style={[styles.btn, styles.btnGhost]} onPress={retryText} disabled={busy || state.pauseAll} accessibilityLabel="Retry reading text">
                <Text style={[styles.btnText, styles.btnGhostText]}>Retry reading text</Text>
              </Pressable>
            ) : null}
            {!photoPerm && state.sources.photos ? (
              <Text style={styles.warn}>System permission missing — photo scan cannot run. Open settings to grant it.</Text>
            ) : null}
            {state.sources.photos && !state.pauseAll ? (
              <Text style={styles.meta} accessibilityLabel="Background scan status">
                Background scan: {bgStatus ? bgStatus.detail : 'checking…'}
              </Text>
            ) : null}
            {state.lastPhotoScan ? (
              <Text style={styles.meta}>
                Last scan: {new Date(state.lastPhotoScan).toLocaleString('en-IN')}
              </Text>
            ) : null}

            <View style={styles.divider} />

            <View style={styles.row}>
              <View style={{ flex: 1 }}>
                <Text style={styles.name}>Calendar</Text>
                <Text style={styles.meta}>
                  Reads entries from your phone calendar for the last 30 days (title, time, place text).
                  LifeCache only reads: it never creates, edits or deletes calendar entries, and notes and guest lists are not read. (Android asks for read and write access in one prompt because of the calendar library; the app uses only the read calls.)
                  Imports again on app open.
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 6 }}>
                <Badge
                  label={state.sources.calendar ? (state.pauseAll ? 'PAUSED' : 'ON') : 'OFF'}
                  color={state.sources.calendar && !state.pauseAll ? theme.evidence : theme.inferred}
                  filled={state.sources.calendar && !state.pauseAll}
                />
                <Switch
                  accessibilityLabel="Calendar import"
                  accessibilityState={{ checked: state.sources.calendar }}
                  value={state.sources.calendar}
                  disabled={busy || state.pauseAll}
                  onValueChange={toggleCalendar}
                />
              </View>
            </View>
            {!calPerm && state.sources.calendar ? (
              <Text style={styles.warn}>System permission missing — calendar import cannot run. Open settings to grant it.</Text>
            ) : null}
            {state.lastCalendarScan ? (
              <Text style={styles.meta}>
                Last calendar scan: {new Date(state.lastCalendarScan).toLocaleString('en-IN')}
              </Text>
            ) : null}
            {Platform.OS === 'android' ? (
              <>
                <View style={styles.divider} />
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>Voice-note transcription</Text>
                    <Text style={styles.meta}>Optional on-device AI transcription for notes up to five minutes. The result is a guess and can be wrong; it is kept separately from the recording. Requires a 78 MB speech model. New notes are processed after saving while enabled; existing notes can be retried from their details. Pausing stops or discards in-flight results.</Text>
                  </View>
                  <Switch accessibilityLabel="Voice transcription" accessibilityState={{ checked: state.sources.voiceText }} value={state.sources.voiceText} disabled={busy || state.pauseAll} onValueChange={(v) => setSourceEnabled('voiceText', v)} />
                </View>
                <Pressable style={[styles.btn, styles.btnGhost]} disabled={voiceBusy} onPress={() => {
                  setVoiceBusy(true);
                  const operation = voiceReady ? deleteVoiceModel() : downloadVoiceModel(setVoiceProgress);
                  void operation.then(() => voiceModelReady()).then(setVoiceReady).catch(() => setScanMsg('Speech model operation failed. Check storage and connection, then try again.')).finally(() => setVoiceBusy(false));
                }} accessibilityLabel={voiceReady ? 'Delete speech model' : 'Download speech model'}>
                  <Text style={[styles.btnText, styles.btnGhostText]}>{voiceBusy ? `Preparing speech model ${Math.round(voiceProgress * 100)}%` : voiceReady ? 'Delete speech model' : 'Download speech model (78 MB)'}</Text>
                </Pressable>
                <View style={styles.divider} />
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>Received SMS</Text>
                    <Text style={styles.meta}>
                      With SMS permission, saves the sender, message text and receipt time from new SMS inbox records on this device. It does not read outgoing SMS, MMS or chat-app messages. Starts when you enable it; pausing skips the paused period. Android may delay some messages or background scans, and messages delayed across a pause can be missed.
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel="Received SMS capture"
                    accessibilityState={{ checked: state.sources.messages }}
                    value={state.sources.messages}
                    disabled={busy || state.pauseAll}
                    onValueChange={toggleSms}
                  />
                </View>
                {!smsPerm && state.sources.messages ? <Text style={styles.warn}>SMS permission is missing; SMS capture cannot run.</Text> : null}
                <View style={styles.divider} />
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name}>App activity</Text>
                    <Text style={styles.meta}>
                      Records when Android reports an app moving to the foreground, starting when you enable this switch. It stores the app package and time, not what you did inside the app. Requires Usage Access. Scans on app open and in the background when Android allows; Android only retains events for a few days. Pausing skips the paused period.
                    </Text>
                  </View>
                  <Switch
                    accessibilityLabel="App activity capture"
                    accessibilityState={{ checked: state.sources.appActivity }}
                    value={state.sources.appActivity}
                    disabled={busy || state.pauseAll}
                    onValueChange={toggleActivity}
                  />
                </View>
                {!activityPerm ? <Text style={styles.warn}>Usage Access is not granted; app activity cannot be read.</Text> : null}
                <Pressable style={[styles.btn, styles.btnGhost]} onPress={() => { void openActivitySettings().catch(() => setScanMsg('Usage Access settings are unavailable.')); }} disabled={busy} accessibilityLabel="Open Usage Access settings">
                  <Text style={[styles.btnText, styles.btnGhostText]}>Open Usage Access settings</Text>
                </Pressable>
                {state.sources.appActivity && !state.pauseAll ? (
                  <Text style={styles.meta}>Background scans are best-effort and may be delayed or stopped by Android.</Text>
                ) : null}
              </>
            ) : null}
            {scanMsg ? <Text style={styles.msg}>{scanMsg}</Text> : null}

            <Text style={styles.honesty}>
              Captured records are labeled source &quot;sensor&quot;. Background operation is best-effort: the
              OS or battery savers can stop it, and the status above says so instead of pretending.
              Auto-restart after reboot is attempted but depends on the phone brand.
            </Text>
          </>
        )}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  name: { color: theme.text, fontSize: 14, fontWeight: '800' },
  meta: { color: theme.textDim, fontSize: 12, lineHeight: 17, marginTop: 4 },
  body: { color: theme.textDim, fontSize: 13, lineHeight: 19, marginBottom: 10 },
  warn: { color: '#FCA5A5', fontSize: 12, marginTop: 6 },
  msg: { color: theme.textDim, fontSize: 12, marginTop: 8, lineHeight: 17 },
  divider: { height: 1, backgroundColor: theme.borderSoft, marginVertical: 12 },
  btn: {
    backgroundColor: theme.accent,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignSelf: 'flex-start',
    marginTop: 6,
  },
  btnText: { color: '#071018', fontSize: 12, fontWeight: '800' },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: theme.border },
  btnGhostText: { color: theme.textDim },
  honesty: { color: theme.textFaint, fontSize: 11, lineHeight: 16, marginTop: 12, fontStyle: 'italic' },
});
