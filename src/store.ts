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
const TOMB_KEY = 'lifecache.tombstones.v1';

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
  relatedSignalId?: string;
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
  allDay?: boolean;
  timeBasis?: 'saved';
  endTime?: number;
  attachmentUri?: string;
  attachmentName?: string;
  attachmentMime?: string;
  contentRead?: import('./engine/textRead').ContentRead;
}

class Store {
  private signals: Signal[] = [];
  private listeners = new Set<Listener>();
  private ready = false;
  private version = 0;
  /** externalIds the user deleted: automatic scans must not bring them back. */
  private tombstones = new Set<string>();
  private adapter: StorageAdapter = AsyncStorage;
  /** Set when stored data existed but could not be read; blocks persistence so nothing overwrites it. */
  private readFailed = false;
  /** Set when a write to storage failed (e.g. storage full). Records survive in memory only. */
  private persistFailed = false;
  /** Set when the delete-list (tombstones) could not be written. Tracked apart from persistFailed so a later successful records write cannot hide it. */
  private tombFailed = false;

  get hadReadFailure() {
    return this.readFailed;
  }

  get hadPersistFailure() {
    return this.persistFailed || this.tombFailed;
  }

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

  /** Write the delete-list. A failure raises the same warning; the next successful write of it clears only its own flag. */
  private async persistTombstones() {
    try {
      await this.adapter.setItem(TOMB_KEY, JSON.stringify([...this.tombstones]));
      if (this.tombFailed) {
        this.tombFailed = false;
        this.emit();
      }
    } catch {
      if (!this.tombFailed) {
        this.tombFailed = true;
        this.emit();
      }
    }
  }

  /** User-triggered retry after a write failure. Never runs after a read failure (the unreadable stored copy must not be overwritten). Returns true only if nothing is failing afterwards. */
  async retrySave(): Promise<boolean> {
    if (this.readFailed) return false;
    await this.persist();
    return !this.hadPersistFailure;
  }

  private async persist() {
    // Never write over stored data that could not be read this session: the
    // on-disk copy (and its backup) may still be recoverable.
    if (this.readFailed) return;
    try {
      await this.adapter.setItem(KEY, JSON.stringify(this.signals));
      if (this.persistFailed) {
        this.persistFailed = false;
        this.emit();
      }
      if (this.tombFailed) await this.persistTombstones();
    } catch {
      // storage full or unavailable; app keeps working in-memory, but flag it:
      // without a flag, records vanish silently at the next restart.
      if (!this.persistFailed) {
        this.persistFailed = true;
        this.emit();
      }
    }
  }

  async load(seed: () => Signal[]) {
    let raw: string | null = null;
    try {
      raw = await this.adapter.getItem(KEY);
      const seeded = await this.adapter.getItem(SEED_FLAG);
      try {
        const t = await this.adapter.getItem(TOMB_KEY);
        this.tombstones = new Set(t ? (JSON.parse(t) as string[]) : []);
      } catch {
        this.tombstones = new Set();
      }
      if (raw) {
        const parsed = JSON.parse(raw);
        // Keep only records the engine can use; a corrupt row must not take the app down.
        this.signals = (Array.isArray(parsed) ? parsed : []).filter(
          (r: Signal) =>
            r && typeof r.id === 'string' && typeof r.type === 'string' &&
            typeof r.timestamp === 'number' && isFinite(r.timestamp) && typeof r.title === 'string',
        );
      } else if (!seeded) {
        this.signals = seed();
        await this.adapter.setItem(SEED_FLAG, '1');
        await this.persist();
      }
    } catch {
      // Stored data existed but could not be read or parsed. NEVER overwrite
      // it with the demo seed (the next persist would destroy the user's
      // records): keep a backup copy, start EMPTY, and block persistence for
      // this session so nothing can clobber what may still be recoverable.
      this.readFailed = true;
      try {
        if (raw) await this.adapter.setItem(`${KEY}.corrupt-backup`, raw);
      } catch {
        // best effort: the original key is still untouched
      }
      this.signals = [];
    }
    this.ready = true;
    this.emit();
  }

