import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  Pressable,
  Platform,
} from 'react-native';
import { Signal } from '../types';
import { theme } from '../theme';
import { answerQuery, QueryAnswer } from '../engine/query';
import { Card, Chip, SectionLabel, Badge } from '../components/ui';
import { isSampleSignal } from '../data/demoSeed';
import { SignalRow } from '../components/SignalRow';
import { asksForAggregate, wantsWholeDay } from '../engine/aiPrompt';
import { AiAnswer } from '../components/AiAnswer';
import { isModelReady, generateAskAnswer } from '../ai/aiEngine';
import { embedReady, embedQuestionAndRecords } from '../ai/embedder';
import { semanticAnswer, SemanticResult } from '../engine/semantic';
import { formatFreshLocation, latestFixAnswer, NowAnswer } from '../engine/nowIntent';
import { getCaptureState } from '../capture/captureState';
import * as Location from 'expo-location';
import { runSemBatch } from '../ai/semBatch';

const SUGGESTIONS = [
  'What happened last friday?',
  'Where was I on 20 nov?',
  'garage',
  'What did I do yesterday?',
  'photos in Mussoorie',
];

export function AskScreen({
  signals,
  onSelectSignal,
}: {
  signals: Signal[];
  onSelectSignal: (s: Signal) => void;
}) {
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<QueryAnswer | null>(null);
  const [asked, setAsked] = useState('');
  const [nowAns, setNowAns] = useState<NowAnswer | null>(null);
  const [liveLocation, setLiveLocation] = useState('');
  const [liveBusy, setLiveBusy] = useState(false);
  const [aiReady, setAiReady] = useState(false);
  const [aiRun, setAiRun] = useState<(() => Promise<import('../ai/aiEngine').GenResult>) | null>(null);
  const [aiRecords, setAiRecords] = useState<Signal[]>([]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    isModelReady().then(setAiReady).catch(() => setAiReady(false));
  }, []);

  const [unknownWord, setUnknownWord] = useState<string | null>(null);
  const [rulesOnly, setRulesOnly] = useState(false);
  const [partial, setPartial] = useState(false);
  const [sem, setSem] = useState<{ phase: 'off' | 'running' | 'done' | 'failed'; res?: SemanticResult; ms?: number }>({ phase: 'off' });
  const [batchMsg, setBatchMsg] = useState('');
  const [askVersion, setAskVersion] = useState(0);
  const askSeq = useRef(0);

  const semHides = sem.phase === 'running' || (sem.phase === 'done' && !!sem.res && sem.res.mode !== 'day');
  const ask = (q: string) => {
    if (!q.trim()) return;
    if (q.trim() === 'lcsembatch') {
      // Evaluation hook: runs the fixed question set through the semantic path, SAMPLE records only.
      if (signals.length > 0 && signals.every(isSampleSignal)) {
        runSemBatch(signals, setBatchMsg).catch((e) => setBatchMsg('Batch failed: ' + String(e?.message ?? e)));
      } else setBatchMsg('Batch not run: only for the built-in SAMPLE records.');
      return;
    }
    const seq = ++askSeq.current;
    setAskVersion(seq);
    setLiveLocation('');
    const na = latestFixAnswer(q, signals, Date.now());
    setNowAns(na);
    if (na) {
      // Current-location questions are answered from the newest recorded fix, never from keyword or semantic search.
      setSem({ phase: 'off' });
      setAnswer(null);
      setAsked(q);
      setAiRun(null);
      setAiRecords([]);
      return;
    }
    const a = answerQuery(q, signals, Date.now());
    // On device, hold the keyword view back from the first frame so it never flashes beside the semantic card.
    setSem({ phase: Platform.OS !== 'web' ? 'running' : 'off' });
    if (Platform.OS !== 'web') {
      embedReady().then(async (ok) => {
        if (seq !== askSeq.current) return;
        if (!ok) { setSem({ phase: 'off' }); return; }
        const now = Date.now();
        const e = await embedQuestionAndRecords(q, signals);
        if (seq !== askSeq.current) return;
        if (!e.ok || !e.qVec || !e.vecs) { setSem({ phase: 'failed' }); return; }
        const ranked = semanticAnswer(q, signals, now, e.qVec, e.vecs);
        setSem({ phase: 'done', res: ranked, ms: e.ms });
        // Use the existing guarded semantic result, without removing intent
        // words or treating a suggested match as confirmed evidence.
        if (ranked.mode === 'ranked') {
          if (ranked.shown.length && aiReady && !a.unsupported.length && !wantsWholeDay(q) && !asksForAggregate(q) &&
              ranked.shown.every((s) => s.source !== 'inferred' && s.timeBasis !== 'saved')) {
            setAiRecords(ranked.shown);
            setAiRun(() => () => generateAskAnswer(q, ranked.shown, Date.now()));
          } else {
            setAiRecords([]);
            setAiRun(null);
          }
        }
      }).catch(() => seq === askSeq.current && setSem({ phase: 'failed' }));
    }
    setAnswer(a);
    setAsked(q);
    // AI answers use the same matched records the rules engine found -
    // the model only restates what is in front of it. With zero matches
    // the model gets an empty record list and must say so (honesty test).
    // React treats a function passed to setState as an updater and CALLS it,
    // so wrap it: the state must hold the runner, not the result of running it.
    const unk = a.unsupported.length ? a.unsupported.join(', ') : null;
    setUnknownWord(unk);
    const whole = wantsWholeDay(q);
    setRulesOnly(whole && !unk);
    setPartial(a.partial);
    // A generated answer must not turn an inferred transcript or an unknown
    // capture time into a claimed fact. Those records remain visible below.
    const unsafeForTimedProse = a.matched.some((s) => s.source === 'inferred' || s.timeBasis === 'saved');
    setAiRecords(a.matched);
    setAiRun(() => (aiReady && a.matched.length > 0 && !unk && !whole && !a.partial && !unsafeForTimedProse && !asksForAggregate(q) ? () => generateAskAnswer(q, a.matched, Date.now()) : null));
  };

  const readCurrentLocation = async () => {
    const seq = askSeq.current;
    if (getCaptureState().pauseAll) { setLiveLocation('Capture is paused. Resume it in Data before requesting a fresh location.'); return; }
    const generation = getCaptureState().pauseGeneration;
    setLiveBusy(true);
    setLiveLocation('Getting a fresh location on this device…');
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) { if (seq === askSeq.current) setLiveLocation('Location permission was not granted. The saved fix above is unchanged.'); return; }
      if (seq !== askSeq.current) return;
      if (getCaptureState().pauseAll || getCaptureState().pauseGeneration !== generation) { setLiveLocation('Capture was paused; no fresh location was requested.'); return; }
      const fix = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 20000)),
      ]);
      if (seq !== askSeq.current) return;
      if (getCaptureState().pauseAll || getCaptureState().pauseGeneration !== generation) { setLiveLocation('Capture was paused; the fresh location was discarded.'); return; }
      const text = fix && formatFreshLocation({ latitude: fix.coords.latitude, longitude: fix.coords.longitude, accuracy: fix.coords.accuracy, timestamp: fix.timestamp }, Date.now());
      setLiveLocation(text || 'A fresh location was unavailable or too old. Try again outdoors with location enabled.');
    } catch {
      if (seq === askSeq.current) setLiveLocation('Could not get a fresh location. Check device location settings and try again.');
    } finally {
      setLiveBusy(false);
    }
  };

  // Deep link: #ask?q=garage runs the question on load (web).
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current || Platform.OS !== 'web' || typeof window === 'undefined') return;
    booted.current = true;
    const m = window.location.hash.match(/[?&]q=([^&]+)/);
    if (m) {
      const q = decodeURIComponent(m[1]);
      void Promise.resolve().then(() => { setText(q); ask(q); });
    }
  }, [signals, aiReady]);

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>Ask your timeline</Text>
      <Text style={styles.sub}>
        Reconstructs an answer from your stored records. Direct evidence and
        inference are never mixed up.
      </Text>

      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder="What happened during the garage stop?"
          placeholderTextColor={theme.textFaint}
          onSubmitEditing={() => ask(text)}
          returnKeyType="search"
        />
        <Pressable style={styles.goBtn} onPress={() => ask(text)}>
          <Text style={styles.goText}>➜</Text>
        </Pressable>
      </View>

      {batchMsg ? <Text style={{ color: theme.inferred, fontSize: 13, marginBottom: 8 }}>{batchMsg}</Text> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips}>
        {SUGGESTIONS.map((s) => (
          <Chip key={s} label={s} onPress={() => { setText(s); ask(s); }} />
        ))}
      </ScrollView>

      {nowAns ? (
        <View style={styles.answerHead}>
          <Text style={styles.answerHeadline}>{nowAns.headline}</Text>
          {nowAns.lines.map((l, i) => (
            <Text key={i} style={styles.emptyText}>{l}</Text>
          ))}
          {nowAns.kind === 'fix' ? <Badge label="EVIDENCE: RECORDED FIX" color={theme.evidence} filled /> : null}
          <Pressable style={styles.freshBtn} disabled={liveBusy} onPress={() => { void readCurrentLocation(); }} accessibilityRole="button" accessibilityLabel="Get a fresh location">
            <Text style={styles.goText}>{liveBusy ? 'Getting location…' : 'Get fresh location'}</Text>
          </Pressable>
          <Text style={styles.emptyText}>Foreground only; not saved.</Text>
          {liveLocation ? <Text style={styles.emptyText}>{liveLocation}</Text> : null}
        </View>
      ) : null}
      {answer ? (
        <View>
          <SectionLabel>{asked}</SectionLabel>
          {asksForAggregate(asked) ? <Text style={styles.emptyText}>Amounts and distances are shown as individual records; overlapping or cumulative figures are not added together.</Text> : null}
          {sem.phase !== 'running' && !(sem.phase === 'done' && sem.res?.mode === 'abstain') && (sem.phase === 'done' && sem.res && sem.res.mode === 'ranked' ? sem.res.shown : answer.matched).some(isSampleSignal) ? (
            <Text style={{ color: theme.inferred, fontSize: 12, marginBottom: 8 }}>
              SAMPLE DATA: the records shown are the built-in sample journey, not your own captures.
            </Text>
          ) : null}
          {!semHides && aiReady && !aiRun && answer.matched.some((s) => s.source === 'inferred' || s.timeBasis === 'saved') ? (
            <Text style={styles.emptyText}>Showing the records separately: an inferred item or unknown capture time should not be presented as a confirmed event.</Text>
          ) : null}
          {!semHides && aiReady && answer.matched.length > 0 && unknownWord ? (
            <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>
              {`AI not run: no record mentions "${unknownWord}", so the records below only partly match and cannot answer the whole question.`}
            </Text>
          ) : null}
          {!semHides && aiReady && answer.matched.length > 0 && rulesOnly ? (
            <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>
              Rules answer, not AI: whole-day questions are answered from your records directly because the small on-device model cannot summarise a day reliably.
            </Text>
          ) : null}
          {!semHides && aiReady && answer.matched.length > 0 && partial && !unknownWord ? (
            <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>
              AI not run: no single record matches every part of the question; these records match only part of it.
            </Text>
          ) : null}
          {!semHides && aiReady && answer.matched.length === 0 && !aiRun ? (
            <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>
              AI not run: no stored records match this question, so there is nothing to ground an answer in.
            </Text>
          ) : null}
          {sem.phase === 'running' ? (
            <Card style={{ marginBottom: 12 }}><Text style={styles.emptyText}>AI semantic search running on this device...</Text></Card>
          ) : null}
          {sem.phase === 'failed' ? (
            <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>AI semantic search could not run; showing keyword results only.</Text>
          ) : null}
          {sem.phase === 'done' && sem.res ? (
            <Card style={{ marginBottom: 12 }}>
              <Text style={styles.semTag}>{sem.res.mode === 'abstain' ? 'AI SEMANTIC SEARCH · NO CONFIDENT MATCH' : sem.res.mode === 'day' ? 'DAY FROM YOUR RECORDS' : 'AI SUGGESTED MATCH · A GUESS, NOT CONFIRMED'}</Text>
              {sem.res.mode === 'abstain' ? (
                <Text style={styles.emptyText}>{sem.res.reason} Nothing is claimed and no records are listed.</Text>
              ) : (
                <>
                  {sem.res.note ? <Text style={styles.emptyText}>{sem.res.note}</Text> : null}
                  {sem.res.mode === 'ranked' ? (
                    <Text style={styles.emptyText}>Closest record{sem.res.shown.length > 1 ? 's' : ''} by meaning (on-device search, not generated text). It may be wrong: check the record itself.{sem.ms ? ` ${(sem.ms / 1000).toFixed(1)}s.` : ''}</Text>
                  ) : null}
                  {sem.res.shown.map((s2, i) => (
                    <SignalRow key={s2.id} signal={s2} onPress={() => onSelectSignal(s2)} />
                  ))}
                </>
              )}
            </Card>
          ) : null}
          {aiRun && (!semHides || (sem.phase === 'done' && sem.res?.mode === 'ranked')) ? <AiAnswer key={`${asked}-${aiRecords.map((s) => s.id).join(',')}-${askVersion}`} autoStart run={aiRun} recordHint={aiRecords.length} sampleHint={aiRecords.filter(isSampleSignal).length} /> : null}
          {semHides ? null : (<>
          <View style={styles.answerHead}>
            <Text style={styles.answerDate}>{answer.dateLabel}</Text>
            <Text style={styles.answerHeadline}>{answer.headline}</Text>
            {answer.matched.length > 0 ? (
              <View style={styles.badgeRow}>
                <Badge label={`${answer.evidenceCount} EVIDENCE`} color={theme.evidence} filled />
                {answer.inferredCount > 0 ? (
                  <Badge label={`${answer.inferredCount} INFERRED`} color={theme.inferred} />
                ) : null}
              </View>
            ) : null}
          </View>

          {answer.emptyText ? (
            <Card>
              <Text style={styles.emptyText}>{answer.emptyText}</Text>
            </Card>
          ) : (
            <>
              {answer.recapLines.length > 0 ? (
                <Card style={{ marginBottom: 12 }}>
                  {answer.recapLines.map((l, i) => (
                    <Text key={i} style={styles.recapLine}>
                      {l}
                    </Text>
                  ))}
                </Card>
              ) : null}
              <Card>
                {answer.matched.map((s) => (
                  <SignalRow key={s.id} signal={s} onPress={() => onSelectSignal(s)} />
                ))}
              </Card>
            </>
          )}
          </>)}
        </View>
      ) : (
        <View style={styles.hint}>
          <Text style={styles.hintIcon}>✦</Text>
          <Text style={styles.hintText}>
            {'Try "what happened last friday", "where was I on 20 nov", or a word like "garage".'}
          </Text>
        </View>
      )}

      <Text style={styles.honesty}>
        Search runs on this device and never uses the cloud. When the on-device
        search is ready it ranks records by meaning and may suggest a record or
        say it has no confident match; a suggestion is a guess, not a confirmed
        answer. Day questions use date logic over your records. Source reliability
        labels describe how a record was captured, not how sure an answer is.
      </Text>
      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 16 },
  title: { color: theme.text, fontSize: 24, fontWeight: '800' },
  sub: { color: theme.textDim, fontSize: 13, marginTop: 6, lineHeight: 18, marginBottom: 16 },
  inputRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  input: {
    flex: 1,
    backgroundColor: theme.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  goBtn: {
    width: 48,
    borderRadius: 14,
    backgroundColor: theme.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goText: { color: '#071018', fontSize: 18, fontWeight: '800' },
  freshBtn: { alignSelf: 'flex-start', backgroundColor: theme.accent, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, marginTop: 12 },
  chips: { marginBottom: 16, flexGrow: 0 },
  answerHead: {
    backgroundColor: theme.cardSoft,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    padding: 14,
    marginBottom: 12,
  },
  answerDate: {
    color: theme.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.5,
    textTransform: 'uppercase',
  },
  answerHeadline: { color: theme.text, fontSize: 18, fontWeight: '800', marginTop: 4 },
  badgeRow: { flexDirection: 'row', gap: 8, marginTop: 10 },
  recapLine: { color: theme.textDim, fontSize: 13, lineHeight: 20 },
  emptyText: { color: theme.textDim, fontSize: 13, lineHeight: 19 },
  semTag: { color: theme.violet, fontSize: 11, fontWeight: '800', letterSpacing: 1, marginBottom: 6 },
  hint: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  hintIcon: { fontSize: 30, color: theme.violet },
  hintText: { color: theme.textFaint, fontSize: 12, textAlign: 'center', maxWidth: 280, lineHeight: 18 },
  honesty: { color: theme.textFaint, fontSize: 11, lineHeight: 16, marginTop: 16, fontStyle: 'italic' },
});
