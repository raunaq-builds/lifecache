/**
 * On-device AI engine: llama.rn context over the user's own records.
 * Loaded lazily, released on memory failure, cancellable, and every caller
 * falls back to the labeled rule engine when the model is absent.
 */
import { Signal } from '../types';
import { MAX_CONTEXT_RECORDS, buildAskPrompt, buildRecapPrompt, validateAnswer, wantsWholeDay } from '../engine/aiPrompt';
import { getModelStatus, modelPath, MODEL } from './modelManager';

export type EngineState = 'absent' | 'idle' | 'loading' | 'busy' | 'error';

export interface GenResult {
  text: string;
  tokensPerSec: number;
  ms: number;
  truncatedInput: boolean;
  recordCount: number;
}

type Listener = (s: EngineState) => void;

let ctx: import('llama.rn').LlamaContext | null = null;
let state: EngineState = 'absent';
const listeners = new Set<Listener>();

export function getEngineState(): EngineState {
  return state;
}
export function subscribeEngine(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function setState(s: EngineState) {
  state = s;
  for (const fn of [...listeners]) fn(s);
}

export async function isModelReady(): Promise<boolean> {
  const st = await getModelStatus();
  const ok = st.present && st.complete;
  if (!ok && ctx) await releaseEngine();
  if (!ok) setState('absent');
  return ok;
}

/** Load the model context. Never throws: returns false and sets 'error'. */
export async function ensureEngine(): Promise<boolean> {
  if (ctx) return true;
  if (state === 'loading') return false;
  if (!(await isModelReady())) return false;
  setState('loading');
  try {
    const { initLlama } = await import('llama.rn');
    ctx = await initLlama({
      model: modelPath(),
      n_ctx: 2048,
      n_batch: 512,
      use_mlock: false, // mlock fails on Android; keep paging allowed
    });
    setState('idle');
    return true;
  } catch {
    ctx = null;
    setState('error');
    return false;
  }
}

export async function releaseEngine(): Promise<void> {
  try {
    await ctx?.release();
  } catch {
    // release failures are non-fatal
  }
  ctx = null;
  const st = await getModelStatus();
  setState(st.present && st.complete ? 'idle' : 'absent');
}

let generationEpoch = 0;
export function cancelGeneration(): void {
  generationEpoch += 1;
  // A new request for the same prompt must not share a cancelled promise.
  inflight = null;
  try {
    ctx?.stopCompletion()?.catch(() => {});
  } catch {
    // no active context: cancel is a no-op
  }
}

const GEN_PARAMS = { n_predict: 400, temperature: 0.2, top_p: 0.9 };

let inflight: { key: string; p: Promise<GenResult> } | null = null;
let queueTail: Promise<unknown> = Promise.resolve();

/**
 * One generation at a time (the native context is single-threaded). The same
 * prompt asked twice shares one run; a different prompt waits its turn
 * instead of failing with "already running".
 */
function generate(system: string, user: string, truncated: boolean, recordCount: number, check?: (text: string, capped: boolean) => string | null): Promise<GenResult> {
  const key = `${system}\u0000${user}`;
  if (inflight && inflight.key === key) {
    console.warn('[LC-AI] same prompt already running: sharing its result');
    return inflight.p;
  }
  const epoch = generationEpoch;
  const run = queueTail.then(() => {
    if (epoch !== generationEpoch) throw new Error('Cancelled');
    return generateInner(system, user, truncated, recordCount, check, epoch);
  });
  queueTail = run.catch(() => undefined);
  const entry = { key, p: run };
  inflight = entry;
  const clear = () => {
    if (inflight === entry) inflight = null;
  };
  run.then(clear, clear);
  return run;
}

async function generateInner(system: string, user: string, truncated: boolean, recordCount: number, check: ((text: string, capped: boolean) => string | null) | undefined, epoch: number): Promise<GenResult> {
  console.warn('[LC-AI] start');
  if (!(await ensureEngine()) || !ctx) {
    console.warn('[LC-AI] model unavailable (engine state ' + state + ')');
    throw new Error('Model unavailable');
  }
  if (epoch !== generationEpoch) throw new Error('Cancelled');
  console.warn('[LC-AI] engine ready, calling completion');
  setState('busy');
  const started = Date.now();
  let stage = 'start';
  try {
    stage = 'completion';
    // Library-supported path: hand over chat messages and let llama.rn apply the
    // model's template natively. A token callback is passed so streaming is wired.
    let streamed = 0;
    const res = await ctx.completion(
      {
        ...GEN_PARAMS,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      },
      () => {
        streamed += 1;
      },
    );
    if (epoch !== generationEpoch) throw new Error('Cancelled');
    stage = 'result';
    const ms = Date.now() - started;
    const tps = res.timings?.predicted_per_second ?? 0;
    console.warn(`[LC-AI] ok tokens=${streamed} ms=${ms} tps=${tps}`);
    const outText = (res.text ?? '').trim();
    const capped = streamed >= GEN_PARAMS.n_predict - 1 || (res as { stopped_limit?: number }).stopped_limit === 1;
    const bad = check ? check(outText, capped) : null;
    if (bad) {
      // The generated text may contain private records; never send it to logs.
      console.warn('[LC-AI] answer rejected by fact check');
      throw new Error(`The on-device model's answer failed the check against your records (${bad}), so it is not shown. The evidence below is still accurate.`);
    }
    return { text: outText, tokensPerSec: tps, ms, truncatedInput: truncated, recordCount };
  } catch (e) {
    const err = e as { message?: string; stack?: string };
    console.warn(`[LC-AI] generation failed at ${stage}`);
    throw new Error(`${stage}: ${err?.message ?? 'unknown error'}`);
  } finally {
    setState(ctx ? 'idle' : 'error');
  }
}

export async function generateAskAnswer(question: string, records: Signal[], now: number): Promise<GenResult> {
  const p = buildAskPrompt(question, records, now);
  const used = [...records].sort((a, b) => a.timestamp - b.timestamp).slice(-MAX_CONTEXT_RECORDS);
  return generate(p.system, p.user, p.truncated, p.recordCount, (text, capped) => {
    const v = validateAnswer(text, used, { capped, mode: 'sentences', coverage: wantsWholeDay(question) });
    const verdict = v.ok ? null : (v.reason ?? 'failed');
    return verdict;
  });
}

export async function generateRecap(dayLabel: string, records: Signal[], now: number): Promise<GenResult> {
  const p = buildRecapPrompt(dayLabel, records, now);
  const used = [...records].sort((a, b) => a.timestamp - b.timestamp).slice(0, MAX_CONTEXT_RECORDS);
  return generate(p.system, p.user, p.truncated, p.recordCount, (text, capped) => {
    const v = validateAnswer(text, used, { capped, mode: 'sentences', coverage: true });
    return v.ok ? null : (v.reason ?? 'failed');
  });
}

export { MODEL };
