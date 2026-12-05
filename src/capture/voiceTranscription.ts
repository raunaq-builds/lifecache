import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import * as FileSystem from 'expo-file-system/legacy';
import { getCaptureState, isCaptureActive, subscribeCapture } from './captureState';
import { store } from '../store';
import { cleanVoiceTranscript, commitVoiceInference } from './voiceCommit';

// whisper.cpp multilingual tiny model, MIT. Pinned file hash and size from the
// publisher's model metadata; no recording or transcript leaves this device.
const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/80da2d8/ggml-tiny.bin';
const MODEL_BYTES = 77691713;
const MODEL_SHA256 = 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21';
const modelPath = () => `${FileSystem.documentDirectory}model/whisper-tiny.bin`;
interface VoiceNative {
  decodeWavAsync(uri: string): Promise<string>;
  sha256Async(uri: string): Promise<string>;
}
interface WhisperContext {
  transcribe(path: string, options: { language: string; translate: boolean; maxThreads: number }): {
    stop(): Promise<void>;
    promise: Promise<{ result: string; isAborted: boolean }>;
  };
  release(): Promise<void>;
}
const native = Platform.OS === 'android' ? requireOptionalNativeModule<VoiceNative>('LifeCacheAudio') : null;
let download: Promise<void> | null = null;
type VoiceResult = 'saved' | 'off' | 'not-ready' | 'empty' | 'unavailable' | 'not-saved';
let transcription: Promise<VoiceResult> | null = null;

/** Remove abandoned decoded audio after an interrupted prior app session. */
export async function cleanupVoiceTemporaryFiles(): Promise<void> {
  if (!FileSystem.cacheDirectory || transcription) return;
  const files = await FileSystem.readDirectoryAsync(FileSystem.cacheDirectory).catch(() => [] as string[]);
  for (const name of files) {
    if (transcription) return;
    if (/^voice-decode-.*\.wav$/.test(name)) {
      await FileSystem.deleteAsync(`${FileSystem.cacheDirectory}${name}`, { idempotent: true }).catch(() => {});
    }
  }
}

export async function voiceModelReady(): Promise<boolean> {
  if (!native) return false;
  const info = await FileSystem.getInfoAsync(modelPath()).catch(() => null);
  if (!info?.exists || info.size !== MODEL_BYTES) return false;
  return (await native.sha256Async(modelPath()).catch(() => '')) === MODEL_SHA256;
}

export function downloadVoiceModel(onProgress: (fraction: number) => void): Promise<void> {
  if (download) return download;
  download = (async () => {
    if (!native) throw new Error('Voice transcription needs the Android app');
    const path = modelPath();
    const partial = `${path}.partial`;
    await FileSystem.makeDirectoryAsync(path.slice(0, path.lastIndexOf('/')), { intermediates: true }).catch(() => {});
    const free = await FileSystem.getFreeDiskStorageAsync();
    if (free < MODEL_BYTES * 1.2) throw new Error('Not enough free storage for the speech model');
    try {
      await FileSystem.deleteAsync(partial, { idempotent: true });
      const task = FileSystem.createDownloadResumable(MODEL_URL, partial, {}, (p) => onProgress(Math.min(1, p.totalBytesWritten / MODEL_BYTES)));
      const result = await task.downloadAsync();
      if (!result || result.status !== 200) throw new Error('Speech model download failed');
      const info = await FileSystem.getInfoAsync(partial);
      if (!info.exists || info.size !== MODEL_BYTES || await native.sha256Async(partial) !== MODEL_SHA256) throw new Error('Speech model verification failed');
      await FileSystem.deleteAsync(path, { idempotent: true });
      await FileSystem.moveAsync({ from: partial, to: path });
    } finally {
      await FileSystem.deleteAsync(partial, { idempotent: true }).catch(() => {});
    }
  })().finally(() => { download = null; });
  return download;
}

export async function deleteVoiceModel(): Promise<void> {
  if (download || transcription) throw new Error('Wait for the current voice operation to finish');
  await FileSystem.deleteAsync(modelPath(), { idempotent: true });
}

/** One job at a time; consent changes cancel inference or discard late results. */
export function transcribeVoice(id: string): Promise<VoiceResult> {
  if (transcription) return Promise.resolve('unavailable');
  transcription = runTranscription(id).finally(() => { transcription = null; });
  return transcription;
}

async function runTranscription(id: string): Promise<VoiceResult> {
  if (!isCaptureActive('voiceText')) return 'off';
  if (!native) return 'unavailable';
  if (store.hadReadFailure) return 'not-saved';
  const original = store.all.find((s) => s.id === id && s.type === 'voice' && s.attachmentUri && s.attachmentMime?.startsWith('audio/'));
  if (!original?.attachmentUri) return 'unavailable';
  if (store.all.some((s) => s.source === 'inferred' && s.relatedSignalId === id)) return store.hadPersistFailure ? 'not-saved' : 'saved';
  const generation = getCaptureState().voiceGeneration;
  const active = () => isCaptureActive('voiceText') && getCaptureState().voiceGeneration === generation &&
    store.all.some((s) => s.id === id && s.type === 'voice' && s.attachmentUri === original.attachmentUri);
  if (!(await voiceModelReady())) return 'not-ready';
  if (!active()) return 'off';
  let wav: string | undefined;
  let context: WhisperContext | undefined;
  let stop: (() => Promise<void>) | undefined;
  const unsubscribe = subscribeCapture(() => { if (!active() && stop) void stop().catch(() => {}); });
  try {
    wav = await native.decodeWavAsync(original.attachmentUri);
    if (!active()) return 'off';
    // The package's RN source currently has an unrelated strict-nullability
    // error with RN 0.88; keep this narrow runtime interface local.
    const { initWhisper } = require('whisper.rn') as { initWhisper(options: { filePath: string; useGpu: boolean }): Promise<WhisperContext> };
    context = await initWhisper({ filePath: modelPath(), useGpu: false });
    if (!active()) return 'off';
    const job = context.transcribe(wav, { language: 'auto', translate: false, maxThreads: 2 });
    stop = job.stop;
    if (!active()) await stop().catch(() => {});
    const result = await job.promise;
    if (!active() || result.isAborted) return 'off';
    const fullText = cleanVoiceTranscript(result.result);
    const end = fullText.length > 4096 && /[\uD800-\uDBFF]/.test(fullText[4095]) ? 4095 : 4096;
    const text = fullText.slice(0, end);
    if (!text) return 'empty';
    return await commitVoiceInference({
      active,
      save: () => store.add({ type: 'voice', timestamp: original.timestamp, tz: original.tz, title: 'AI voice transcription', detail: text + (fullText.length > end ? ' [Transcript truncated.]' : ''),
        source: 'inferred', confidence: 0.5, relatedSignalId: id }),
      remove: (saved) => store.remove(saved.id),
      storageFailed: () => store.hadReadFailure || store.hadPersistFailure,
    });
  } finally {
    unsubscribe();
    await context?.release().catch(() => {});
    if (wav) await FileSystem.deleteAsync(wav, { idempotent: true }).catch(() => {});
  }
}
