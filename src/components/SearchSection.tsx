import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Platform } from 'react-native';
import { theme } from '../theme';
import { Card, SectionLabel, Badge } from './ui';
import { EMBED_MODEL, embedStatus, downloadEmbedder, deleteEmbedder } from '../ai/embedder';

/** Small on-device semantic search model (no text generation). Download on demand, deletable. */
export function SearchSection() {
  const [present, setPresent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [msg, setMsg] = useState('');
  const refresh = async () => setPresent((await embedStatus()).complete);
  useEffect(() => { if (Platform.OS !== 'web') void Promise.resolve().then(refresh); }, []);
  if (Platform.OS === 'web') return null;
  const download = async () => {
    setMsg(''); setBusy(true); setProgress(0);
    try {
      await downloadEmbedder(setProgress);
      await refresh();
      setMsg('Downloaded. Ask now suggests records by meaning, on this device.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Download failed. Check the connection and retry.');
    } finally { setBusy(false); }
  };
  const remove = async () => { await deleteEmbedder(); await refresh(); setMsg('Search model deleted. Ask uses keyword matching.'); };
  return (
    <View>
      <SectionLabel>On-device search</SectionLabel>
      <Card>
        <View style={styles.row}>
          <Text style={styles.name}>{EMBED_MODEL.name}</Text>
          <Badge label={present ? 'READY' : busy ? 'DOWNLOADING' : 'NOT DOWNLOADED'} color={present ? theme.evidence : theme.inferred} filled={present} />
        </View>
        <Text style={styles.meta}>
          {EMBED_MODEL.sizeLabel} download · {EMBED_MODEL.license} · finds the records closest in meaning to your question. It does not write
          answers, it only suggests records, and it can be wrong. Runs fully on this device.
        </Text>
        {busy ? <Text style={styles.msg}>{Math.round(progress * 100)}%</Text> : null}
        <View style={styles.btnRow}>
          {!present && !busy ? (
            <Pressable style={styles.btn} onPress={download}>
              <Text style={styles.btnText}>Download search model ({EMBED_MODEL.sizeLabel})</Text>
            </Pressable>
          ) : null}
          {present ? (
            <Pressable style={[styles.btn, styles.ghost]} onPress={remove}>
              <Text style={[styles.btnText, styles.ghostText]}>Delete search model</Text>
            </Pressable>
          ) : null}
        </View>
        {msg ? <Text style={styles.msg}>{msg}</Text> : null}
      </Card>
    </View>
  );
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  name: { color: theme.text, fontSize: 14, fontWeight: '800', flex: 1 },
  meta: { color: theme.textDim, fontSize: 12, lineHeight: 17, marginTop: 8 },
  btnRow: { flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap' },
  btn: { backgroundColor: theme.accent, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
  btnText: { color: '#071018', fontSize: 12, fontWeight: '800' },
  ghost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: theme.border },
  ghostText: { color: theme.textDim },
  msg: { color: theme.textDim, fontSize: 12, marginTop: 10, lineHeight: 17 },
});
