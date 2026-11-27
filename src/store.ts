import AsyncStorage from '@react-native-async-storage/async-storage';
import { Signal, SignalType, Source } from './types';

/** Storage adapter so the store is testable outside React Native. */
export interface StorageAdapter {
  getItem(k: string): Promise<string | null>;
  setItem(k: string, v: string): Promise<void>;
}

export const memoryAdapter = (): StorageAdapter & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k) => (data.has(k) ? data.get(k)! : null),
    setItem: async (k, v) => {
      data.set(k, v);
    },
  };
};

const KEY = 'lifecache.signals.v1';
const SEED_FLAG = 'lifecache.seeded.v1';

/** Best-effort deletion of app-private attachment files. Never throws. */
function deleteAttachmentFiles(uris: string[]) {
  (async () => {
    try {
      const FS = await import('expo-file-system/legacy');
      for (const uri of uris) {
        // Only app-private files; never content://, http(s):// or shared media.
        if (uri.startsWith('file://') && uri.includes('/attachments/')) {
          await FS.deleteAsync(uri, { idempotent: true }).catch(() => {});
        }
      }
    } catch {
      // node/test environment or storage unavailable: records are already gone
    }
  })();
}

type Listener = () => void;

let seq = 0;
export const newSignalId = () =>
  `sig-${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;

export interface NewSignal {
  type: SignalType;
  timestamp: number;
  title: string;
  detail?: string;
  place?: string;
  lat?: number;
  lon?: number;
  people?: string[];
  source?: Source;
  confidence?: number;
  /** Original IANA zone, preserved on export/import roundtrip. */
  tz?: string;
  externalId?: string;
  endTime?: number;
  attachmentUri?: string;
  attachmentName?: string;
  attachmentMime?: string;
}

class Store {
  private signals: Signal[] = [];
  private listeners = new Set<Listener>();
  private ready = false;
  private version = 0;
  private adapter: StorageAdapter = AsyncStorage;

  setAdapter(a: StorageAdapter) {
    this.adapter = a;
  }

  subscribe = (fn: Listener) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getSnapshot = () => this.version;

  get isReady() {
    return this.ready;
  }

  get all(): Signal[] {
    return [...this.signals].sort((a, b) => b.timestamp - a.timestamp);
  }

  private emit() {
    this.version++;
    this.listeners.forEach((fn) => fn());
  }

  private async persist() {
    try {
      await this.adapter.setItem(KEY, JSON.stringify(this.signals));
    } catch {
      // storage full or unavailable; app keeps working in-memory
    }
  }

  async load(seed: () => Signal[]) {
    try {
      const raw = await this.adapter.getItem(KEY);
      const seeded = await this.adapter.getItem(SEED_FLAG);
      if (raw) {
        this.signals = JSON.parse(raw);
      } else if (!seeded) {
        this.signals = seed();
        await this.adapter.setItem(SEED_FLAG, '1');
        await this.persist();
      }
    } catch {
      this.signals = seed();
    }
    this.ready = true;
    this.emit();
  }

  /** Test hook: wipe in-memory state between store tests. */
  resetForTests() {
    this.signals = [];
    this.ready = false;
  }

  async add(input: NewSignal): Promise<Signal> {
    const now = Date.now();
    const s: Signal = {
      id: newSignalId(),
      source: input.source ?? 'manual',
      confidence: input.confidence ?? (input.source === 'inferred' ? 0.5 : 0.95),
      createdAt: now,
      updatedAt: now,
      ...input,
    };
    this.signals = [...this.signals, s];
    this.emit();
    await this.persist();
    return s;
  }

  async update(id: string, patch: Partial<Signal>) {
    this.signals = this.signals.map((s) =>
      s.id === id ? { ...s, ...patch, id: s.id, updatedAt: Date.now() } : s,
    );
    this.emit();
    await this.persist();
  }

  async remove(id: string) {
    const doomed = this.signals.find((s) => s.id === id);
    this.signals = this.signals.filter((s) => s.id !== id);
    this.emit();
    await this.persist();
    if (doomed?.attachmentUri) deleteAttachmentFiles([doomed.attachmentUri]);
  }

  async replaceAll(next: Signal[]) {
    const orphans = this.signals
      .filter(
        (s) => s.attachmentUri && !next.some((n) => n.attachmentUri === s.attachmentUri),
      )
      .map((s) => s.attachmentUri!);
    this.signals = next;
    this.emit();
    await this.persist();
    if (orphans.length) deleteAttachmentFiles(orphans);
  }

  /** Like importMany, but skips inputs whose externalId is already stored (or repeats inside the batch). */
  async importUnique(inputs: NewSignal[]): Promise<number> {
    const seen = new Set(this.signals.map((s) => s.externalId).filter(Boolean) as string[]);
    const fresh: NewSignal[] = [];
    for (const i of inputs) {
      if (i.externalId) {
        if (seen.has(i.externalId)) continue;
        seen.add(i.externalId);
      }
      fresh.push(i);
    }
    return fresh.length ? this.importMany(fresh) : 0;
  }

  async importMany(inputs: NewSignal[]): Promise<number> {
    const now = Date.now();
    const added = inputs.map((input) => ({
      id: newSignalId(),
      source: input.source ?? ('import' as Source),
      confidence: input.confidence ?? 0.9,
      createdAt: now,
      updatedAt: now,
      ...input,
    }));
    this.signals = [...this.signals, ...added];
    this.emit();
    await this.persist();
    return added.length;
  }
}

export const store = new Store();
