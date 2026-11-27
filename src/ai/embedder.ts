/**
 * On-device semantic search: a small sentence-embedding model run through
 * llama.rn (already in the app). It never generates text; it only turns a
 * question and each record into vectors so the closest records can be
 * suggested. Download-on-demand (about 25 MB), deletable, nothing leaves the phone.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { Signal } from '../types';
import { normalize, recordText } from '../engine/semantic';

export const EMBED_MODEL = {
  name: 'On-device search model',
  url: 'https://huggingface.co/second-state/All-MiniLM-L6-v2-Embedding-GGUF/resolve/main/all-MiniLM-L6-v2-Q8_0.gguf',
  sizeBytes: 25008064,
  sizeLabel: '25 MB',
  license: 'Apache 2.0',
} as const;

export const embedPath = () => `${FileSystem.documentDirectory}model/search-q8.gguf`;

export async function embedStatus(): Promise<{ present: boolean; complete: boolean }> {
  try {
    const i = await FileSystem.getInfoAsync(embedPath());
    return { present: !!i.exists, complete: !!i.exists && (i.size ?? 0) >= EMBED_MODEL.sizeBytes };
  } catch {
    return { present: false, complete: false };
  }
}

export async function downloadEmbedder(onProgress: (p: number) => void): Promise<void> {
  const p = embedPath();
  await FileSystem.makeDirectoryAsync(p.slice(0, p.lastIndexOf('/')), { intermediates: true }).catch(() => {});
  const dl = FileSystem.createDownloadResumable(EMBED_MODEL.url, p, {}, (x) =>
    onProgress(x.totalBytesWritten / (x.totalBytesExpectedToWrite || EMBED_MODEL.sizeBytes)),
  );
  const r = await dl.downloadAsync();
  if (!r || r.status !== 200) throw new Error(`Download failed (HTTP ${r?.status ?? 'unknown'}).`);
  const st = await embedStatus();
  if (!st.complete) throw new Error('Download incomplete. Try again.');
}

export async function deleteEmbedder(): Promise<void> {
  await releaseEmbedder();
  vecCache.clear();
  await FileSystem.deleteAsync(embedPath(), { idempotent: true }).catch(() => {});
}

let ctx: import('llama.rn').LlamaContext | null = null;
let loading: Promise<boolean> | null = null;
const vecCache = new Map<string, number[]>(); // key: id|updatedAt|text-hash-ish

export async function releaseEmbedder(): Promise<void> {
  try { await ctx?.release(); } catch { /* non-fatal */ }
  ctx = null;
}

async function ensure(): Promise<boolean> {
  if (ctx) return true;
  if (loading) return loading;
  loading = (async () => {
    const st = await embedStatus();
    if (!st.complete) return false;
    try {
      const { initLlama } = await import('llama.rn');
      ctx = await initLlama({ model: embedPath(), embedding: true, pooling_type: 'mean', n_ctx: 512, n_batch: 512, use_mlock: false });
      return true;
    } catch (e) {
      console.warn('[LC-EMB] init failed: ' + String((e as Error)?.message));
      ctx = null;
      return false;
    }
  })();
  const ok = await loading;
  loading = null;
  return ok;
}

export async function embedReady(): Promise<boolean> {
  return (await embedStatus()).complete;
}

async function embedText(t: string): Promise<number[]> {
  const r = await ctx!.embedding(t);
  return normalize(r.embedding);
}

export interface EmbedOutcome {
  ok: boolean;
  qVec?: number[];
  vecs?: Map<string, number[]>;
  ms?: number;
  newlyEmbedded?: number;
}

/** Embed the question and any records not yet cached. Never throws. */
export async function embedQuestionAndRecords(question: string, records: Signal[]): Promise<EmbedOutcome> {
  const t0 = Date.now();
  if (!(await ensure()) || !ctx) return { ok: false };
  try {
    const qVec = await embedText(question);
    const vecs = new Map<string, number[]>();
    let fresh = 0;
    for (const s of records) {
      const text = recordText(s);
      const key = `${s.id}|${s.updatedAt}|${text}`;
      let v = vecCache.get(key);
      if (!v) { v = await embedText(text); vecCache.set(key, v); fresh++; }
      vecs.set(s.id, v);
    }
    const ms = Date.now() - t0;
    console.warn(`[LC-EMB] ok records=${records.length} fresh=${fresh} ms=${ms}`);
    return { ok: true, qVec, vecs, ms, newlyEmbedded: fresh };
  } catch (e) {
    console.warn('[LC-EMB] FAIL ' + String((e as Error)?.message));
    return { ok: false };
  }
}
