import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Alert, Platform } from 'react-native';
import { theme } from '../theme';
import { Card, SectionLabel, Badge } from './ui';
import { MODEL, getModelStatus, downloadModel, deleteModel, freeDiskBytes } from '../ai/modelManager';
import { getEngineState, subscribeEngine, releaseEngine } from '../ai/aiEngine';

/**
 * On-device AI model manager. Download-on-demand (nothing bundled in the
 * APK), visible size/license, progress, delete. Ask and Recap use the model
 * when it is present and fall back to the labeled rule engine otherwise.
 */
export function AiSection() {
  const [present, setPresent] = useState(false);
  const [bytes, setBytes] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState('');
  const [engine, setEngine] = useState(getEngineState());

  const refresh = async () => {
    const st = await getModelStatus();
    setPresent(st.present && st.complete);
    setBytes(st.bytes);
  };

  useEffect(() => {
    if (Platform.OS === 'web') return;
    void Promise.resolve().then(refresh);
    const un = subscribeEngine(setEngine);
    return un;
  }, []);

  if (Platform.OS === 'web') return null;

  const startDownload = async () => {
    setMsg('');
    const free = await freeDiskBytes();
    const need = MODEL.sizeBytes > 0 ? MODEL.sizeBytes * 1.1 : 0;
    if (free != null && need > 0 && free < need) {
      setMsg(`Not enough free storage: about ${(need / 1e9).toFixed(1)} GB needed.`);
      return;
    }
    setBusy(true);
    setProgress(0);
    try {
      await downloadModel(MODEL.sizeBytes, (rec, total) => {
        if (total > 0) setProgress(rec / total);
      });
      await refresh();
      setMsg('Model downloaded. Ask and Recap now use on-device AI.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Download failed. Check the connection and retry.');
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    const doIt = async () => {
      await releaseEngine();
      await deleteModel();
      await refresh();
      setMsg('Model deleted. Ask and Recap use the rules engine.');
    };
    if (typeof window !== 'undefined' && window.confirm) {
      if (window.confirm('Delete the AI model from this device?')) doIt();
    } else {
      Alert.alert('Delete AI model?', 'Ask and Recap will fall back to the rules engine.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: doIt },
      ]);
    }
  };

  return (
    <View>
      <SectionLabel>On-device AI</SectionLabel>
      <Card>
        <View style={styles.row}>
          <Text style={styles.name}>{MODEL.name}</Text>
          <Badge
            label={present ? (engine === 'error' ? 'MODEL ERROR' : 'READY') : busy ? 'DOWNLOADING' : 'NOT DOWNLOADED'}
            color={present && engine !== 'error' ? theme.evidence : theme.inferred}
            filled={present && engine !== 'error'}
          />
        </View>
        <Text style={styles.meta}>
          {MODEL.sizeBytes > 0 ? `${MODEL.sizeLabel} download` : 'Size shown at download'} · {MODEL.license} · runs fully on this
          device, records never leave it. {MODEL.ramLabel}. Speed depends on the phone.
        </Text>
        {busy ? (
          <View style={styles.barTrack}>
            <View style={[styles.barFill, { width: `${Math.round(progress * 100)}%` }]} />
            <Text style={styles.barText}>{Math.round(progress * 100)}%</Text>
          </View>
        ) : null}
        <View style={styles.btnRow}>
          {!present && !busy ? (
            <Pressable style={styles.btn} onPress={startDownload}>
              <Text style={styles.btnText}>
                Download model{MODEL.sizeBytes > 0 ? ` (${MODEL.sizeLabel}, Wi-Fi advised)` : ''}
              </Text>
            </Pressable>
          ) : null}
          {present ? (
            <Pressable style={[styles.btn, styles.btnGhost]} onPress={remove}>
              <Text style={[styles.btnText, styles.btnGhostText]}>Delete model</Text>
            </Pressable>
          ) : null}
        </View>
        {bytes > 0 && !present ? (
          <Text style={styles.msg}>Partial file on device ({(bytes / 1e9).toFixed(2)} GB) — download again to finish.</Text>
        ) : null}
        {msg ? <Text style={styles.msg}>{msg}</Text> : null}
        <Text style={styles.honesty}>
          Without the model, Ask and Recap use the deterministic rules engine and say so. AI answers
          are generated only from the records shown to the model and are labeled &quot;AI (on-device)&quot;.
        </Text>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { color: theme.text, fontSize: 14, fontWeight: '800', flex: 1 },
  meta: { color: theme.textDim, fontSize: 12, lineHeight: 17, marginTop: 8 },
  barTrack: {
    height: 22,
    borderRadius: 11,
    backgroundColor: theme.cardSoft,
    borderWidth: 1,
    borderColor: theme.border,
    marginTop: 10,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  barFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: theme.accent },
  barText: { color: theme.text, fontSize: 11, fontWeight: '800', textAlign: 'center' },
  btnRow: { flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap' },
  btn: {
    backgroundColor: theme.accent,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  btnText: { color: '#071018', fontSize: 12, fontWeight: '800' },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: theme.border },
  btnGhostText: { color: theme.textDim },
  msg: { color: theme.textDim, fontSize: 12, marginTop: 10, lineHeight: 17 },
  honesty: { color: theme.textFaint, fontSize: 11, lineHeight: 16, marginTop: 10, fontStyle: 'italic' },
});
