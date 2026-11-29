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
import { theme, radius } from '../theme';
import { store } from '../store';
import { transcribeVoice } from '../capture/voiceTranscription';
import { useNow } from '../hooks/useNow';
import { Chip, SectionLabel } from '../components/ui';
import { DAY_MS, dayStartInZone, deviceZone, partsInZone, zoneOf } from '../engine/tz';
import {
  Attachment,
  pickPhoto,
  pickDocument,
  pickVoiceFile,
  startVoiceRecording,
  stopVoiceRecording,
  readAttachmentContent,
} from '../attachments';

const TYPES = Object.keys(SIGNAL_META) as SignalType[];

function fmtClock(ts: number, tz: string): string {
  const p = partsInZone(ts, tz);
  return `${p.hour.toString().padStart(2, '0')}:${p.minute.toString().padStart(2, '0')}`;
}

export function AddScreen({
  editing,
  onDone,
}: {
  editing: Signal | null;
  onDone: () => void;
}) {
  const now = useNow();
  const [type, setType] = useState<SignalType>(editing?.type ?? 'photo');
  const [title, setTitle] = useState(editing?.title ?? '');
  const [detail, setDetail] = useState(editing?.detail ?? '');
  const [place, setPlace] = useState(editing?.place ?? '');
  const [people, setPeople] = useState((editing?.people ?? []).join(', '));
  const [dayOffset, setDayOffset] = useState(() =>
    editing
      ? Math.round(
          (dayStartInZone(Date.now(), deviceZone()) -
            dayStartInZone(editing.timestamp, zoneOf(editing))) /
            DAY_MS,
        )
      : 0,
  );
  const [clock, setClock] = useState(() =>
    fmtClock(editing?.timestamp ?? Date.now(), editing ? zoneOf(editing) : deviceZone()),
  );
  const [error, setError] = useState('');
  const [attachment, setAttachment] = useState<Attachment | null>(() =>
    editing?.attachmentUri
      ? {
          uri: editing.attachmentUri,
          name: editing.attachmentName ?? 'attachment',
          mime: editing.attachmentMime ?? '',
        }
      : null,
  );
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);

  const changeType = (t: SignalType) => {
    setType(t);
    // A photo picked for a photo record does not belong on a voice note.
    setAttachment(null);
  };

  const attach = async () => {
    setBusy(true);
    try {
      if (type === 'photo' || type === 'screenshot') {
        const a = await pickPhoto();
        if (a) setAttachment(a);
      } else if (type === 'document') {
        const a = await pickDocument();
        if (a) setAttachment(a);
      }
    } catch {
      setError('Could not save that file on this phone. Check free storage and try again. Nothing was attached.');
    } finally {
      setBusy(false);
    }
  };

  const toggleRecording = async () => {
    setBusy(true);
    try {
      if (recording) {
        const a = await stopVoiceRecording();
        setRecording(false);
        if (a) setAttachment(a);
        else setError('Nothing was captured or saved. Check free storage and try the recording again.');
      } else {
        const ok = await startVoiceRecording();
        setRecording(ok);
      }
    } finally {
      setBusy(false);
    }
  };

  const chooseVoiceFile = async () => {
    setBusy(true);
    try {
      const file = await pickVoiceFile();
      if (file) setAttachment(file);
    } catch {
      setError('Could not save that audio file. Check its size and free storage, then try again.');
    } finally {
      setBusy(false);
    }
  };

  const dayLabel = useMemo(() => {
    if (dayOffset === 0) return 'Today';
    if (dayOffset === 1) return 'Yesterday';
    return `${dayOffset} days ago`;
  }, [dayOffset]);

  const save = async () => {
    const m = clock.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (!title.trim()) return setError('A title is needed — what was this moment?');
    if (!m) return setError('Time must be HH:MM, like 09:40 or 18:05.');
    const [hh, mm] = [parseInt(m[1], 10), parseInt(m[2], 10)];
    const zone = deviceZone();
    const base = dayStartInZone(Date.now(), zone) - dayOffset * DAY_MS;
    const ts = base + (hh * 60 + mm) * 60000;
    if (ts > Date.now() + 60000) return setError('That time is in the future. LifeCache records what happened.');
    setError('');

    const patch = {
      type,
      title: title.trim(),
      detail: detail.trim() || undefined,
      place: place.trim() || undefined,
      people: people.split(',').map((p) => p.trim()).filter(Boolean),
      timestamp: ts,
      tz: zone,
      attachmentUri: attachment?.uri,
      attachmentName: attachment?.name,
      attachmentMime: attachment?.mime,
      contentRead: type === 'document' && attachment ? await readAttachmentContent(attachment) : undefined,
    };
    if (editing) {
      await store.update(editing.id, patch);
    } else {
      const saved = await store.add({ ...patch, source: 'manual', confidence: 0.95 });
      if (type === 'voice' && attachment?.mime.startsWith('audio/')) {
        // Consent and model checks happen inside; a failure leaves the recording intact.
        void transcribeVoice(saved.id).catch(() => {});
      }
    }
    onDone();
  };

  const remove = () => {
    if (!editing) return;
    const doDelete = async () => {
      await store.remove(editing.id);
      onDone();
    };
    if (typeof window !== 'undefined' && window.confirm) {
      if (window.confirm('Delete this record? This cannot be undone.')) doDelete();
    } else {
      Alert.alert('Delete record?', 'This cannot be undone.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: doDelete },
      ]);
    }
  };

  return (
    <View style={styles.scroll}>
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
      <Text style={styles.title}>{editing ? 'Edit record' : 'Add a record'}</Text>
      <Text style={styles.sub}>
        Real input: whatever you add here becomes evidence in your timeline,
        recap and answers. Stored on-device only.
      </Text>

      <SectionLabel>Signal type</SectionLabel>
      <View style={styles.typeGrid}>
        {TYPES.map((t) => (
          <Chip
            key={t}
            label={`${SIGNAL_META[t].icon} ${SIGNAL_META[t].label}`}
            active={type === t}
            color={SIGNAL_META[t].color}
            onPress={() => changeType(t)}
          />
        ))}
      </View>

      {type === 'photo' || type === 'screenshot' || type === 'document' ? (
        <Pressable
          style={styles.attachBtn}
          onPress={attach}
          disabled={busy}
          accessibilityRole="button"
        >
          <Text style={styles.attachBtnText}>
            {attachment
              ? `\u2705 ${attachment.name}`
              : type === 'document'
                ? '📎 Pick the actual document'
                : '🖼 Pick the actual photo'}
          </Text>
          {attachment ? (
            <Text style={styles.attachHint}>Saved privately on this device. Tap to replace.</Text>
          ) : (
            <Text style={styles.attachHint}>Only the file you choose is read. Nothing is scanned.</Text>
          )}
        </Pressable>
      ) : null}

      {type === 'voice' ? (
        <>
        <Pressable
          style={[styles.attachBtn, recording && styles.attachBtnLive]}
          onPress={toggleRecording}
          disabled={busy}
          accessibilityRole="button"
        >
          <Text style={styles.attachBtnText}>
            {recording
              ? '⏺ Recording\u2026 tap to stop'
              : attachment
                ? `\u2705 ${attachment.name}`
                : '🎙 Record the voice note'}
          </Text>
          <Text style={styles.attachHint}>
            {recording
              ? 'Speak naturally. The mic turns off when you stop.'
              : attachment
                ? 'Saved privately on this device. Tap to re-record.'
                : 'The mic runs only while you record. No background listening.'}
          </Text>
        </Pressable>
        <Pressable style={styles.attachBtn} onPress={chooseVoiceFile} disabled={busy || recording} accessibilityRole="button" accessibilityLabel="Choose an audio file">
          <Text style={styles.attachBtnText}>Choose an audio file</Text>
          <Text style={styles.attachHint}>Only the file you choose is copied to this device&apos;s private storage.</Text>
        </Pressable>
        </>
      ) : null}

      <SectionLabel>What happened</SectionLabel>
      <TextInput
        style={styles.input}
        value={title}
        onChangeText={setTitle}
        placeholder="e.g. Photo: sunset at Camel's Back Road"
        placeholderTextColor={theme.textFaint}
      />
      <TextInput
        style={[styles.input, styles.multiline]}
        value={detail}
        onChangeText={setDetail}
        placeholder="Details (optional)"
        placeholderTextColor={theme.textFaint}
        multiline
      />
      <TextInput
        style={styles.input}
        value={place}
        onChangeText={setPlace}
        placeholder="Place (optional) — e.g. Mussoorie Mall Road"
        placeholderTextColor={theme.textFaint}
      />
      <TextInput
        style={styles.input}
        value={people}
        onChangeText={setPeople}
        placeholder="People, comma separated (optional)"
        placeholderTextColor={theme.textFaint}
      />

      <SectionLabel>When</SectionLabel>
      <View style={styles.whenRow}>
        <Pressable style={styles.stepBtn} accessibilityRole="button" accessibilityLabel="One day earlier" onPress={() => setDayOffset((d) => d + 1)}>
          <Text style={styles.stepText}>−</Text>
        </Pressable>
        <View style={styles.dayBox}>
          <Text style={styles.dayText}>{dayLabel}</Text>
          <Text style={styles.dayDate}>
            {new Date(
              dayStartInZone(now, deviceZone()) - dayOffset * DAY_MS,
            ).toLocaleDateString('en-IN', {
              weekday: 'short', day: 'numeric', month: 'short',
            })}
          </Text>
        </View>
        <Pressable
          style={[styles.stepBtn, dayOffset === 0 && { opacity: 0.3 }]}
          accessibilityRole="button"
          accessibilityLabel="One day later"
          onPress={() => setDayOffset((d) => Math.max(0, d - 1))}
        >
          <Text style={styles.stepText}>+</Text>
        </Pressable>
        <TextInput
          style={[styles.input, styles.clockInput]}
          value={clock}
          onChangeText={setClock}
          placeholder="HH:MM"
          placeholderTextColor={theme.textFaint}
          keyboardType="numbers-and-punctuation"
        />
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <View style={{ height: 24 }} />
      </ScrollView>
      <View style={styles.footer}>
        <View style={styles.footerRow}>
          {editing ? (
            <Pressable
              style={styles.footerDelete}
              onPress={remove}
              accessibilityRole="button"
              accessibilityLabel="Delete this record"
            >
              <Text style={styles.deleteText}>Delete</Text>
            </Pressable>
          ) : null}
          <Pressable
            style={[styles.saveBtn, styles.footerSave]}
            onPress={save}
            accessibilityRole="button"
          >
            <Text style={styles.saveText}>{editing ? 'Save changes' : 'Add to timeline'}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  attachBtn: {
    backgroundColor: theme.cardSoft,
    borderRadius: radius.md,
    padding: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: theme.border,
    borderStyle: 'dashed',
  },
  attachBtnLive: {
    borderColor: theme.bad,
    borderStyle: 'solid',
    backgroundColor: theme.badSoft,
  },
  attachBtnText: { color: theme.text, fontSize: 14, fontWeight: '600' },
  attachHint: { color: theme.textDim, fontSize: 12, marginTop: 4, lineHeight: 17 },
  scroll: { flex: 1 },
  content: { padding: 16 },
  title: { color: theme.text, fontSize: 24, fontWeight: '800' },
  sub: { color: theme.textDim, fontSize: 13, marginTop: 6, lineHeight: 18, marginBottom: 16 },
  typeGrid: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 },
  input: {
    backgroundColor: theme.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    marginBottom: 10,
  },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
  whenRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  stepBtn: {
    width: 40,
    height: 48,
    borderRadius: 12,
    backgroundColor: theme.card,
    borderWidth: 1,
    borderColor: theme.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { color: theme.accent, fontSize: 20, fontWeight: '800' },
  dayBox: { alignItems: 'center', minWidth: 92 },
  dayText: { color: theme.text, fontSize: 14, fontWeight: '800' },
  dayDate: { color: theme.textFaint, fontSize: 10, marginTop: 2, fontWeight: '600' },
  clockInput: { flex: 1, marginBottom: 0, textAlign: 'center' },
  error: { color: theme.bad, fontSize: 13, fontWeight: '600', marginBottom: 10 },
  saveBtn: {
    backgroundColor: theme.accent,
    borderRadius: 16,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 4,
  },
  saveText: { color: '#071018', fontSize: 15, fontWeight: '800', letterSpacing: 0.3 },
  footer: {
    padding: 12,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopColor: theme.border,
    backgroundColor: theme.bg,
  },
  footerRow: { flexDirection: 'row', gap: 10 },
  footerSave: { flex: 1, marginTop: 0 },
  footerDelete: {
    borderWidth: 1,
    borderColor: theme.bad + '66',
    borderRadius: 16,
    paddingVertical: 15,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtn: {
    borderRadius: 16,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 10,
    borderWidth: 1,
    borderColor: theme.bad + '66',
  },
  deleteText: { color: theme.bad, fontSize: 14, fontWeight: '700' },
});
