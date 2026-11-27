import { Signal } from '../types';
import { answerQuery } from '../engine/query';
import { retrieveParsed, parseModelQuery } from '../engine/aiParse';
import { generateParse } from './aiEngine';

/** Fixed question set for the one-session feasibility batch. SAMPLE records only. */
export const BATCH_NOW = Date.parse('2026-11-25T12:00:00+05:30'); // Wednesday
export const BATCH_QUESTIONS: string[] = [
  'garage',
  'photos on saturday',
  'voice notes',
  'How much did I pay the mechanic?',
  'Where did we spend the night?',
  'Which day did I see the waterfall?',
  'Who did I tell that we arrived safely?',
  'How much did we spend on petrol?',
  'When did the car break down?',
  'How much was the hotel bill?',
  'What did I do last weekend?',
  'What happened 5 days ago?',
  'What happened on the 21st?',
  'teen din pehle kya hua?',
  'voice note from 3 days ago',
  'What did I do the day after the breakdown?',
  'Did my boss call me?',
  'Did I visit the Taj Mahal?',
  'What did I do yesterday?',
];

const emit = (o: unknown) => {
  const s = JSON.stringify(o);
  for (let i = 0; i < s.length; i += 700) console.warn(`[LC-PB] ${i / 700}:${s.slice(i, i + 700)}`);
};

export async function runBatch(signals: Signal[], onProgress: (t: string) => void): Promise<void> {
  const brief = (xs: Signal[]) => xs.map((s) => s.id.replace('demo-', '') + ' ' + s.title);
  console.warn(`[LC-PB] START n=${BATCH_QUESTIONS.length} records=${signals.length} tz=${Intl.DateTimeFormat().resolvedOptions().timeZone}`);
  for (let i = 0; i < BATCH_QUESTIONS.length; i++) {
    const q = BATCH_QUESTIONS[i];
    onProgress(`Batch ${i + 1}/${BATCH_QUESTIONS.length}: ${q}`);
    const base = answerQuery(q, signals, BATCH_NOW);
    let raw = '', ms = 0, err: string | null = null;
    try {
      const g = await generateParse(q, BATCH_NOW);
      raw = g.raw; ms = g.ms;
    } catch (e) {
      err = String((e as Error)?.message ?? e);
    }
    const parsed = raw ? parseModelQuery(raw) : null;
    const asst = parsed ? retrieveParsed(parsed, signals) : null;
    emit({
      i: i + 1, q, ms, raw, err,
      parsed,
      rules: { label: base.dateLabel, unsupported: base.unsupported, partial: base.partial, matched: brief(base.matched) },
      assisted: asst ? { note: asst.note, matched: brief(asst.records) } : null,
    });
  }
  console.warn('[LC-PB] DONE');
  onProgress('BATCH DONE: results are in the device log (synthetic SAMPLE records only).');
}
