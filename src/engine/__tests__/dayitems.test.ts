import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDayItems } from '../dayItems';
import { inferGaps } from '../inference';
import { demoSignals } from '../../data/demoSeed';
import { EventCluster, Signal } from '../../types';

const NOW = Date.now();

const mkCluster = (id: string, start: number, title: string): EventCluster => ({
  id,
  title,
  start,
  end: start + 60000,
  signals: [
    {
      id: `${id}-s`,
      type: 'photo',
      title,
      timestamp: start,
      source: 'manual',
      confidence: 0.95,
      createdAt: NOW,
      updatedAt: NOW,
    },
  ],
  typeCounts: { photo: 1 },
  evidenceCount: 1,
  inferredCount: 0,
});

const mkInferred = (id: string, ts: number): Signal => ({
  id,
  type: 'app',
  title: 'Unaccounted time',
  timestamp: ts,
  source: 'inferred',
  confidence: 0.35,
  createdAt: NOW,
  updatedAt: NOW,
});

test('day items interleave evidence and inference chronologically', () => {
  const t0 = new Date('2026-11-22T08:00:00+05:30').getTime();
  const clusters = [
    mkCluster('c1', t0, 'morning'),
    mkCluster('c2', t0 + 6 * 3600000, 'afternoon'),
  ];
  const inferred = [mkInferred('i1', t0 + 3 * 3600000)];
  const items = buildDayItems(clusters, inferred);
  assert.deepEqual(
    items.map((i) => (i.kind === 'cluster' ? i.cluster.id : i.signal.id)),
    ['c1', 'i1', 'c2'],
    'inferred window sits between the evidence it fell between, not after all evidence',
  );
});

test('inference: windows carry start AND end so the UI can show an interval', () => {
  const inferred = inferGaps(demoSignals(), NOW);
  const rest = inferred.find((s) => /rest/i.test(s.title));
  assert.ok(rest, 'expected rest inference');
  assert.ok(rest!.endTime, 'rest must have an end time');
  assert.ok(rest!.endTime! > rest!.timestamp, 'window is a real span');
  assert.ok(
    rest!.endTime! - rest!.timestamp > 8 * 3600000,
    'overnight rest spans most of the night',
  );
});

test('inference: overnight rest groups with the evening it began on', () => {
  const inferred = inferGaps(demoSignals(), NOW);
  const rest = inferred.find((s) => /rest/i.test(s.title))!;
  // Wall time in the zone the sample journey is in (IST), independent of the machine zone.
  const wall = (t: number) => {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: 'numeric', day: 'numeric', hour12: false }).formatToParts(t);
    return { h: Number(p.find((x) => x.type === 'hour')!.value) % 24, d: Number(p.find((x) => x.type === 'day')!.value) };
  };
  const a = wall(rest.timestamp);
  const b = wall(rest.endTime!);
  assert.ok(a.h >= 17, `rest starts in the evening (IST), got ${a.h}`);
  assert.notEqual(a.d, b.d, 'span crosses midnight');
});

test('recap lines sort by real time, not alphabetically (9 AM before 10 AM)', async () => {
  const { buildDayRecap } = await import('../recap');
  const day = new Date('2026-11-24T00:00:00+05:30').getTime();
  const sigs: Signal[] = [
    { id: 'a', type: 'photo', title: 'nine am', timestamp: day + 9 * 3600000, source: 'manual', confidence: 0.95, createdAt: NOW, updatedAt: NOW },
    { id: 'b', type: 'photo', title: 'eleven am', timestamp: day + 11 * 3600000, source: 'manual', confidence: 0.95, createdAt: NOW, updatedAt: NOW },
  ];
  const recap = buildDayRecap(day, sigs, NOW, 'Asia/Kolkata');
  const i9 = recap.lines.findIndex((l) => l.startsWith('9:00 AM'));
  const i11 = recap.lines.findIndex((l) => l.startsWith('11:00 AM'));
  assert.ok(i9 !== -1 && i11 !== -1 && i9 < i11, `chronological, not string order: ${recap.lines.join(' | ')}`);
});

