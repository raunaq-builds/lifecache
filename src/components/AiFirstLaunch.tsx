import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Modal, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { theme } from '../theme';
import { MODEL, getModelStatus, downloadModel, freeDiskBytes } from '../ai/modelManager';

const FLAG = 'lifecache.aiPrompt.v1';

/**
 * One-time prompt on first open offering the on-device AI model.
 * Nothing downloads unless the user taps Download. "Not now" is remembered;
 * the Data tab keeps the same download control.
 */
export function AiFirstLaunch() {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (Platform.OS === 'web') return;
    (async () => {
      const seen = await AsyncStorage.getItem(FLAG).catch(() => null);
      if (seen) return;
      const st = await getModelStatus();
      if (st.present && st.complete) {
        await AsyncStorage.setItem(FLAG, 'done').catch(() => {});
        return;
      }
      setVisible(true);
    })();
  }, []);

  const close = async (value: string) => {
    await AsyncStorage.setItem(FLAG, value).catch(() => {});
    setVisible(false);
  };

  const start = async () => {
    setMsg('');
    const free = await freeDiskBytes();
    if (free != null && free < MODEL.sizeBytes * 1.1) {
      setMsg(`Not enough free storage: about ${((MODEL.sizeBytes * 1.1) / 1e9).toFixed(1)} GB needed.`);
      return;
    }
    setBusy(true);
    try {
      await downloadModel(MODEL.sizeBytes, (r, t) => t > 0 && setProgress(r / t));
      await close('downloaded');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Download failed. You can retry from the Data tab.');
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!busy) close('dismissed'); }}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>Download on-device AI?</Text>
          <Text style={styles.body}>
            Ask and Recap can use a real language model that runs fully on this phone. Your records
            never leave the device. Download is {MODEL.sizeLabel} ({MODEL.license}); Wi-Fi advised.
            {' '}{MODEL.ramLabel}. Nothing downloads unless you tap Download. Without it the app uses
            the labeled rules engine.
          </Text>
          {busy ? (
            <Text style={styles.body}>Downloading… {Math.round(progress * 100)}%</Text>
          ) : null}
          {msg ? <Text style={styles.err}>{msg}</Text> : null}
          <View style={styles.row}>
            {!busy ? (
              <Pressable style={[styles.btn, styles.ghost]} onPress={() => close('dismissed')}>
                <Text style={[styles.btnText, styles.ghostText]}>Not now</Text>
              </Pressable>
            ) : null}
            {!busy ? (
              <Pressable style={styles.btn} onPress={start}>
                <Text style={styles.btnText}>Download AI ({MODEL.sizeLabel})</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#000000AA', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: theme.card, borderRadius: 20, borderWidth: 1, borderColor: theme.border, padding: 20 },
  title: { color: theme.text, fontSize: 18, fontWeight: '800' },
  body: { color: theme.textDim, fontSize: 13, lineHeight: 19, marginTop: 10 },
  err: { color: '#FCA5A5', fontSize: 12, marginTop: 10 },
  row: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 16 },
  btn: { backgroundColor: theme.accent, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
  btnText: { color: '#071018', fontSize: 13, fontWeight: '800' },
  ghost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: theme.border },
  ghostText: { color: theme.textDim },
});