  /** Test hook: wipe in-memory state between store tests. */
  resetForTests() {
    this.signals = [];
    this.tombstones = new Set();
    this.ready = false;
    this.readFailed = false;
    this.persistFailed = false;
    this.tombFailed = false;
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
    const existing = this.signals.find((s) => s.id === id);
    if (existing && ((Object.prototype.hasOwnProperty.call(patch, 'attachmentUri') && patch.attachmentUri !== existing.attachmentUri) ||
      (patch.type !== undefined && patch.type !== existing.type))) {
      this.signals = this.signals.filter((s) => !(s.source === 'inferred' && s.relatedSignalId === id));
    }
    this.signals = this.signals.map((s) =>
      s.id === id ? { ...s, ...patch, id: s.id, updatedAt: Date.now() } :
        s.source === 'inferred' && s.relatedSignalId === id && (patch.timestamp !== undefined || patch.tz !== undefined)
          ? { ...s, ...(patch.timestamp !== undefined ? { timestamp: patch.timestamp } : {}), ...(patch.tz !== undefined ? { tz: patch.tz } : {}), updatedAt: Date.now() }
          : s,
    );
    this.emit();
    await this.persist();
  }

  async remove(id: string) {
    const doomed = this.signals.find((s) => s.id === id);
    this.signals = this.signals.filter((s) => s.id !== id && !(s.source === 'inferred' && s.relatedSignalId === id));
    if (doomed?.externalId) {
      this.tombstones.add(doomed.externalId);
      await this.persistTombstones();
    }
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

  /**
   * Keep device-sourced records of one kind (externalId prefix) in step with the
   * device inside a time window: remove ones the device no longer has, update
   * ones that changed, add new ones. Records outside the window are untouched.
   */
  /** Count of stored sensor records for an external prefix inside [from, to]. */
  countExternal(prefix: string, from: number, to: number): number {
    return this.signals.filter((s) => s.source === 'sensor' && s.externalId?.startsWith(prefix) && s.timestamp >= from && s.timestamp <= to).length;
  }

  async syncExternal(prefix: string, from: number, to: number, inputs: NewSignal[]) {
    const byId = new Map(inputs.map((i) => [i.externalId!, i]));
    let removed = 0;
    let updated = 0;
    const next: Signal[] = [];
    for (const s of this.signals) {
      if (s.source === 'sensor' && s.externalId?.startsWith(prefix) && s.timestamp >= from && s.timestamp <= to) {
        const cur = byId.get(s.externalId);
        if (!cur) {
          removed++;
          continue;
        }
        if (cur.title !== s.title || cur.timestamp !== s.timestamp || cur.endTime !== s.endTime || cur.place !== s.place) {
          updated++;
          next.push({ ...s, title: cur.title, timestamp: cur.timestamp, endTime: cur.endTime, place: cur.place, tz: cur.tz ?? s.tz, updatedAt: Date.now() });
          continue;
        }
      }
      next.push(s);
    }
    if (removed || updated) {
      this.signals = next;
      this.emit();
      await this.persist();
    }
    const added = await this.importUnique(inputs);
    return { added, removed, updated };
  }

  /** Like importMany, but skips inputs whose externalId is already stored (or repeats inside the batch). */
  async importUnique(inputs: NewSignal[]): Promise<number> {
    const seen = new Set(this.signals.map((s) => s.externalId).filter(Boolean) as string[]);
    for (const t of this.tombstones) seen.add(t);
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
    const added = inputs.map((input) => {
      // Drop explicit undefined so it can never overwrite a default.
      const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as NewSignal;
      return {
        id: newSignalId(),
        createdAt: now,
        updatedAt: now,
        ...clean,
        source: clean.source ?? ('import' as Source),
        confidence: clean.confidence ?? 0.9,
      } as Signal;
    });
    this.signals = [...this.signals, ...added];
    this.emit();
    await this.persist();
    return added.length;
  }
}

export const store = new Store();
