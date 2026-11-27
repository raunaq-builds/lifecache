import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAskPrompt, buildRecapPrompt, formatRecordLine, MAX_CONTEXT_RECORDS } from '../aiPrompt';
import { Signal } from '../../types';

const NOW = Date.parse('2026-11-27T10:00:00+05:30');

const mk = (id: string, ts: number, title: string, extra: Partial<Signal> = {}): Signal => ({
  id,
  type: 'location',
  title,
  timestamp: ts,
  source: 'manual',
  confidence: 0.95,
  createdAt: ts,
  updatedAt: ts,
  tz: 'Asia/Kolkata',
  ...extra,
});

test('ask prompt embeds every supplied record verbatim facts', () => {
  const recs = [
    mk('a', NOW - 3600e3, 'Garage stop', { place: 'Rajpur Road', detail: 'Fuel refill' }),
    mk('b', NOW - 1800e3, 'Cafe photo', { type: 'photo', people: ['Aditi'] }),
  ];
  const p = buildAskPrompt('What happened at the garage?', recs, NOW);
  assert.equal(p.recordCount, 2);
  assert.match(p.user, /Garage stop/);
  assert.match(p.user, /Rajpur Road/);
  assert.match(p.user, /Fuel refill/);
  assert.match(p.user, /Aditi/);
  assert.match(p.user, /Question: What happened at the garage\?/);
  assert.equal(p.truncated, false);
});

test('system prompt enforces records-only grounding', () => {
  const p = buildAskPrompt('anything', [mk('a', NOW, 'X')], NOW);
  assert.match(p.system, /ONLY from the records/i);
  assert.match(p.system, /Never invent/);
  assert.match(p.system, /No stored records answer that/);
});

test('prompt caps records at MAX_CONTEXT_RECORDS and flags truncation', () => {
  const recs = Array.from({ length: MAX_CONTEXT_RECORDS + 10 }, (_, i) =>
    mk(`r${i}`, NOW - i * 60000, `Event ${i}`),
  );
  const p = buildRecapPrompt('Today', recs, NOW);
  assert.equal(p.recordCount, MAX_CONTEXT_RECORDS);
  assert.equal(p.truncated, true);
  // oldest-first kept for recaps
  assert.ok(p.user.indexOf(`Event ${recs.length - MAX_CONTEXT_RECORDS}`) >= 0);
});

test('record line labels source so sensor vs manual stays visible to the model', () => {
  const line = formatRecordLine(mk('s', NOW, 'Ping', { source: 'sensor' }), NOW);
  assert.match(line, /\(source: sensor\)/);
  assert.match(line, /Ping/);
});

test('long details are truncated so context stays bounded', () => {
  const long = 'x'.repeat(500);
  const line = formatRecordLine(mk('d', NOW, 'Note', { detail: long }), NOW);
  assert.ok(line.length < 400);
  assert.match(line, /…/);
});
