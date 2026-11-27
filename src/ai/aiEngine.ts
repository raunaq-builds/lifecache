/**
 * On-device AI engine: llama.rn context over the user's own records.
 * Loaded lazily, released on memory failure, cancellable, and every caller
 * falls back to the labeled rule engine when the model is absent.
 */
import { Signal } from '../types';
import { buildAskPrompt, buildRecapPrompt } from '../engine/aiPrompt';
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

export function cancelGeneration(): void {
  try {
    ctx?.stopCompletion()?.catch(() => {});
  } catch {
    // no active context: cancel is a no-op
  }
}

const GEN_PARAMS = { n_predict: 220, temperature: 0.2, top_p: 0.9 };

async function generate(system: string, user: string, truncated: boolean, recordCount: number): Promise<GenResult> {
  if (!(await ensureEngine()) || !ctx) throw new Error('Model unavailable');
  setState('busy');
  const started = Date.now();
  try {
    const fmt = (await ctx.getFormattedChat([
      { role: 'system', content: system },
      { role: 'user', content: user },
    ])) as import('llama.rn').JinjaFormattedChatResult;
    const res = await ctx.completion({
      ...GEN_PARAMS,
      prompt: fmt.prompt,
      ...(fmt.chat_parser ? { chat_parser: fmt.chat_parser } : {}),
      ...(fmt.generation_prompt ? { generation_prompt: fmt.generation_prompt } : {}),
      ...(fmt.additional_stops?.length ? { stop: fmt.additional_stops } : {}),
    });
    const ms = Date.now() - started;
    const tps = res.timings?.predicted_per_second ?? 0;
    return { text: (res.text ?? '').trim(), tokensPerSec: tps, ms, truncatedInput: truncated, recordCount };
  } finally {
    setState(ctx ? 'idle' : 'error');
  }
}

export async function generateAskAnswer(question: string, records: Signal[], now: number): Promise<GenResult> {
  const p = buildAskPrompt(question, records, now);
  return generate(p.system, p.user, p.truncated, p.recordCount);
}

export async function generateRecap(dayLabel: string, records: Signal[], now: number): Promise<GenResult> {
  const p = buildRecapPrompt(dayLabel, records, now);
  return generate(p.system, p.user, p.truncated, p.recordCount);
}

export { MODEL };
