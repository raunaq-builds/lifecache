import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { hasSeenIntro, markIntroSeen } from '../onboarding';
import { Signal, EventCluster, Contradiction } from '../types';
import { theme, radius, typeScale } from '../theme';
import { clusterSignals } from '../engine/cluster';
import { detectContradictions, inferGaps } from '../engine/inference';
import { detectPlaceMismatches, eventConfidence, inferUnverifiedPlans } from '../engine/corroboration';
import { dayKeyInZone, dayStartInZone, deviceZone, fmtDateLabelZ, fmtTimeZ, greetingFor, zoneOf, zoneShort } from '../engine/tz';
import { buildDayItems } from '../engine/dayItems';
import { Card } from '../components/ui';
import { FadeIn } from '../components/motion';
import { SignalRow } from '../components/SignalRow';
import { DEMO_NOTE } from '../data/demoSeed';
import { useNow } from '../hooks/useNow';

interface DayView {
  day: number;
  tz: string;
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
  const now = useNow();
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [showIntro, setShowIntro] = useState(false);
  useEffect(() => {
    hasSeenIntro().then((seen) => setShowIntro(!seen));
  }, []);
  const dismissIntro = () => {
    setShowIntro(false);
    markIntroSeen();
  };
  const evidence = useMemo(
    () => signals.filter((s) => s.source !== 'inferred'),
    [signals],
  );
  const contradictions = useMemo(
    () => [...detectContradictions(evidence), ...detectPlaceMismatches(evidence)],
    [evidence],
  );
  const inferredAll = useMemo(
    () => [...inferGaps(evidence, now), ...inferUnverifiedPlans(evidence, now)],
    [evidence, now],
  );

  const days: DayView[] = useMemo(() => {
    // Group by calendar day in each record's own zone, so a Delhi trip
    // shows Delhi days even when the device sits in another zone.
    const refs = new Map<string, { day: number; tz: string }>();
    const addRef = (ts: number, tz: string) => {
      const key = `${tz}|${dayKeyInZone(ts, tz)}`;
      if (!refs.has(key)) refs.set(key, { day: dayStartInZone(ts, tz), tz });
    };
    for (const s of evidence) addRef(s.timestamp, zoneOf(s));
    for (const s of inferredAll) addRef(s.timestamp, zoneOf(s));
    return [...refs.values()]
      .sort((a, b) => b.day - a.day)
      .map((d) => ({
        day: d.day,
        tz: d.tz,
        clusters: clusterSignals(
          evidence.filter(
            (s) =>
              zoneOf(s) === d.tz &&
              dayKeyInZone(s.timestamp, d.tz) === dayKeyInZone(d.day, d.tz),
          ),
        ),
        inferred: inferredAll.filter(
          (s) =>
            zoneOf(s) === d.tz &&
            dayKeyInZone(s.timestamp, d.tz) === dayKeyInZone(d.day, d.tz),
        ),
      }));
  }, [evidence, inferredAll]);

  const totalRecords = evidence.length;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <FadeIn>
        <Text style={styles.heroKicker}>
          {greetingFor(now, evidence[evidence.length - 1] ? zoneOf(evidence[evidence.length - 1]) : deviceZone())}, Raunaq
        </Text>
        <Text style={styles.heroTitle}>Your journey</Text>
        <Text style={styles.heroSub}>
          {totalRecords > 0
            ? `${totalRecords} record${totalRecords === 1 ? '' : 's'} across ${days.length} day${days.length === 1 ? '' : 's'}`
            : 'Nothing captured yet'}
        </Text>
      </FadeIn>

      {showIntro ? (
        <FadeIn delay={60}>
          <View style={styles.introCard}>
            <Text style={styles.introTitle}>Welcome to LifeCache</Text>
            <Text style={styles.introText}>
              LifeCache rebuilds your days from records you give it. Three
              things to know:{'\n\n'}
              1. Your records stay on this device. No account, no tracking, and
              none of your records are uploaded. The only network use is the
              optional AI model download, which you start yourself.{'\n'}
              2. Capture is opt-in: location, new photos and screenshots, and
              phone calendar entries record only after you turn them on in the
              Data tab. Location shows a notification with pause controls.{'\n'}
              3. Guesses are always labeled INFERRED and kept separate from
              real evidence.
            </Text>
            <Pressable
              style={styles.introBtn}
              onPress={dismissIntro}
              accessibilityRole="button"
              accessibilityLabel="Got it, dismiss welcome"
            >
              <Text style={styles.introBtnText}>Got it</Text>
            </Pressable>
          </View>
        </FadeIn>
      ) : null}

