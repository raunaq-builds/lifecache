/**
 * On-device AI engine: llama.rn context over the user's own records.
 * Loaded lazily, released on memory failure, cancellable, and every caller
 * falls back to the labeled rule engine when the model is absent.
 */
import { Signal } from '../types';
import { MAX_CONTEXT_RECORDS, buildAskPrompt, buildRecapPrompt, validateAnswer, wantsWholeDay } from '../engine/aiPrompt';
import { buildSelectPrompt, composeAnswer, parseSelection, SELECT_GRAMMAR, verifySelection } from '../engine/aiSelect';
import { buildParseSystem, PARSE_GRAMMAR } from '../engine/aiParse';
import { getModelStatus, modelPath, MODEL } from './modelManager';
import { isSampleSignal } from '../data/demoSeed';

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
  const run = queueTail.then(() => generateInner(system, user, truncated, recordCount, check));
  queueTail = run.catch(() => undefined);
  const entry = { key, p: run };
  inflight = entry;
  const clear = () => {
    if (inflight === entry) inflight = null;
  };
  run.then(clear, clear);
  return run;
}

async function generateInner(system: string, user: string, truncated: boolean, recordCount: number, check?: (text: string, capped: boolean) => string | null): Promise<GenResult> {
  console.warn('[LC-AI] start');
  if (!(await ensureEngine()) || !ctx) {
    console.warn('[LC-AI] model unavailable (engine state ' + state + ')');
    throw new Error('Model unavailable');
  }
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
    stage = 'result';
    const ms = Date.now() - started;
    const tps = res.timings?.predicted_per_second ?? 0;
    console.warn(`[LC-AI] ok tokens=${streamed} ms=${ms} tps=${tps}`);
    const outText = (res.text ?? '').trim();
    const capped = streamed >= GEN_PARAMS.n_predict - 1 || (res as { stopped_limit?: number }).stopped_limit === 1;
    const bad = check ? check(outText, capped) : null;
    if (bad) {
      console.warn(`[LC-AI] rejected by fact check: ${bad} | text=${outText.slice(0, 240).replace(/\s+/g, ' ')}`);
      throw new Error(`The on-device model's answer failed the check against your records (${bad}), so it is not shown. The evidence below is still accurate.`);
    }
    return { text: outText, tokensPerSec: tps, ms, truncatedInput: truncated, recordCount };
  } catch (e) {
    const err = e as { message?: string; stack?: string };
    console.warn(`[LC-AI] FAIL stage=${stage} msg=${err?.message} stack=${(err?.stack ?? '').slice(0, 600)}`);
    throw new Error(`${stage}: ${err?.message ?? 'unknown error'}`);
  } finally {
    setState(ctx ? 'idle' : 'error');
  }
}

/**
 * Full input/output/verdict capture for SYNTHETIC demo records only (ids "demo-"),
 * in short chunks so logcat does not truncate. Real user records are never logged.
 */
function diagSynthetic(used: Signal[], user: string, out: string, verdict: string | null) {
  if (used.length === 0 || !used.every(isSampleSignal)) return;
  const emit = (tag: string, body: string) => {
    for (let i = 0; i < body.length; i += 700) console.warn(`[LC-AI-FULL] ${tag}[${i / 700}] ${body.slice(i, i + 700).replace(/\n/g, '\\n')}`);
  };
  emit('INPUT', user);
  emit('OUTPUT', out);
  console.warn(`[LC-AI-FULL] VERDICT ${verdict ?? 'accepted'}`);
}

export async function generateAskAnswer(question: string, records: Signal[], now: number): Promise<GenResult> {
  const p = buildAskPrompt(question, records, now);
  const used = [...records].sort((a, b) => a.timestamp - b.timestamp).slice(-MAX_CONTEXT_RECORDS);
  return generate(p.system, p.user, p.truncated, p.recordCount, (text, capped) => {
    const v = validateAnswer(text, used, { capped, mode: 'sentences', coverage: wantsWholeDay(question) });
    const verdict = v.ok ? null : (v.reason ?? 'failed');
    diagSynthetic(used, p.user, text, verdict);
    return verdict;
  });
}

/**
 * Experimental branch path: the model only SELECTS record numbers (grammar-
 * constrained); the shown text is composed from those records by code. Every
 * stage is logged for synthetic (SAMPLE) records: [LC-SEL].
 */
export async function generateSelectAnswer(question: string, records: Signal[], now: number): Promise<GenResult> {
  const p = buildSelectPrompt(question, records, now);
  const synthetic = p.used.length > 0 && p.used.every(isSampleSignal);
  if (!(await ensureEngine()) || !ctx) throw new Error('Model unavailable');
  setState('busy');
  const started = Date.now();
  try {
    const res = await ctx.completion(
      {
        n_predict: 24,
        temperature: 0,
        grammar: SELECT_GRAMMAR,
        messages: [
          { role: 'system', content: p.system },
          { role: 'user', content: p.user },
        ],
      } as never,
      () => {},
    );
    const ms = Date.now() - started;
    const raw = (res.text ?? '').trim();
    const sel = parseSelection(raw, p.used.length);
    if (synthetic) console.warn(`[LC-SEL] q="${question}" n=${p.used.length} ms=${ms} raw="${raw}" parsed=${JSON.stringify(sel)}`);
    if (sel === 'NONE') {
      if (synthetic) console.warn('[LC-SEL] verdict ABSTAIN (model said NONE)');
      throw new Error('The on-device model found no record that answers this, so no AI answer is shown. The matching records are listed below.');
    }
    if (sel === null) {
      if (synthetic) console.warn('[LC-SEL] verdict REJECT (not a valid selection)');
      throw new Error('The on-device model gave an unusable selection, so no AI answer is shown.');
    }
    const v = verifySelection(question, p.used, sel, now);
    if (synthetic) console.warn(`[LC-SEL] verdict ${v.ok ? 'ACCEPT' : 'REJECT ' + v.reason} selected=${JSON.stringify(v.selected.map((s) => s.title))}`);
    if (!v.ok) throw new Error(`The AI's selection failed the check against your question (${v.reason}), so it is not shown.`);
    const text = composeAnswer(v.selected, now);
    if (synthetic) console.warn(`[LC-SEL] shown=${JSON.stringify(text)}`);
    return { text, tokensPerSec: res.timings?.predicted_per_second ?? 0, ms, truncatedInput: records.length > p.used.length, recordCount: p.used.length };
  } finally {
    setState(ctx ? 'idle' : 'error');
  }
}

export async function generateParse(question: string, now: number): Promise<{ raw: string; ms: number }> {
  if (!(await ensureEngine()) || !ctx) throw new Error('Model unavailable');
  setState('busy');
  const started = Date.now();
  try {
    const res = await ctx.completion(
      {
        n_predict: 110,
        temperature: 0,
        grammar: PARSE_GRAMMAR,
        messages: [
          { role: 'system', content: buildParseSystem(now) },
          { role: 'user', content: `Q: ${question}` },
        ],
      } as never,
      () => {},
    );
    return { raw: (res.text ?? '').trim(), ms: Date.now() - started };
  } finally {
    setState(ctx ? 'idle' : 'error');
  }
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
