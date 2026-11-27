import { Signal } from '../types';
import { formatRecordLine } from './aiPrompt';
import { contentKeywords, parseQuery, recordHitsKeyword } from './query';

/**
 * "AI selects, records answer". The on-device model only picks WHICH numbered
 * records answer the question. The text the user sees is quoted from those
 * records by code, so the model cannot invent a year, place or subject.
 * Pure functions, no RN imports.
 */

export const MAX_SELECT_RECORDS = 24;

export const SELECT_SYSTEM = [
  'You choose which numbered records answer the question. You do not write sentences.',
  'Reply with ONLY the record numbers that directly answer the question, separated by commas (example: 3,5).',
  'If no record answers the question, reply exactly: NONE',
].join('\n');

/** GBNF grammar: the model can only output NONE or a comma list of 1-2 digit numbers. */
export const SELECT_GRAMMAR = [
  'root ::= "NONE" | num ("," " "? num)*',
  'num ::= [1-9] [0-9]?',
].join('\n');

export interface SelectPrompt {
  system: string;
  user: string;
  used: Signal[];
}

export function buildSelectPrompt(question: string, records: Signal[], now: number): SelectPrompt {
  const used = [...records].sort((a, b) => a.timestamp - b.timestamp).slice(-MAX_SELECT_RECORDS);
  const lines = used.map((s, i) => `[${i + 1}] ${formatRecordLine(s, now)}`);
  return { system: SELECT_SYSTEM, user: `Records:\n${lines.join('\n')}\n\nQuestion: ${question}`, used };
}

/** Returns 1-based numbers, 'NONE', or null when the output is not a valid selection. */
export function parseSelection(text: string, n: number): number[] | 'NONE' | null {
  const t = text.trim();
  if (/^none$/i.test(t)) return 'NONE';
  if (!/^\d{1,2}(\s*,\s*\d{1,2})*$/.test(t)) return null;
  const nums = [...new Set(t.split(',').map((x) => Number(x.trim())))];
  if (nums.some((x) => x < 1 || x > n)) return null;
  return nums;
}

export interface SelectVerdict {
  ok: boolean;
  reason?: string;
  selected: Signal[];
}

/**
 * Does the chosen set actually answer the question? Deterministic, using the
 * same whole-word/synonym rule as retrieval: each chosen record must be inside
 * the asked date range and match a question word, and together the chosen
 * records must cover every question word.
 */
export function verifySelection(question: string, used: Signal[], picked: number[], now: number): SelectVerdict {
  const selected = picked.map((i) => used[i - 1]).sort((a, b) => a.timestamp - b.timestamp);
  const q = parseQuery(question, now);
  const kws = contentKeywords(question, now);
  for (const s of selected) {
    if (q.dayFrom != null && q.dayTo != null && (s.timestamp < q.dayFrom || s.timestamp >= q.dayTo)) {
      return { ok: false, reason: `record "${s.title}" is outside the day asked about`, selected };
    }
    if (kws.length && !kws.some((k) => recordHitsKeyword(s, k))) {
      return { ok: false, reason: `record "${s.title}" does not match any word of the question`, selected };
    }
  }
  const missing = kws.filter((k) => !selected.some((s) => recordHitsKeyword(s, k)));
  if (missing.length) return { ok: false, reason: `no chosen record covers: ${missing.join(', ')}`, selected };
  return { ok: true, selected };
}

/** The shown answer: record lines only, composed by code from the chosen records. */
export function composeAnswer(selected: Signal[], now: number): string {
  return selected.map((s) => `• ${formatRecordLine(s, now)}`).join('\n');
}
