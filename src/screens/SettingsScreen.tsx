import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  Pressable,
  Alert,
} from 'react-native';
import { Signal, SignalType, SIGNAL_META } from '../types';
import { theme } from '../theme';
import { store, NewSignal } from '../store';
import { demoSignals } from '../data/demoSeed';
import { Card, SectionLabel, Badge } from '../components/ui';
import { daysWithSignals } from '../engine/recap';
import { parseImport, IMPORT_MAX_RECORDS } from '../engine/importer';
import { AiSection } from '../components/AiSection';
import { SearchSection } from '../components/SearchSection';
import { CaptureSection } from '../components/CaptureSection';
import * as Clipboard from 'expo-clipboard';

const MAPPING: { need: string; how: string }[] = [
  { need: 'Multimodal data ingestion', how: 'Automatic, opt-in: location, photos and screenshots (name, time, GPS; pictures are not analysed), phone calendar entries (read calls only; the Android prompt also lists write access because of the library). By hand or import: voice notes, documents, messages, app activity, any record. Messages and app activity are not read automatically.' },
  { need: 'Temporal event alignment', how: 'All records sit on one timeline, grouped by day in their own time zone.' },
  { need: 'Event clustering', how: 'Time-gap and location-distance clustering groups records into events.' },
  { need: 'Evidence confidence', how: 'Each event shows how many different kinds of records support it, and drops to "disputed" when a conflict touches it. This is agreement between record kinds, not proof they are independent.' },
  { need: 'Missing-event inference', how: 'Rule-based: overnight rest, unlogged travel, unaccounted time, and calendar entries nothing else backs up. Always labelled inferred.' },
  { need: 'Contradiction handling', how: 'Flags travel faster than any flight, fixes at the same moment far apart, overlapping calendar entries, and a short calendar entry whose place (matched on the device against other records) disagrees with a location fix. Both records are kept and nothing is resolved for you.' },
  { need: 'Timeline reconstruction', how: 'The Timeline and Recap rebuild each day; Ask finds records and days by question and can be wrong, so suggestions are marked as guesses.' },
];

