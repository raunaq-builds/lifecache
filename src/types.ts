export type SignalType =
  | 'photo'
  | 'screenshot'
  | 'voice'
  | 'location'
  | 'calendar'
  | 'message'
  | 'document'
  | 'app';

export type Source = 'manual' | 'sensor' | 'import' | 'inferred';

/** A single captured (or inferred) fragment of personal activity. */
export interface Signal {
  id: string;
  type: SignalType;
  timestamp: number; // ms epoch
  /** IANA zone the record's wall time belongs to (device zone at creation). Display and day grouping use this, never the viewer's zone silently. */
  tz?: string;
  title: string;
  detail?: string;
  /** Optional end for span events such as calendar entries. */
  endTime?: number;
  place?: string;
  lat?: number;
  lon?: number;
  people?: string[];
  /** Picked/recorded media stored in the app's private documents dir. */
  attachmentUri?: string;
  attachmentName?: string;
  attachmentMime?: string;
  /** Result of reading the attached file's text on this phone (pattern matching, not AI). Absent = the file was not examined. */
  contentRead?: import('./engine/textRead').ContentRead;
  /** Inferred transcription belongs to this evidence record, never to its detail text. */
  relatedSignalId?: string;
  /** Picture-text read attempts that failed or could not run. Capped so a bad file is not retried forever. */
  textReadTries?: number;
  /** True once a picture-text read finished (with or without figures), so it is not repeated. */
  textReadDone?: boolean;
  /** Stable id from the capture source (photo asset id, calendar instance id). Used to never import the same item twice. */
  externalId?: string;
  /** Set by the device calendar for all-day entries. Absent for other records. */
  allDay?: boolean;
  /** 'saved' = the file has no capture date; the time is when it was saved to the phone, not when it was taken. Absent = the time is the real event time. */
  timeBasis?: 'saved';
  /** manual/sensor/import = direct evidence. inferred = system-generated. */
  source: Source;
  /** 0..1. Evidence captured from a real source is 0.9-1.0. Inferences are lower. */
  confidence: number;
  createdAt: number;
  updatedAt: number;
}

export interface EventCluster {
  id: string;
  title: string;
  start: number;
  end: number;
  place?: string;
  signals: Signal[];
  typeCounts: Partial<Record<SignalType, number>>;
  evidenceCount: number;
  inferredCount: number;
}

export interface Contradiction {
  id: string;
  signalIds: string[];
  kind: 'impossible-travel' | 'overlap' | 'place-mismatch';
  reason: string;
  suggestion: string;
}

export const SIGNAL_META: Record<
  SignalType,
  { label: string; icon: string; color: string }
> = {
  photo: { label: 'Photo', icon: '📷', color: '#6EE7FF' },
  screenshot: { label: 'Screenshot', icon: '📱', color: '#93C5FD' },
  voice: { label: 'Voice note', icon: '🎙️', color: '#F9A8D4' },
  location: { label: 'Location', icon: '📍', color: '#6EE7B7' },
  calendar: { label: 'Calendar', icon: '📅', color: '#FCD34D' },
  message: { label: 'Message', icon: '💬', color: '#A78BFA' },
  document: { label: 'Document', icon: '📄', color: '#FDA4AF' },
  app: { label: 'App activity', icon: '⚡', color: '#FDBA74' },
};

export const isEvidence = (s: Signal): boolean => s.source !== 'inferred';