      {isDemo ? (
        <FadeIn delay={80}>
          <View style={styles.demoNote}>
            <Text style={styles.demoNoteText}>🧭 {DEMO_NOTE}</Text>
          </View>
        </FadeIn>
      ) : null}

      {contradictions.length > 0 ? (
        <FadeIn delay={120}>
          <Pressable
            onPress={() => setIssuesOpen((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={`${contradictions.length} thing${contradictions.length === 1 ? '' : 's'} worth a look. Tap to ${issuesOpen ? 'hide' : 'review'}.`}
          >
            <View style={styles.contraCard}>
              <View style={styles.contraHead}>
                <Text style={styles.contraTitle}>
                  🌥 {contradictions.length === 1 ? 'One thing' : `${contradictions.length} things`} worth a look
                </Text>
                <Text style={styles.contraToggle}>{issuesOpen ? 'Hide' : 'Review'}</Text>
              </View>
              {issuesOpen
                ? contradictions.map((c) => (
                    <View key={c.id} style={styles.contraItem}>
                      <Text style={styles.contraReason}>{c.reason}</Text>
                      <Text style={styles.contraHint}>{c.suggestion}</Text>
                    </View>
                  ))
                : null}
            </View>
          </Pressable>
        </FadeIn>
      ) : null}

      {days.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyIcon}>🌱</Text>
          <Text style={styles.emptyTitle}>No records yet</Text>
          <Text style={styles.emptyText}>
            Add your first record from the + tab: a photo, a place, a note.
            LifeCache starts piecing your days together as soon as real data
            lands.
          </Text>
        </View>
      ) : (
        days.map((d, di) => (
          <FadeIn key={`${d.tz}|${d.day}`} delay={160 + di * 90} style={styles.dayBlock}>
            <View style={styles.dayHeader}>
              <View style={styles.dayDot} />
              <Text style={styles.dayTitle}>
                {fmtDateLabelZ(d.day, now, d.tz)}
                {d.tz !== deviceZone() ? ` · ${zoneShort(d.day, d.tz)}` : ''}
              </Text>
              <Text style={styles.dayCount}>
                {d.clusters.reduce((n, c) => n + c.signals.length, 0)} records
              </Text>
            </View>

            {buildDayItems(d.clusters, d.inferred).map((item) =>
              item.kind === 'cluster' ? (
                <View key={item.cluster.id} style={styles.clusterWrap}>
                  <View style={styles.rail}>
                    <View style={styles.railDot} />
                    <View style={styles.railLine} />
                  </View>
                  <View style={styles.clusterBody}>
                    <Card>
                      <View style={styles.clusterHead}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.clusterTime}>
                            {fmtTimeZ(item.cluster.start, d.tz)}
                            {item.cluster.end - item.cluster.start > 60000
                              ? ` – ${fmtTimeZ(item.cluster.end, d.tz)}`
                              : ''}
                          </Text>
                          <Text style={styles.clusterTitle}>{item.cluster.title}</Text>
                        </View>
                        <Text style={styles.clusterCount}>
                          ×{item.cluster.signals.length}
                        </Text>
                      </View>
                      <ConfidenceLine cluster={item.cluster} contradictions={contradictions} />
                      {item.cluster.signals.map((s) => (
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
              ) : (
                <View key={item.signal.id} style={styles.clusterWrap}>
                  <View style={styles.rail}>
                    <View style={[styles.railDot, styles.railDotInferred]} />
                    <View style={styles.railLine} />
                  </View>
                  <View style={styles.clusterBody}>
                    <SignalRow
                      signal={item.signal}
                      onPress={() => onSelectSignal(item.signal)}
                    />
                  </View>
                </View>
              ),
            )}
          </FadeIn>
        ))
      )}
      <View style={{ height: 48 }} />
    </ScrollView>
  );
}

function ConfidenceLine({
  cluster,
  contradictions,
}: {
  cluster: EventCluster;
  contradictions: Contradiction[];
}) {
  const c = eventConfidence(cluster, contradictions);
  const color = c.disputed ? theme.warn : c.score >= 0.75 ? '#6EE7B7' : theme.textDim;
  return (
    <View style={{ marginBottom: 6 }} accessibilityLabel={`Event confidence ${Math.round(c.score * 100)} percent, ${c.label}. ${c.reasons.join(' ')}`}>
      <Text style={{ color, fontSize: 12, fontWeight: '600' }}>
        Event confidence {Math.round(c.score * 100)}% · {c.label}
      </Text>
      <Text style={{ color: theme.textFaint, fontSize: 12, marginTop: 2 }}>{c.reasons.join(' ')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 20, paddingTop: 12 },
  heroKicker: {
    color: theme.accent,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  heroTitle: {
    color: theme.text,
    fontSize: typeScale.hero,
    fontWeight: '700',
    letterSpacing: -0.5,
    marginTop: 4,
  },
  heroSub: {
    color: theme.textDim,
    fontSize: 14,
    marginTop: 6,
    marginBottom: 18,
  },
  demoNote: {
    backgroundColor: theme.violet + '10',
    borderRadius: radius.md,
    padding: 14,
    marginBottom: 14,
  },
  introCard: {
    backgroundColor: theme.cardSoft,
    borderRadius: radius.lg,
    padding: 18,
    marginBottom: 14,
  },
  introTitle: { color: theme.text, fontSize: 17, fontWeight: '700' },
  introText: { color: theme.textDim, fontSize: 13, lineHeight: 20, marginTop: 8 },
  introBtn: {
    alignSelf: 'flex-start',
    backgroundColor: theme.accent,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 8,
    marginTop: 12,
  },
  introBtnText: { color: '#17131F', fontSize: 13, fontWeight: '700' },
  demoNoteText: { color: theme.textDim, fontSize: 12, lineHeight: 17 },
  contraCard: {
    backgroundColor: theme.warnSoft,
    borderRadius: radius.md,
    padding: 14,
    marginBottom: 16,
  },
  contraHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  contraTitle: { color: theme.warn, fontSize: 14, fontWeight: '600' },
  contraToggle: { color: theme.warn, fontSize: 12, fontWeight: '700', opacity: 0.8 },
  contraItem: { marginTop: 12 },
  contraReason: { color: theme.text, fontSize: 13, lineHeight: 18 },
  contraHint: { color: theme.textDim, fontSize: 12, marginTop: 3, lineHeight: 17 },
  empty: { alignItems: 'center', paddingVertical: 64, gap: 10 },
  emptyIcon: { fontSize: 40 },
  emptyTitle: { color: theme.text, fontSize: 18, fontWeight: '700' },
  emptyText: {
    color: theme.textDim,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 320,
  },
  dayBlock: { marginBottom: 12 },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
    marginTop: 6,
  },
  dayDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: theme.accent,
    shadowColor: theme.accent,
    shadowOpacity: 0.8,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  dayTitle: { color: theme.text, fontSize: 16, fontWeight: '700', flex: 1 },
  dayCount: { color: theme.textFaint, fontSize: 12, fontWeight: '500' },
  clusterWrap: { flexDirection: 'row', marginBottom: 12 },
  rail: { width: 22, alignItems: 'center' },
  railDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.accentDeep,
    marginTop: 22,
  },
  railDotInferred: { backgroundColor: theme.inferred },
  railLine: { flex: 1, width: 1.5, backgroundColor: theme.border, marginTop: 4 },
  clusterBody: { flex: 1 },
  clusterHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 6,
    gap: 10,
  },
  clusterTime: { color: theme.textFaint, fontSize: 12, fontWeight: '600' },
  clusterTitle: { color: theme.text, fontSize: 16, fontWeight: '600', marginTop: 2 },
  clusterCount: { color: theme.textFaint, fontSize: 13, fontWeight: '600', marginTop: 2 },
});
