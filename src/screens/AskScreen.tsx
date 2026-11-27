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
import { wantsWholeDay } from '../engine/aiPrompt';
import { AiAnswer } from '../components/AiAnswer';
import { isModelReady, generateSelectAnswer } from '../ai/aiEngine';
import { runBatch } from '../ai/parseBatch';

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
  const [aiReady, setAiReady] = useState(false);
  const [aiRun, setAiRun] = useState<(() => Promise<import('../ai/aiEngine').GenResult>) | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    isModelReady().then(setAiReady).catch(() => setAiReady(false));
  }, []);

  const [unknownWord, setUnknownWord] = useState<string | null>(null);
  const [rulesOnly, setRulesOnly] = useState(false);
  const [partial, setPartial] = useState(false);
  const [batchMsg, setBatchMsg] = useState('');

  const ask = (q: string) => {
    if (!q.trim()) return;
    if (q.trim() === 'lcbatchrun') {
      // EXPERIMENT hook (exp-parse): one-session query-understanding batch, SAMPLE records only.
      if (aiReady && signals.length > 0 && signals.every(isSampleSignal)) {
        runBatch(signals, setBatchMsg).catch((e) => setBatchMsg('Batch failed: ' + String(e?.message ?? e)));
      } else setBatchMsg('Batch not run: needs the downloaded model and only SAMPLE records.');
      return;
    }
    const a = answerQuery(q, signals, Date.now());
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
    setAiRun(() => (aiReady && a.matched.length > 0 && !unk && !whole && !a.partial ? () => generateSelectAnswer(q, a.matched, Date.now()) : null));
  };

  // Deep link: #ask?q=garage runs the question on load (web).
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current || Platform.OS !== 'web' || typeof window === 'undefined') return;
    booted.current = true;
    const m = window.location.hash.match(/[?&]q=([^&]+)/);
    if (m) {
      const q = decodeURIComponent(m[1]);
      setText(q);
      ask(q);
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

      {answer ? (
        <View>
          <SectionLabel>{asked}</SectionLabel>
          {answer.matched.some(isSampleSignal) ? (
            <Text style={{ color: theme.inferred, fontSize: 12, marginBottom: 8 }}>
              SAMPLE DATA: {answer.matched.filter(isSampleSignal).length} of {answer.matched.length} matched records are the built-in sample journey, not your own captures.
            </Text>
          ) : null}
          {aiReady && answer.matched.length > 0 && unknownWord ? (
            <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>
              AI not run: no record mentions "{unknownWord}", so the records below only partly match and cannot answer the whole question.
            </Text>
          ) : null}
          {aiReady && answer.matched.length > 0 && rulesOnly ? (
            <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>
              Rules answer, not AI: whole-day questions are answered from your records directly because the small on-device model cannot summarise a day reliably.
            </Text>
          ) : null}
          {aiReady && answer.matched.length > 0 && partial && !unknownWord ? (
            <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>
              AI not run: no single record matches every part of the question; these records match only part of it.
            </Text>
          ) : null}
          {aiReady && answer.matched.length === 0 ? (
            <Text style={{ color: theme.textDim, fontSize: 12, marginBottom: 8 }}>
              AI not run: no stored records match this question, so there is nothing to ground an answer in.
            </Text>
          ) : null}
          {aiRun ? <AiAnswer label="AI-SELECTED · RECORD-QUOTED" key={`${asked}-${answer.matched.length}`} run={aiRun} recordHint={answer.matched.length} sampleHint={answer.matched.filter(isSampleSignal).length} /> : null}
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
        </View>
      ) : (
        <View style={styles.hint}>
          <Text style={styles.hintIcon}>✦</Text>
          <Text style={styles.hintText}>
            Try "what happened last friday", "where was I on 20 nov", or a word
            like "garage".
          </Text>
        </View>
      )}

      <Text style={styles.honesty}>
        The matching below is deterministic date + keyword logic over on-device
        records. The AI card (when the model is downloaded) restates only the
        matched records on-device and is labeled separately. No cloud.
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
  hint: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  hintIcon: { fontSize: 30, color: theme.violet },
  hintText: { color: theme.textFaint, fontSize: 12, textAlign: 'center', maxWidth: 280, lineHeight: 18 },
  honesty: { color: theme.textFaint, fontSize: 11, lineHeight: 16, marginTop: 16, fontStyle: 'italic' },
});