export function SettingsScreen({
  signals,
  onDataChange,
}: {
  signals: Signal[];
  onDataChange: () => void;
}) {
  const [importText, setImportText] = useState('');
  const [importMsg, setImportMsg] = useState('');
  const days = useMemo(() => daysWithSignals(signals).length, [signals]);
  const types = new Set(signals.map((s) => s.type)).size;

  const confirm = (msg: string, action: () => Promise<void>) => {
    if (typeof window !== 'undefined' && window.confirm) {
      if (window.confirm(msg)) action();
    } else {
      Alert.alert('Are you sure?', msg, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Confirm', style: 'destructive', onPress: () => action() },
      ]);
    }
  };

  const [exportMsg, setExportMsg] = useState('');
  const doExport = async () => {
    const json = JSON.stringify(store.all, null, 2);
    await Clipboard.setStringAsync(json);
    setExportMsg(
      `Copied ${store.all.length} record${store.all.length === 1 ? '' : 's'} (${Math.round(json.length / 1024)} KB) to the clipboard.`,
    );
  };

  const doImport = async () => {
    setImportMsg('');
    const result = parseImport(importText);
    if (result.valid.length) await store.importMany(result.valid);
    const parts: string[] = [];
    if (result.valid.length) {
      parts.push(
        `Imported ${result.valid.length} record${result.valid.length === 1 ? '' : 's'}.`,
      );
    }
    if (result.attachmentsSkipped) {
      parts.push(
        `${result.attachmentsSkipped} attachment reference${result.attachmentsSkipped === 1 ? '' : 's'} skipped: files do not travel with JSON.`,
      );
    }
    if (result.errors.length) parts.push(`Skipped: ${result.errors.join('; ')}`);
    setImportMsg(parts.join(' ') || 'Nothing imported.');
    if (result.valid.length) {
      setImportText('');
      onDataChange();
    }
  };

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Data & about</Text>

      <View style={styles.statsRow}>
        <View style={styles.statBox}>
          <Text style={styles.statValue}>{signals.length}</Text>
          <Text style={styles.statLabel}>records</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statValue}>{days}</Text>
          <Text style={styles.statLabel}>days</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statValue}>{types}</Text>
          <Text style={styles.statLabel}>signal types</Text>
        </View>
      </View>

      <CaptureSection />
      <View style={{ height: 8 }} />
      <SearchSection />
      <AiSection />
      <View style={{ height: 8 }} />

      <SectionLabel>Import records (JSON)</SectionLabel>
      <Card style={{ marginBottom: 8 }}>
        <Text style={styles.hint}>
          {'Paste an array like:\n[{"type":"photo","at":"2026-11-24T09:12:00+05:30","title":"…","place":"…"}]'}
          {`\nLimit: ${IMPORT_MAX_RECORDS} records per import.`}
        </Text>
        <TextInput
          style={styles.importBox}
          value={importText}
          onChangeText={setImportText}
          placeholder="Paste JSON here"
          placeholderTextColor={theme.textFaint}
          multiline
        />
        <Pressable style={styles.primaryBtn} onPress={doImport}>
          <Text style={styles.primaryBtnText}>Import</Text>
        </Pressable>
        {importMsg ? <Text style={styles.importMsg}>{importMsg}</Text> : null}
      </Card>

      <SectionLabel>Export records</SectionLabel>
      <Card style={{ marginBottom: 8 }}>
        <Text style={styles.hint}>
          Copies every stored record as JSON to your clipboard. Records only:
          attached photos, documents and voice notes are files on this device
          and do not travel with the JSON.
        </Text>
        <Pressable style={styles.primaryBtn} onPress={doExport}>
          <Text style={styles.primaryBtnText}>Copy all records as JSON</Text>
        </Pressable>
        {exportMsg ? <Text style={styles.importMsg}>{exportMsg}</Text> : null}
      </Card>

      <SectionLabel>Demo data</SectionLabel>
      <Pressable
        style={styles.rowBtn}
        onPress={() =>
          confirm('Replace everything with the sample road-trip dataset?', async () => {
            await store.replaceAll(demoSignals());
            onDataChange();
          })
        }
      >
        <Text style={styles.rowBtnText}>↺ Reset to sample journey</Text>
      </Pressable>
      <Pressable
        style={styles.rowBtn}
        onPress={() =>
          confirm(
            'Delete ALL records and their attached photos, documents and voice notes permanently? The export JSON holds records only, not these files - cleared attachments cannot be recovered. This cannot be undone.',
            async () => {
              await store.replaceAll([]);
              onDataChange();
            },
          )
        }
      >
        <Text style={[styles.rowBtnText, { color: theme.bad }]}>🗑 Clear everything</Text>
      </Pressable>

      <SectionLabel>How LifeCache answers the challenge (SNH-AD-05)</SectionLabel>
      <Card style={{ marginBottom: 12 }}>
        {MAPPING.map((m) => (
          <View key={m.need} style={styles.mapRow}>
            <Text style={styles.mapCheck}>✓</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.mapNeed}>{m.need}</Text>
              <Text style={styles.mapHow}>{m.how}</Text>
            </View>
          </View>
        ))}
      </Card>

      <SectionLabel>Honest limits</SectionLabel>
      <Card>
        <Text style={styles.limit}>
          • Ask and Recap use a small on-device language model only if you
          download it (Data tab, ~1.12 GB). Without it they use a rule-based
          engine and say so. AI answers can be wrong; they are generated only
          from the records shown to the model.{'\n'}
          • Background capture is opt-in and off until you consent and turn on
          a source (location, new photos). It runs on the OS schedule, uses GPS
          (more battery than low-power location), can be
          stopped by battery savers, and shows a persistent notification with
          Pause / Resume / Open. Pause-all stops it. There is no continuous
          microphone or camera capture; the mic is used only when you tap
          record.{'\n'}
          • Attaching a photo or document stores the file; LifeCache does not
          read its contents (no OCR, no transcription). Photo capture reads
          only metadata (name, time, GPS if present).{'\n'}
          • Everything is stored on this device only. No account, no cloud, no
          tracking.{'\n'}• Prototype built ahead of the SNH'26 build window
          (Dec 1–6) for exploration, not as a contest submission.
        </Text>
      </Card>
      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 16 },
  title: { color: theme.text, fontSize: 24, fontWeight: '800', marginBottom: 14 },
  statsRow: { flexDirection: 'row', gap: 8, marginBottom: 18 },
  statBox: {
    flex: 1,
    backgroundColor: theme.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.borderSoft,
    padding: 12,
    alignItems: 'center',
  },
  statValue: { color: theme.text, fontSize: 20, fontWeight: '800' },
  statLabel: { color: theme.textFaint, fontSize: 10, fontWeight: '700', marginTop: 2, letterSpacing: 1, textTransform: 'uppercase' },
  hint: { color: theme.textFaint, fontSize: 11, lineHeight: 16, marginBottom: 8, fontFamily: 'monospace' as never },
  importBox: {
    backgroundColor: theme.bgSoft,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    padding: 10,
    minHeight: 90,
    fontSize: 12,
    textAlignVertical: 'top',
    marginBottom: 10,
    fontFamily: 'monospace' as never,
  },
  primaryBtn: {
    backgroundColor: theme.accent,
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  primaryBtnText: { color: '#071018', fontSize: 14, fontWeight: '800' },
  importMsg: { color: theme.textDim, fontSize: 12, marginTop: 8, lineHeight: 17 },
  rowBtn: {
    backgroundColor: theme.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.borderSoft,
    padding: 14,
    marginBottom: 8,
  },
  rowBtnText: { color: theme.text, fontSize: 14, fontWeight: '700' },
  mapRow: { flexDirection: 'row', gap: 10, paddingVertical: 7 },
  mapCheck: { color: theme.evidence, fontSize: 14, fontWeight: '900', marginTop: 1 },
  mapNeed: { color: theme.text, fontSize: 13, fontWeight: '700' },
  mapHow: { color: theme.textDim, fontSize: 12, lineHeight: 17, marginTop: 2 },
  limit: { color: theme.textDim, fontSize: 12, lineHeight: 19 },
});
