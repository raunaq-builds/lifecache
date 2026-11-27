import * as FileSystem from 'expo-file-system/legacy';

/**
 * On-device model manager: download-on-demand, storage checks, delete.
 * Nothing is bundled into the APK; the model lives in the app's private
 * documents directory and can be removed any time.
 *
 * License: Qwen2.5 is Apache 2.0. The exact byte size is verified against
 * the HuggingFace file metadata at release time; the UI shows the value
 * recorded here (keep in sync with the resolved URL).
 */

export const MODEL = {
  name: 'Qwen2.5 1.5B Instruct (Q4_K_M)',
  url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
  /** Exact bytes from the HuggingFace model API (verified 2026-11-27). */
  sizeBytes: 1117320736,
  sizeLabel: '1.12 GB',
  /** Heuristic free-RAM need stated to the user; measured on the emulator run. */
  ramLabel: '~1.5 GB free RAM recommended',
  license: 'Apache 2.0 (Qwen)',
} as const;

export function modelPath(): string {
  return `${FileSystem.documentDirectory}model/qwen2.5-1.5b-instruct-q4_k_m.gguf`;
}

export interface ModelStatus {
  present: boolean;
  bytes: number;
  complete: boolean;
}

export async function getModelStatus(): Promise<ModelStatus> {
  try {
    const info = await FileSystem.getInfoAsync(modelPath());
    if (!info.exists) return { present: false, bytes: 0, complete: false };
    return { present: true, bytes: info.size ?? 0, complete: (info.size ?? 0) >= MODEL.sizeBytes };
  } catch {
    return { present: false, bytes: 0, complete: false };
  }
}

/** Free disk bytes, or null when unavailable. */
export async function freeDiskBytes(): Promise<number | null> {
  try {
    const f = await FileSystem.getFreeDiskStorageAsync();
    return typeof f === 'number' ? f : null;
  } catch {
    return null;
  }
}

export type ProgressFn = (received: number, total: number) => void;

/**
 * Download the model with resume support. `expectedSize` 0 disables the
 * size pre-check (used when the release could not ground the exact size).
 * Throws with a readable message on storage/HTTP failure; callers show it.
 */
export async function downloadModel(expectedSize: number, onProgress: ProgressFn): Promise<void> {
  const path = modelPath();
  await FileSystem.makeDirectoryAsync(path.slice(0, path.lastIndexOf('/')), { intermediates: true }).catch(() => {});
  if (expectedSize > 0) {
    const free = await freeDiskBytes();
    if (free != null && free < expectedSize * 1.1) {
      throw new Error(`Not enough free storage: need about ${(expectedSize / 1e9).toFixed(1)} GB.`);
    }
  }
  const dl = FileSystem.createDownloadResumable(
    MODEL.url,
    path,
    {},
    (p) => onProgress(p.totalBytesWritten, p.totalBytesExpectedToWrite || expectedSize),
  );
  const res = await dl.downloadAsync();
  if (!res || res.status !== 200) throw new Error(`Download failed (HTTP ${res?.status ?? 'unknown'}).`);
}

export async function deleteModel(): Promise<void> {
  await FileSystem.deleteAsync(modelPath(), { idempotent: true }).catch(() => {});
}
