import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Platform } from 'react-native';
import { Signal } from '../types';
import { useNow } from '../hooks/useNow';
import { theme } from '../theme';
import { buildDayRecap, daysWithSignals, DayRef } from '../engine/recap';
import { dayStartInZone, deviceZone, fmtDateLabelZ, zoneShort } from '../engine/tz';
import { Card, Chip, SectionLabel, Badge } from '../components/ui';
import { isSampleSignal } from '../data/demoSeed';
import { SignalRow } from '../components/SignalRow';
import { AiAnswer } from '../components/AiAnswer';
import { isModelReady, generateRecap } from '../ai/aiEngine';

function chipLabel(d: DayRef, now: number): string {
  const label = fmtDateLabelZ(d.anchor, now, d.tz);
  return d.tz !== deviceZone() ? `${label} ${zoneShort(d.anchor, d.tz)}` : label;
}

export function RecapScreen({
  signals,
  onSelectSignal,
}: {
  signals: Signal[];
  onSelectSignal: (s: Signal) => void;
}) {
  const now = useNow();
  const days = useMemo(() => {
    const list = daysWithSignals(signals);
    const todayAnchor = dayStartInZone(now, deviceZone());
    return list.some((d) => d.anchor === todayAnchor)
      ? list
      : [{ anchor: todayAnchor, tz: deviceZone() }, ...list];
  }, [signals, now]);
  const [selected, setSelected] = useState<DayRef | null>(null);
  // Default to the most recent day that actually holds records.
  const day = selected ?? daysWithSignals(signals)[0] ?? { anchor: dayStartInZone(now, deviceZone()), tz: deviceZone() };
  const recap = useMemo(() => buildDayRecap(day.anchor, signals, now, day.tz), [day, signals, now]);
  const [aiReady, setAiReady] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    isModelReady().then(setAiReady).catch(() => setAiReady(false));
  }, []);
  const dayLabel = fmtDateLabelZ(day.anchor, now, day.tz);
  const evidence = recap.signals.filter((s) => s.source !== 'inferred');
  const timedEvidence = evidence.filter((s) => s.timeBasis !== 'saved');

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <SectionLabel>Pick a day</SectionLabel>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips}>
        {days.map((d) => (
          <Chip
            key={`${d.tz}|${d.anchor}`}
            label={chipLabel(d, now)}
            active={d.anchor === day.anchor && d.tz === day.tz}
            onPress={() => setSelected(d)}
          />
        ))}
      </ScrollView>

      <View style={styles.heroCard}>
        <Text style={styles.heroDate}>{fmtDateLabelZ(day.anchor, now, day.tz)}</Text>
        <Text style={styles.heroHeadline}>{recap.headline}</Text>
        <View style={styles.badgeRow}>
          <Badge label={`${recap.evidenceCount} EVIDENCE`} color={theme.evidence} filled />
          <Badge label={`${recap.inferredCount} INFERRED`} color={theme.inferred} />
        </View>
      </View>

      {evidence.some(isSampleSignal) ? (
        <Text style={{ color: theme.inferred, fontSize: 12, marginBottom: 8 }}>
          SAMPLE DATA: {evidence.filter(isSampleSignal).length} of {evidence.length} evidence records this day are the built-in sample journey, not your own captures.
        </Text>
      ) : null}
      {aiReady && evidence.length !== timedEvidence.length ? (
        <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>AI summary excludes files whose actual capture time is unknown; they remain visible below.</Text>
      ) : null}
      {aiReady && timedEvidence.length > 0 ? (
        <AiAnswer
          key={`${day.tz}-${day.anchor}`}
          run={() => generateRecap(dayLabel, timedEvidence, now)}
          recordHint={timedEvidence.length}
          sampleHint={timedEvidence.filter(isSampleSignal).length}
        />
      ) : null}

      {recap.stats.length > 0 ? (
        <View style={styles.statsGrid}>
          {recap.stats.map((s) => (
            <View key={s.label} style={styles.statBox}>
              <Text style={styles.statValue} numberOfLines={2}>{s.value}</Text>
              <Text style={styles.statLabel}>{s.label}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {recap.lines.length > 0 ? (
        <>
          <SectionLabel>Reconstructed day</SectionLabel>
          <Card style={{ marginBottom: 16 }}>
            {recap.lines.map((l, i) => (
              <View key={i} style={styles.lineRow}>
                <View style={styles.lineDot} />
                <Text style={styles.lineText}>{l}</Text>
              </View>
            ))}
          </Card>
        </>
      ) : (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>
            Nothing stored for this day. Add what happened from the + tab and the
            recap rebuilds itself.
          </Text>
        </View>
      )}

      {recap.signals.length > 0 ? (
        <>
          <SectionLabel>Every signal this day</SectionLabel>
          <Card>
            {recap.signals.map((s) => (
              <SignalRow key={s.id} signal={s} compact onPress={() => onSelectSignal(s)} />
            ))}
          </Card>
        </>
      ) : null}

      <Text style={styles.honesty}>
        The timeline below is rule-based: deterministic logic over your stored
        records. The AI card (when the model is downloaded) summarizes only
        this day&apos;s evidence records on-device. No cloud.
      </Text>
      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 16 },
  chips: { marginBottom: 14, flexGrow: 0 },
  heroCard: {
    backgroundColor: theme.cardSoft,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 18,
    marginBottom: 14,
  },
  heroDate: {
    color: theme.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 2,
    textTransform: 'uppercase',
  },
  heroHeadline: {
    color: theme.text,
    fontSize: 22,
    fontWeight: '800',
    marginTop: 6,
    lineHeight: 28,
  },
  badgeRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  statBox: {
    flexGrow: 1,
    flexBasis: '30%',
    backgroundColor: theme.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.borderSoft,
    padding: 12,
  },
  statValue: { color: theme.text, fontSize: 15, fontWeight: '800' },
  statLabel: { color: theme.textFaint, fontSize: 10, fontWeight: '700', marginTop: 4, letterSpacing: 0.6, textTransform: 'uppercase' },
  lineRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 6 },
  lineDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: theme.violet, marginTop: 6 },
  lineText: { color: theme.textDim, fontSize: 13, flex: 1, lineHeight: 18 },
  empty: { paddingVertical: 30, alignItems: 'center' },
  emptyText: { color: theme.textDim, fontSize: 13, textAlign: 'center', maxWidth: 300, lineHeight: 19 },
  honesty: {
    color: theme.textFaint,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 16,
    fontStyle: 'italic',
  },
});
