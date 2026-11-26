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
import { store } from '../store';
import { Chip, SectionLabel } from '../components/ui';
import { DAY_MS, dayStart } from '../engine/recap';

const TYPES = Object.keys(SIGNAL_META) as SignalType[];

function fmtClock(ts: number): string {
  const d = new Date(ts);
  return `${d.getHours().toString().padStart(2, '0')}:${d
    .getMinutes()
    .toString()
    .padStart(2, '0')}`;
}

export function AddScreen({
  editing,
  onDone,
}: {
  editing: Signal | null;
  onDone: () => void;
}) {
  const [type, setType] = useState<SignalType>(editing?.type ?? 'photo');
  const [title, setTitle] = useState(editing?.title ?? '');
  const [detail, setDetail] = useState(editing?.detail ?? '');
  const [place, setPlace] = useState(editing?.place ?? '');
  const [people, setPeople] = useState((editing?.people ?? []).join(', '));
  const [dayOffset, setDayOffset] = useState(() =>
    editing ? Math.round((dayStart(Date.now()) - dayStart(editing.timestamp)) / DAY_MS) : 0,
  );
  const [clock, setClock] = useState(() => fmtClock(editing?.timestamp ?? Date.now()));
  const [error, setError] = useState('');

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
    const base = dayStart(Date.now()) - dayOffset * DAY_MS;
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
    };
    if (editing) {
      await store.update(editing.id, patch);
    } else {
      await store.add({ ...patch, source: 'manual', confidence: 0.95 });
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
    <ScrollView
      style={styles.scroll}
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
            onPress={() => setType(t)}
          />
        ))}
      </View>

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
        <Pressable style={styles.stepBtn} onPress={() => setDayOffset((d) => d + 1)}>
          <Text style={styles.stepText}>−</Text>
        </Pressable>
        <View style={styles.dayBox}>
          <Text style={styles.dayText}>{dayLabel}</Text>
          <Text style={styles.dayDate}>
            {new Date(dayStart(Date.now()) - dayOffset * DAY_MS).toLocaleDateString('en-IN', {
              weekday: 'short', day: 'numeric', month: 'short',
            })}
          </Text>
        </View>
        <Pressable
          style={[styles.stepBtn, dayOffset === 0 && { opacity: 0.3 }]}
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

      <Pressable style={styles.saveBtn} onPress={save}>
        <Text style={styles.saveText}>{editing ? 'Save changes' : 'Add to timeline'}</Text>
      </Pressable>
      {editing ? (
        <Pressable style={styles.deleteBtn} onPress={remove}>
          <Text style={styles.deleteText}>Delete this record</Text>
        </Pressable>
      ) : null}
      <View style={{ height: 60 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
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
