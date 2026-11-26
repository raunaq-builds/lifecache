import React, { useMemo } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { Signal, EventCluster } from '../types';
import { theme } from '../theme';
import { clusterSignals } from '../engine/cluster';
import { detectContradictions, inferGaps } from '../engine/inference';
import { DAY_MS, dayStart, fmtDateLabel, fmtTime } from '../engine/recap';
import { Card, SectionLabel } from '../components/ui';
import { SignalRow } from '../components/SignalRow';
import { DEMO_NOTE } from '../data/demoSeed';

interface DayView {
  day: number;
  clusters: EventCluster[];
  inferred: Signal[];
}

export function TimelineScreen({
  signals,
  onSelectSignal,
  isDemo,
}: {
  signals: Signal[];
  onSelectSignal: (s: Signal) => void;
  isDemo: boolean;
}) {
  const now = Date.now();
  const evidence = useMemo(
    () => signals.filter((s) => s.source !== 'inferred'),
    [signals],
  );
  const contradictions = useMemo(() => detectContradictions(evidence), [evidence]);
  const inferredAll = useMemo(() => inferGaps(evidence, now), [evidence, now]);

  const days: DayView[] = useMemo(() => {
    const daySet = new Set<number>();
    for (const s of evidence) daySet.add(dayStart(s.timestamp));
    for (const s of inferredAll) daySet.add(dayStart(s.timestamp));
    return [...daySet]
      .sort((a, b) => b - a)
      .map((d) => ({
        day: d,
        clusters: clusterSignals(
          evidence.filter((s) => s.timestamp >= d && s.timestamp < d + DAY_MS),
        ),
        inferred: inferredAll.filter(
          (s) => s.timestamp >= d && s.timestamp < d + DAY_MS,
        ),
      }));
  }, [evidence, inferredAll]);

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      {isDemo ? (
        <View style={styles.demoNote}>
          <Text style={styles.demoNoteText}>🧭 {DEMO_NOTE}</Text>
        </View>
      ) : null}

      {contradictions.length > 0 ? (
        <View style={styles.contraWrap}>
          <SectionLabel>Contradictions detected</SectionLabel>
          {contradictions.map((c) => (
            <View key={c.id} style={styles.contraCard}>
              <Text style={styles.contraTitle}>⚠️ {c.reason}</Text>
              <Text style={styles.contraHint}>{c.suggestion}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {days.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyIcon}>🛰️</Text>
          <Text style={styles.emptyTitle}>No records yet</Text>
          <Text style={styles.emptyText}>
            Add your first signal from the + tab: a photo, a place, a note.
            LifeCache starts reconstructing as soon as real data lands.
          </Text>
        </View>
      ) : (
        days.map((d) => (
          <View key={d.day} style={styles.dayBlock}>
            <View style={styles.dayHeader}>
              <View style={styles.dayDot} />
              <Text style={styles.dayTitle}>{fmtDateLabel(d.day, now)}</Text>
              <Text style={styles.dayCount}>
                {d.clusters.reduce((n, c) => n + c.signals.length, 0)} signals
              </Text>
            </View>

            {d.clusters.map((c) => (
              <View key={c.id} style={styles.clusterWrap}>
                <View style={styles.rail}>
                  <View style={styles.railDot} />
                  <View style={styles.railLine} />
                </View>
                <View style={styles.clusterBody}>
                  <Card>
                    <View style={styles.clusterHead}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.clusterTime}>
                          {fmtTime(c.start)}
                          {c.end - c.start > 60000 ? ` – ${fmtTime(c.end)}` : ''}
                        </Text>
                        <Text style={styles.clusterTitle}>{c.title}</Text>
                      </View>
                      <Text style={styles.clusterCount}>
                        ×{c.signals.length}
                      </Text>
                    </View>
                    {c.signals.map((s) => (
                      <SignalRow
                        key={s.id}
                        signal={s}
                        compact
                        onPress={() => onSelectSignal(s)}
                      />
                    ))}
                  </Card>
                </View>
              </View>
            ))}

            {d.inferred.map((s) => (
              <View key={s.id} style={styles.clusterWrap}>
                <View style={styles.rail}>
                  <View style={[styles.railDot, styles.railDotInferred]} />
                  <View style={styles.railLine} />
                </View>
                <View style={styles.clusterBody}>
                  <SignalRow signal={s} onPress={() => onSelectSignal(s)} />
                </View>
              </View>
            ))}
          </View>
        ))
      )}
      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 16 },
  demoNote: {
    backgroundColor: theme.violet + '14',
    borderColor: theme.violet + '44',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  demoNoteText: { color: theme.textDim, fontSize: 12, lineHeight: 17 },
  contraWrap: { marginBottom: 16 },
  contraCard: {
    backgroundColor: theme.bad + '12',
    borderColor: theme.bad + '55',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  contraTitle: { color: theme.bad, fontSize: 13, fontWeight: '700', lineHeight: 18 },
  contraHint: { color: theme.textDim, fontSize: 12, marginTop: 4, lineHeight: 17 },
  empty: { alignItems: 'center', paddingVertical: 60, gap: 10 },
  emptyIcon: { fontSize: 40 },
  emptyTitle: { color: theme.text, fontSize: 18, fontWeight: '700' },
  emptyText: {
    color: theme.textDim,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 320,
  },
  dayBlock: { marginBottom: 10 },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 10,
    marginTop: 8,
  },
  dayDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.accent,
    shadowColor: theme.accent,
    shadowOpacity: 0.9,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  dayTitle: { color: theme.text, fontSize: 15, fontWeight: '800', flex: 1 },
  dayCount: { color: theme.textFaint, fontSize: 11, fontWeight: '600' },
  clusterWrap: { flexDirection: 'row', marginBottom: 10 },
  rail: { width: 22, alignItems: 'center' },
  railDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.violet,
    marginTop: 20,
  },
  railDotInferred: { backgroundColor: theme.inferred },
  railLine: { flex: 1, width: 1, backgroundColor: theme.border, marginTop: 4 },
  clusterBody: { flex: 1 },
  clusterHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 4,
    gap: 8,
  },
  clusterTime: {
    color: theme.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  clusterTitle: { color: theme.text, fontSize: 16, fontWeight: '800', marginTop: 2 },
  clusterCount: { color: theme.textFaint, fontSize: 12, fontWeight: '700' },
});
