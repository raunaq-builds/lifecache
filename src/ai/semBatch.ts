import { Signal } from '../types';
import { answerQuery } from '../engine/query';
import { semanticAnswer } from '../engine/semantic';
import { embedQuestionAndRecords } from './embedder';
import { SEM_QUESTIONS } from './semQuestions';

export const SEM_NOW = Date.parse('2026-11-25T12:00:00+05:30'); // Wednesday

const emit = (o: unknown) => {
  const s = JSON.stringify(o);
  for (let i = 0; i < s.length; i += 700) console.warn(`[LC-SB] ${i / 700}:${s.slice(i, i + 700)}`);
};

/** One session, fixed question list, SAMPLE records only. Prints full results to the device log. */
export async function runSemBatch(signals: Signal[], onProgress: (t: string) => void): Promise<void> {
  const brief = (xs: Signal[]) => xs.map((s) => s.id.replace('demo-', '') + ' ' + s.title);
  console.warn(`[LC-SB] START n=${SEM_QUESTIONS.length} records=${signals.length}`);
  for (let i = 0; i < SEM_QUESTIONS.length; i++) {
    const q = SEM_QUESTIONS[i];
    onProgress(`Batch ${i + 1}/${SEM_QUESTIONS.length}: ${q}`);
    const rules = answerQuery(q, signals, SEM_NOW);
    const e = await embedQuestionAndRecords(q, signals);
    if (!e.ok || !e.qVec || !e.vecs) { emit({ i: i + 1, q, err: 'embed failed' }); continue; }
    const r = semanticAnswer(q, signals, SEM_NOW, e.qVec, e.vecs);
    emit({ i: i + 1, q, ms: e.ms, mode: r.mode, reason: r.reason ?? null, scores: r.scores.map((x) => +x.toFixed(3)), shown: brief(r.shown), rules: brief(rules.matched) });
  }
  console.warn('[LC-SB] DONE');
  onProgress('BATCH DONE: results are in the device log (SAMPLE records only).');
}
