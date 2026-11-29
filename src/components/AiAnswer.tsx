import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ActivityIndicator } from 'react-native';
import { theme } from '../theme';
import { Card, Badge } from './ui';
import { GenResult, cancelGeneration } from '../ai/aiEngine';

/**
 * AI answer card shared by Ask and Recap. Everything it shows comes from a
 * real llama.rn generation over the caller-supplied records; it is always
 * labeled "AI (on-device)" and reports how many records the model saw.
 */
export function AiAnswer({
  run,
  recordHint,
  sampleHint = 0,
  autoStart = false,
}: {
  run: () => Promise<GenResult>;
  recordHint: number;
  /** how many of the records are seeded sample data, not the user's own */
  sampleHint?: number;
  autoStart?: boolean;
}) {
  const [phase, setPhase] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [result, setResult] = useState<GenResult | null>(null);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  const running = useRef(false);
  const runSeq = useRef(0);
  const runRef = useRef(run);

  useEffect(() => {
    runRef.current = run;
  }, [run]);

  const start = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const seq = ++runSeq.current;
    setPhase('loading');
    setError('');
    try {
      const r = await runRef.current();
      if (!mounted.current || seq !== runSeq.current) return;
      if (!r.text) {
        setPhase('error');
        setError('The model returned an empty answer. The rules answer below still applies.');
        return;
      }
      setResult(r);
      setPhase('done');
    } catch (e) {
      if (!mounted.current || seq !== runSeq.current) return;
      console.warn('[LC-AI] answer unavailable');
      setPhase('error');
      setError(
        e instanceof Error && e.message
          ? (/failed the check/.test(e.message) ? `The AI answer could not be verified. ${e.message}` : `AI could not run: ${e.message}`)
          : 'AI could not run on this device (memory or model error). The rules answer below still applies.',
      );
    } finally { running.current = false; }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const timer = autoStart ? setTimeout(() => { void start(); }, 0) : null;
    return () => {
      if (timer) clearTimeout(timer);
      mounted.current = false;
      runSeq.current += 1;
      if (running.current) cancelGeneration();
    };
  }, [autoStart, start]);

  const cancel = () => {
    runSeq.current += 1;
    cancelGeneration();
    setPhase('idle');
  };

  return (
    <Card style={{ marginBottom: 12 }}>
      <View style={styles.head}>
        <Badge label="AI (ON-DEVICE)" color={theme.violet} filled />
        <Text style={styles.grounded}>grounded in {recordHint} record{recordHint === 1 ? '' : 's'}{sampleHint > 0 ? ` (${sampleHint} SAMPLE)` : ''}</Text>
      </View>
      {phase === 'idle' ? (
        <Pressable style={styles.btn} onPress={start}>
          <Text style={styles.btnText}>✦ Generate AI answer</Text>
        </Pressable>
      ) : null}
      {phase === 'loading' ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={theme.violet} />
          <Text style={styles.loadingText}>Thinking on-device…</Text>
          <Pressable style={styles.cancelBtn} onPress={cancel}>
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </View>
      ) : null}
      {phase === 'done' && result ? (
        <>
          <Text style={styles.answer} testID="ai-answer-text">{result.text}</Text>
          <Text style={styles.meta}>
            {`${(result.ms / 1000).toFixed(1)}s · ${result.tokensPerSec > 0 ? `${result.tokensPerSec.toFixed(1)} tok/s · ` : ''}on this device`}
            {result.truncatedInput ? ` · model saw the ${result.recordCount} most relevant records` : ''}
          </Text>
        </>
      ) : null}
      {phase === 'error' ? <Text style={styles.error}>{error}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  grounded: { color: theme.textFaint, fontSize: 11 },
  btn: {
    alignSelf: 'flex-start',
    backgroundColor: theme.accentSoft,
    borderWidth: 1,
    borderColor: theme.accent,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  btnText: { color: theme.accent, fontSize: 13, fontWeight: '800' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  loadingText: { color: theme.textDim, fontSize: 13, flex: 1 },
  cancelBtn: {
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  cancelText: { color: theme.textDim, fontSize: 12, fontWeight: '700' },
  answer: { color: theme.text, fontSize: 14, lineHeight: 21 },
  meta: { color: theme.textFaint, fontSize: 11, marginTop: 8 },
  error: { color: '#FCA5A5', fontSize: 12, lineHeight: 17 },
});
