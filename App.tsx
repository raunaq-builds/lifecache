import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Dimensions,
  View,
  Text,
  StyleSheet,
  Pressable,
  Modal,
  Platform,
  StatusBar,
  Image,
  ScrollView,
  AppState,
} from 'react-native';
import { playAttachment, openAttachment } from './src/attachments';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { theme } from './src/theme';
import { store } from './src/store';
import { demoSignals } from './src/data/demoSeed';
import { Signal, SIGNAL_META } from './src/types';
import { TimelineScreen } from './src/screens/TimelineScreen';
import { RecapScreen } from './src/screens/RecapScreen';
import { AskScreen } from './src/screens/AskScreen';
import { AddScreen } from './src/screens/AddScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { SignalRow } from './src/components/SignalRow';
import { fmtDateLabel } from './src/engine/recap';
import { AiFirstLaunch } from './src/components/AiFirstLaunch';
import * as Notifications from 'expo-notifications';
import { loadCaptureState, setPauseAll } from './src/capture/captureState';
import { reconcileLocationCapture } from './src/capture/locationCapture';
import { reconcilePhotoScan, scanNewPhotos } from './src/capture/photoScan';
import { scanCalendar } from './src/capture/calendarScan';
import { reconcileActivityScan, scanAppActivity } from './src/capture/activityScan';
import { reconcileSmsScan, scanSmsInbox } from './src/capture/messagesScan';
import { cleanupVoiceTemporaryFiles, transcribeVoice } from './src/capture/voiceTranscription';
import { setupNotificationControl, handleControlResponse, syncControlNotification } from './src/capture/notificationControl';

type Tab = 'timeline' | 'recap' | 'ask' | 'add' | 'settings';

const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'timeline', label: 'Timeline', icon: '☰' },
  { key: 'recap', label: 'Recap', icon: '◐' },
  { key: 'ask', label: 'Ask', icon: '✦' },
  { key: 'add', label: 'Add', icon: '＋' },
  { key: 'settings', label: 'Data', icon: '⚙' },
];

const initialTab = (): Tab => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const base = window.location.hash.split('?')[0];
    const hit = TABS.find((t) => base === `#${t.key}`);
    if (hit) return hit.key;
  }
  return 'timeline';
};

