import type { NewSignal } from '../store';

export interface InboxSms {
  id: string;
  timestamp: number;
  address: string;
  body: string;
}

// Android may delay visibility of some incoming SMS records for three hours.
export const SMS_OVERLAP_MS = 4 * 60 * 60 * 1000;
export const SMS_WINDOW_MS = 24 * 60 * 60 * 1000;

export function smsQueryStart(since: number, lastScan: number): number | null {
  if (!Number.isSafeInteger(since) || since <= 0 || !Number.isSafeInteger(lastScan) || lastScan < 0) return null;
  return Math.max(since + 1, lastScan - SMS_OVERLAP_MS);
}

export function smsWindow(from: number, now: number): { from: number; until: number } | null {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(now) || from <= 0 || now <= from) return null;
  return { from, until: Math.min(now, from + SMS_WINDOW_MS) };
}

/** An inbox record is evidence of receipt; its text is a literal local excerpt. */
export function mapInboxSms(message: InboxSms, from: number, until: number): NewSignal | null {
  if (typeof message.id !== 'string' || !/^\d+$/.test(message.id) ||
      !Number.isSafeInteger(message.timestamp) || message.timestamp < from || message.timestamp >= until ||
      typeof message.body !== 'string' || typeof message.address !== 'string') return null;
  const end = message.body.length > 4096 && /[\uD800-\uDBFF]/.test(message.body[4095]) ? 4095 : 4096;
  const text = message.body.slice(0, end);
  const address = message.address.trim();
  return {
    type: 'message', timestamp: message.timestamp, tz: 'UTC',
    title: 'SMS received',
    detail: text ? `SMS text${message.body.length > text.length ? ' (excerpt)' : ''}: ${text}` : 'SMS inbox record; no text was available.',
    ...(address && address.length <= 256 ? { people: [address] } : {}),
    source: 'sensor', confidence: 0.9,
    externalId: `sms-inbox:${message.id}:${message.timestamp}`,
  };
}

export interface SmsScanResult { scanned: boolean; added: number; reason?: string; }

export async function scanSmsWindow(options: {
  from: number;
  now: number;
  active: () => boolean;
  hasAccess: () => Promise<boolean>;
  query: (from: number, until: number) => Promise<InboxSms[]>;
  save: (inputs: NewSignal[]) => Promise<number>;
  hadPersistFailure: () => boolean;
  advance: (until: number) => void;
}): Promise<SmsScanResult> {
  if (!options.active()) return { scanned: false, added: 0, reason: 'off' };
  if (!(await options.hasAccess())) return { scanned: false, added: 0, reason: 'no-permission' };
  if (!options.active()) return { scanned: false, added: 0, reason: 'off' };
  const window = smsWindow(options.from, options.now);
  if (!window) return { scanned: true, added: 0 };
  const rows = await options.query(window.from, window.until);
  if (!options.active() || !(await options.hasAccess()) || !options.active()) {
    return { scanned: false, added: 0, reason: 'off-or-permission' };
  }
  const inputs = rows.map((row) => mapInboxSms(row, window.from, window.until)).filter((item) => item !== null);
  const added = inputs.length ? await options.save(inputs) : 0;
  if (options.hadPersistFailure()) return { scanned: false, added, reason: 'storage-failed' };
  if (!options.active()) return { scanned: false, added, reason: 'off' };
  options.advance(window.until);
  return { scanned: true, added };
}