test('recap distance: straight-line math validated against known coordinates', async () => {
  const { buildDayRecap } = await import('../recap');
  const day = new Date('2026-11-24T00:00:00+05:30').getTime();
  const delhi = { lat: 28.6315, lon: 77.2167 };
  const dehradun = { lat: 30.3165, lon: 78.0322 };
  const sigs: Signal[] = [
    { id: 'a', type: 'location', title: 'Delhi', ...delhi, timestamp: day + 8 * 3600000, source: 'manual', confidence: 0.95, createdAt: NOW, updatedAt: NOW },
    { id: 'b', type: 'location', title: 'Dehradun', ...dehradun, timestamp: day + 15 * 3600000, source: 'manual', confidence: 0.95, createdAt: NOW, updatedAt: NOW },
  ];
  const recap = buildDayRecap(day, sigs, NOW, 'Asia/Kolkata');
  const dist = recap.stats.find((s) => s.label.startsWith('Between recorded fixes'));
  assert.ok(dist, 'distance stat present and labeled straight-line');
  const km = parseFloat(dist!.value);
  assert.ok(km > 150 && km < 230, `Delhi-Dehradun straight line ~200 km, got ${km}`);
  const labelOk = /straight-line/i.test(dist!.label);
  assert.ok(labelOk, 'label must not imply road distance');
});

test('store: attachment metadata persists across a simulated restart', async () => {
  const { store, memoryAdapter } = await import('../../store');
  const adapter = memoryAdapter();
  store.setAdapter(adapter);
  store.resetForTests();
  await store.load(() => []);
  await store.add({
    type: 'voice',
    timestamp: Date.now(),
    title: 'Voice note',
    attachmentUri: 'file:///data/attachments/voice-1.m4a',
    attachmentName: 'voice-1.m4a',
    attachmentMime: 'audio/m4a',
  });
  store.resetForTests();
  await store.load(() => []);
  assert.equal(store.all[0].attachmentUri, 'file:///data/attachments/voice-1.m4a');
  assert.equal(store.all[0].attachmentMime, 'audio/m4a');
});

test('an inferred gap discloses saved-time records inside it without using them as anchors', () => {
  const H = 3600000;
  const t0 = Date.UTC(2026, 10, 28, 0, 0, 0);
  const mk = (id: string, ts: number, extra: Record<string, unknown> = {}) => ({
    id, type: 'photo' as const, timestamp: ts, title: id, source: 'sensor' as const,
    confidence: 0.95, createdAt: ts, updatedAt: ts, tz: 'UTC', ...extra,
  });
  const gaps = inferGaps([mk('a', t0), mk('saved1', t0 + 3 * H, { timeBasis: 'saved' }), mk('b', t0 + 12 * H)], t0 + 13 * H);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].timestamp, t0);
  assert.equal(gaps[0].endTime, t0 + 12 * H);
  assert.match(gaps[0].detail ?? '', /1 saved-time record/);
  assert.match(gaps[0].detail ?? '', /real time is unknown/);
  const none = inferGaps([mk('a', t0), mk('b', t0 + 12 * H)], t0 + 13 * H);
  assert.doesNotMatch(none[0].detail ?? '', /saved-time/);
});

import { buildDayRecap } from '../recap';
test('recap lines quote text read from files and disclose saved-time members without claiming meaning', () => {
  const t0 = Date.parse('2026-11-28T10:00:00+05:30');
  const base = { type: 'document' as const, source: 'import' as const, confidence: 0.9, createdAt: t0, updatedAt: t0, tz: 'Asia/Kolkata' };
  const r = buildDayRecap(t0, [
    { ...base, id: 'd1', timestamp: t0, title: 'bill.txt', contentRead: { status: 'read', method: 'text-pattern', fileName: 'bill.txt', charsRead: 20, truncated: false, items: [{ kind: 'amount', quote: 'Rs 2,850' }] } },
    { ...base, id: 'd2', timestamp: t0 + 600000, title: 'IMG_9.jpg', type: 'photo' as const, timeBasis: 'saved' as const },
  ], t0 + 3600000, 'Asia/Kolkata');
  const text = r.lines.join(' | ');
  assert.match(text, /text in file: Rs 2,850 \(quoted, meaning not checked\)/);
  assert.match(text, /1 saved-time record \(real time unknown\)/);
});