export default function App() {
  const version = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [tab, setTab] = useState<Tab>(initialTab);
  const [selected, setSelected] = useState<Signal | null>(null);
  const [editing, setEditing] = useState<Signal | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [voiceMessage, setVoiceMessage] = useState('');

  const selectSignal = (signal: Signal | null) => {
    setPlaying(false);
    setVoiceMessage('');
    setSelected(signal);
  };

  useEffect(() => {
    store.load(demoSignals).then(() => setLoaded(true));
    void cleanupVoiceTemporaryFiles();
  }, []);

  // Background capture bootstrap (native only): restore consent state,
  // register the control notification + action handler, reconcile actual
  // OS task state, and run the opt-in photo scan on app open.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    let sub: Notifications.Subscription | undefined;
    let foregroundSub: { remove(): void } | undefined;
    (async () => {
      await loadCaptureState();
      await setupNotificationControl();
      const applyPause = async (v: boolean) => {
        setPauseAll(v);
        try {
          await reconcileLocationCapture();
          console.warn(`[LC-NOTIF] applyPause(${v}) location reconciled`);
        } catch (e) {
          console.warn(`[LC-NOTIF] applyPause(${v}) location reconcile threw: ${String((e as Error)?.message)}`);
        }
        try {
          await reconcilePhotoScan();
          console.warn(`[LC-NOTIF] applyPause(${v}) photo reconciled`);
        } catch (e) {
          console.warn(`[LC-NOTIF] applyPause(${v}) photo reconcile threw: ${String((e as Error)?.message)}`);
        }
        await reconcileActivityScan().catch(() => {});
        await reconcileSmsScan().catch(() => {});
      };
      sub = Notifications.addNotificationResponseReceivedListener((res) => {
        handleControlResponse(res, applyPause).then((action) => {
          if (action === 'open') setTab('settings');
        });
      });
      foregroundSub = AppState.addEventListener('change', (next) => {
        if (next !== 'active') return;
        void (async () => {
          await reconcileActivityScan().catch(() => {});
          await reconcileSmsScan().catch(() => {});
          await scanAppActivity().catch(() => null);
          await scanSmsInbox().catch(() => null);
          await syncControlNotification();
        })().catch(() => {});
      });
      await reconcileLocationCapture();
      await reconcilePhotoScan();
      await reconcileActivityScan().catch(() => {});
      await reconcileSmsScan().catch(() => {});
      await syncControlNotification();
      await scanNewPhotos(); // no-op unless the user turned photo scan on
      await scanCalendar().catch(() => null); // no-op unless the user turned calendar on
      await scanAppActivity().catch(() => null); // no-op unless explicitly enabled
      await scanSmsInbox().catch(() => null); // no-op unless explicitly enabled
    })();
    return () => { sub?.remove(); foregroundSub?.remove(); };
  }, []);

  const signals = store.all;
  const isDemo = useMemo(
    () => signals.length > 0 && signals.every((s) => s.id.startsWith('demo-')),
    [version],
  );

  const openEdit = (s: Signal) => {
    selectSignal(null);
    if (s.source === 'inferred') return; // inferred rows are generated, not editable
    setEditing(s);
    setTab('add');
  };

  const body = () => {
    if (!loaded) {
      return (
        <View style={styles.loading}>
          <Text style={styles.loadingMark}>✦</Text>
          <Text style={styles.loadingText}>Loading your cache…</Text>
        </View>
      );
    }
    switch (tab) {
      case 'timeline':
        return <TimelineScreen signals={signals} onSelectSignal={selectSignal} isDemo={isDemo} />;
      case 'recap':
        return <RecapScreen signals={signals} onSelectSignal={selectSignal} />;
      case 'ask':
        return <AskScreen signals={signals} onSelectSignal={selectSignal} />;
      case 'add':
        return (
          <AddScreen
            editing={editing}
            onDone={() => {
              setEditing(null);
              setTab('timeline');
            }}
          />
        );
      case 'settings':
        return <SettingsScreen signals={signals} onDataChange={() => setEditing(null)} />;
    }
  };

  return (
    <SafeAreaProvider>
      <View style={styles.root}>
        <StatusBar barStyle="light-content" />
        <AiFirstLaunch />
        <SafeAreaView style={styles.safe} edges={['top','bottom']}>
          <View style={styles.frame}>
            <LinearGradient
              colors={['#17131F', '#100E16']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.header}
            >
              <View style={styles.headerRow}>
                <Text style={styles.wordmark}>lifecache</Text>
                <View style={styles.onDevicePill}>
                  <View style={styles.onDeviceDot} />
                  <Text style={styles.onDeviceText}>on-device</Text>
                </View>
              </View>
            </LinearGradient>

            <View style={styles.body}>{store.hadReadFailure || store.hadPersistFailure ? (
              <View style={styles.saveWarn} accessibilityRole="alert">
                <Text style={styles.saveWarnText}>
                  {store.hadReadFailure
                    ? 'Your saved records could not be read. A backup copy of them was kept on this phone. Anything you add now will NOT be saved after you close the app.'
                    : 'The phone could not save your latest records. They are visible now but may be lost when you close the app. Free up storage and try again.'}
                </Text>
                {!store.hadReadFailure ? (
                  <Pressable
                    onPress={() => { store.retrySave(); }}
                    accessibilityRole="button"
                    accessibilityLabel="Try saving again"
                    style={{ marginTop: 10, alignSelf: 'flex-start', paddingVertical: 8, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: '#ff9b9b' }}
                  >
                    <Text style={styles.saveWarnText}>Try saving again</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            {body()}</View>

            <View style={styles.tabbar}>
              {TABS.map((t) => {
                const active = tab === t.key;
                return (
                  <Pressable
                    key={t.key}
                    style={[styles.tab, active && styles.tabActive]}
                    onPress={() => {
                      if (t.key !== 'add') setEditing(null);
                      setTab(t.key);
                    }}
                  >
                    <Text style={[styles.tabIcon, active && styles.tabIconActive]}>
                      {t.icon}
                    </Text>
                    <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>
                      {t.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </SafeAreaView>

        <Modal
          visible={!!selected}
          transparent
          animationType="slide"
          onRequestClose={() => selectSignal(null)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => selectSignal(null)}>
            <SafeAreaView edges={['bottom']} style={styles.modalSafe}>
            <Pressable style={styles.modalCard} onPress={(e) => e.stopPropagation()}>
              {selected ? (
                <View>
                <ScrollView style={styles.modalScroll} keyboardShouldPersistTaps="handled">
                  <Text style={styles.modalKicker}>
                    {SIGNAL_META[selected.type].label} · {fmtDateLabel(selected.timestamp)}
                  </Text>
                  <SignalRow signal={selected} />
                  {selected.people && selected.people.length > 0 ? (
                    <Text style={styles.modalMeta}>👥 {selected.people.join(', ')}</Text>
                  ) : null}
                  <Text style={styles.modalMeta}>
                    Source: {selected.source} · recorded{' '}
                    {new Date(selected.createdAt).toLocaleDateString('en-IN')}
                  </Text>
                  <Text style={styles.modalNote}>
                    {selected.source === 'inferred'
                      ? 'The percentage is inference confidence: how strongly the on-device rules support this reconstruction from surrounding evidence. It is a heuristic, not verified fact.'
                      : 'The percentage is source reliability: the weight this record\u2019s source gets (manual entry, imported file, sensor log). It is a heuristic, not verified fact.'}
                  </Text>
                  {selected.attachmentUri &&
                  selected.attachmentMime?.startsWith('image/') ? (
                    <Image
                      source={{ uri: selected.attachmentUri }}
                      style={styles.attachmentImage}
                      resizeMode="cover"
                      accessibilityLabel={selected.attachmentName ?? 'attached photo'}
                    />
                  ) : null}
                  {selected.type === 'voice' && selected.attachmentUri && selected.attachmentMime?.startsWith('audio/') ? (
                    <View style={styles.readBox}>
                      <Text style={styles.readHead}>AI transcription (inferred)</Text>
                      <Text style={styles.modalNote}>Generated on this device. Words may be wrong; the recording is the evidence.</Text>
                      {signals.filter((s) => s.source === 'inferred' && s.relatedSignalId === selected.id).map((s) => (
                        <Text key={s.id} style={styles.readItem}>{s.detail}</Text>
                      ))}
                      {voiceMessage ? <Text style={styles.modalNote}>{voiceMessage}</Text> : null}
                      {!signals.some((s) => s.source === 'inferred' && s.relatedSignalId === selected.id) ? (
                        <Pressable style={styles.modalBtn} onPress={() => {
                          setVoiceMessage('Transcribing on this device…');
                          void transcribeVoice(selected.id).then((result) => setVoiceMessage(result === 'saved' ? 'Transcription saved as an inference.' : result === 'off' ? 'Turn on voice transcription and resume capture in Data.' : result === 'not-ready' ? 'Download the speech model in Data first.' : result === 'not-saved' ? 'The transcription could not be saved safely. Check the storage warning.' : result === 'empty' ? 'No speech was transcribed.' : 'Transcription is unavailable or another voice note is processing.')).catch(() => setVoiceMessage('Transcription failed. The recording is unchanged; check its length and try again.'));
                        }} accessibilityRole="button" accessibilityLabel="Transcribe voice note">
                          <Text style={styles.modalBtnText}>Transcribe voice note</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                  {selected.attachmentUri &&
                  selected.attachmentMime?.startsWith('audio/') ? (
                    <Pressable
                      style={styles.modalBtn}
                      onPress={() => {
                        if (playing) return;
                        setPlaying(true);
                        playAttachment(selected.attachmentUri!, () =>
                          setPlaying(false),
                        );
                      }}
                      accessibilityRole="button"
                    >
                      <Text style={styles.modalBtnText}>
                        {playing
                          ? '⏳ Playing…'
                          : `▶ Play voice note · ${selected.attachmentName}`}
                      </Text>
                    </Pressable>
                  ) : null}
                  {selected.attachmentUri &&
                  !selected.attachmentMime?.startsWith('image/') &&
                  !selected.attachmentMime?.startsWith('audio/') ? (
                    <Pressable
                      style={styles.modalBtn}
                      onPress={() =>
                        openAttachment(
                          selected.attachmentUri!,
                          selected.attachmentMime ?? '',
                        )
                      }
                      accessibilityRole="button"
                    >
                      <Text style={styles.modalBtnText}>
                        📎 Open {selected.attachmentName}
                      </Text>
                    </Pressable>
                  ) : null}
                  {selected.contentRead ? (
                    <View style={styles.readBox} accessibilityLabel="Text read from the file">
                      {selected.contentRead.status === 'read' ? (
                        <>
                          <Text style={styles.readHead}>
                            Text found in the file
                          </Text>
                          <Text style={styles.modalNote}>
                            Pattern matching on this phone, not AI. Quotes are exact; what each one means is inferred.
                            {selected.contentRead.truncated ? ' Only the first part of a long file was examined.' : ''}
                          </Text>
                          {selected.contentRead.items.length === 0 ? (
                            <Text style={styles.modalNote}>No amounts, dates or times were found in the text.</Text>
                          ) : (
                            selected.contentRead.items.map((it, i) => (
                              <Text key={i} style={styles.readItem}>
                                {'\u201C'}{it.quote}{'\u201D'} {'\u00B7'} reads as {it.kind} (inferred){it.caution ? ` \u00B7 ${it.caution}` : ''}
                              </Text>
                            ))
                          )}
                        </>
                      ) : (
                        <>
                          <Text style={styles.readHead}>File text not read</Text>
                          <Text style={styles.modalNote}>{selected.contentRead.reason}</Text>
                        </>
                      )}
                    </View>
                  ) : null}
                  {selected.source !== 'inferred' ? (
                    <Pressable style={styles.modalBtn} onPress={() => openEdit(selected)}>
                      <Text style={styles.modalBtnText}>Edit or delete</Text>
                    </Pressable>
                  ) : (
                    <Text style={styles.modalMeta}>
                      Generated by gap inference — edit the surrounding evidence to
                      change it.
                    </Text>
                  )}
                </ScrollView>
                <Pressable
                  style={styles.modalClose}
                  onPress={() => selectSignal(null)}
                  accessibilityRole="button"
                >
                  <Text style={styles.modalCloseText}>Close</Text>
                </Pressable>
                </View>
              ) : null}
            </Pressable>
            </SafeAreaView>
          </Pressable>
        </Modal>
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  saveWarn: { backgroundColor: '#3A1D1D', borderColor: '#E5484D', borderWidth: 1, borderRadius: 10, marginHorizontal: 12, marginTop: 8, padding: 10 },
  saveWarnText: { color: '#FFD9D9', fontSize: 13, lineHeight: 18 },
  attachmentImage: {
    width: '100%',
    height: 200,
    borderRadius: 16,
    marginTop: 12,
    backgroundColor: theme.bgSoft,
  },
  readBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.textFaint,
  },
  readHead: { color: theme.text, fontSize: 13, fontWeight: '700' },
  readItem: { color: theme.text, fontSize: 13, lineHeight: 19, marginTop: 6 },
  modalNote: {
    color: theme.textFaint,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 6,
  },
  root: {
    flex: 1,
    backgroundColor: theme.bg,
    ...(Platform.OS === 'web'
      ? ({ height: '100vh', overflow: 'hidden' } as object)
      : null),
  },
  safe: { flex: 1, alignItems: 'center' },
  frame: {
    flex: 1,
    width: '100%',
    maxWidth: 520,
    backgroundColor: theme.bg,
    ...(Platform.OS === 'web'
      ? ({ borderLeftWidth: 1, borderRightWidth: 1, borderColor: theme.borderSoft } as object)
      : null),
  },
  header: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  wordmark: {
    color: theme.textDim,
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: 1.5,
  },
  tagline: {
    color: theme.textDim,
    fontSize: 10,
    letterSpacing: 1.6,
    textTransform: 'uppercase',
    marginTop: 3,
  },
  onDevicePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: theme.evidence + '55',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  onDeviceDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: theme.evidence },
  onDeviceText: { color: theme.evidence, fontSize: 9, fontWeight: '800', letterSpacing: 1.4 },
  body: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingMark: { fontSize: 34, color: theme.accent },
  loadingText: { color: theme.textDim, fontSize: 13 },
  tabbar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: theme.border,
    backgroundColor: theme.bgSoft,
    paddingBottom: Platform.OS === 'web' ? 8 : 4,
    paddingTop: 6,
  },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 4, borderRadius: 12 },
  tabActive: { backgroundColor: theme.card },
  tabIcon: { fontSize: 17, color: theme.textFaint },
  tabIconActive: { color: theme.accent },
  tabLabel: { fontSize: 10, fontWeight: '700', color: theme.textFaint, marginTop: 2, letterSpacing: 0.4 },
  tabLabelActive: { color: theme.accent },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(3,6,12,0.75)',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  modalSafe: { width: '100%', alignItems: 'center' },
  modalScroll: { flexGrow: 0, maxHeight: Math.round(Dimensions.get('window').height * 0.55) },
  modalCard: {
    backgroundColor: theme.bgSoft,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 18,
    paddingBottom: 22,
    width: '100%',
    maxWidth: 520,
  },
  modalKicker: {
    color: theme.accent,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.6,
    textTransform: 'uppercase',
    marginBottom: 4,
  },
  modalMeta: { color: theme.textFaint, fontSize: 12, marginTop: 8 },
  modalBtn: {
    marginTop: 14,
    borderWidth: 1,
    borderColor: theme.accent + '66',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  modalBtnText: { color: theme.accent, fontSize: 14, fontWeight: '700' },
  modalClose: { marginTop: 6, paddingVertical: 12, alignItems: 'center', borderTopWidth: 1, borderTopColor: theme.border },
  modalCloseText: { color: theme.textDim, fontSize: 13, fontWeight: '600' },
});
