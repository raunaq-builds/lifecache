import { test } from 'node:test';
import assert from 'node:assert/strict';
import { store, memoryAdapter } from '../../store';
import { demoSignals } from '../../data/demoSeed';
import { detectContradictions } from '../inference';
import { answerQuery } from '../query';
import { Signal } from '../../types';

const NO_SEED: Signal[] = [];
const freshStore = () => {
  const adapter = memoryAdapter();
  store.setAdapter(adapter);
  store.resetForTests();
  return adapter;
};

test('voice inference is removed when its recording is replaced or deleted', async () => {
  freshStore();
  await store.load(() => NO_SEED);
  const note = await store.add({ type: 'voice', timestamp: 1, title: 'Voice', attachmentUri: 'file:///attachments/a.m4a' });
  await store.add({ type: 'voice', timestamp: 1, title: 'AI voice transcription', detail: 'guess', source: 'inferred', relatedSignalId: note.id });
  await store.update(note.id, { title: 'Renamed' });
  assert.equal(store.all.filter((s) => s.relatedSignalId === note.id).length, 1);
  await store.update(note.id, { attachmentUri: 'file:///attachments/b.m4a' });
  assert.equal(store.all.filter((s) => s.relatedSignalId === note.id).length, 0);
  await store.add({ type: 'voice', timestamp: 1, title: 'AI voice transcription', source: 'inferred', relatedSignalId: note.id });
  await store.remove(note.id);
  assert.equal(store.all.some((s) => s.id === note.id || s.relatedSignalId === note.id), false);
});

const manual = (over: Partial<Signal> = {}): Signal => ({
  id: over.id ?? `t-${Math.random().toString(36).slice(2)}`,
  type: 'photo',
  title: 'Test note',
  timestamp: Date.now(),
  source: 'manual',
  confidence: 0.95,
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...over,
});

test('store: first boot seeds demo data once and flags it', async () => {
  const adapter = freshStore();
  await store.load(() => demoSignals());
  const firstCount = store.all.length;
  assert.ok(firstCount > 10, 'demo seeds a real journey');
  assert.equal(await adapter.data.get('lifecache.seeded.v1'), '1');

  // Simulate an app restart: in-memory wiped, storage kept.
  store.resetForTests();
  await store.load(() => demoSignals());
  assert.equal(store.all.length, firstCount, 'restart reloads, never double-seeds');
});

test('store: add, update, delete persist across a simulated restart', async () => {
  freshStore();
  await store.load(() => NO_SEED);
  const a = await store.add({ type: 'photo', timestamp: Date.now(), title: 'Buy chai' });
  await store.update(a.id, { title: 'Buy chai and rusks' });
  const b = await store.add({ type: 'photo', timestamp: Date.now(), title: 'Receipt' });
  await store.remove(b.id);

  store.resetForTests();
  await store.load(() => NO_SEED);
  assert.equal(store.all.length, 1);
  assert.equal(store.all[0].title, 'Buy chai and rusks');
});

test('store: replaceAll (reset demo) and importMany round-trip through storage', async () => {
  freshStore();
  await store.load(() => NO_SEED);
  await store.importMany([
    { type: 'location', timestamp: Date.now(), title: 'Connaught Place', lat: 28.6315, lon: 77.2167 },
    { type: 'calendar', timestamp: Date.now(), title: 'Standup', endTime: Date.now() + 1800000 },
  ]);
  assert.equal(store.all.length, 2);
  await store.replaceAll(demoSignals());

  store.resetForTests();
  await store.load(() => NO_SEED);
  assert.equal(store.all.length, demoSignals().length);
  assert.equal(store.all[0].source !== undefined, true);
});

test('store: corrupted stored JSON is preserved, never overwritten by seed or later writes', async () => {
  const adapter = freshStore();
  await adapter.setItem('lifecache.signals.v1', '{corrupted!!');
  await store.load(() => demoSignals());
  assert.equal(store.all.length, 0, 'unreadable user data must not be replaced by demo seed');
  assert.equal(adapter.data.get('lifecache.signals.v1.corrupt-backup'), '{corrupted!!');
  await store.add({ type: 'photo', timestamp: 1, title: 'new' });
  assert.equal(adapter.data.get('lifecache.signals.v1'), '{corrupted!!', 'persist stays blocked after a read failure');
  assert.equal(store.hadReadFailure, true);
});

test('contradiction: plausible travel speed is NOT flagged', () => {
  const t0 = new Date('2026-11-20T08:00:00+05:30').getTime();
  const sigs = [
    manual({ id: 'p1', type: 'location', title: 'Delhi', lat: 28.6315, lon: 77.2167, timestamp: t0 }),
    // ~200 km in 2.5 h = 80 km/h, perfectly possible by road
    manual({ id: 'p2', type: 'location', title: 'Dehradun', lat: 30.3165, lon: 78.0322, timestamp: t0 + 2.5 * 3600000 }),
  ];
  const cons = detectContradictions(sigs);
  assert.equal(cons.filter((c) => c.kind === 'impossible-travel').length, 0);
});

test('contradiction: overlapping calendar commitments are flagged, adjacent ones are not', () => {
  const t0 = new Date('2026-11-24T10:00:00+05:30').getTime();
  const sigs = [
    manual({ id: 'c1', type: 'calendar', title: 'Dentist', timestamp: t0, endTime: t0 + 3600000 }),
    manual({ id: 'c2', type: 'calendar', title: 'Standup', timestamp: t0 + 1800000 }), // starts mid-dentist
    manual({ id: 'c3', type: 'calendar', title: 'Gym', timestamp: t0 + 3600000 }), // back-to-back, fine
  ];
  const cons = detectContradictions(sigs);
  assert.equal(cons.length, 1);
  assert.equal(cons[0].kind, 'overlap');
  assert.deepEqual(cons[0].signalIds.sort(), ['c1', 'c2']);
});

test('query: a keyword with zero matches admits it instead of fabricating', () => {
  const answer = answerQuery('where was the spaceship', demoSignals(), Date.now());
  const text = [answer.headline, answer.emptyText ?? '', ...answer.recapLines].join(' ').toLowerCase();
  assert.match(text, /nothing found|no record|couldn't find|no signals/);
  assert.equal(answer.matched.length, 0, 'no records are invented to satisfy the question');
});

test('query: empty dataset answers honestly for any day', () => {
  const answer = answerQuery('what happened yesterday', [], Date.now());
  const text = [answer.headline, answer.emptyText ?? '', ...answer.recapLines].join(' ').toLowerCase();
  assert.match(text, /nothing found|no record|no signals/);
  assert.equal(answer.matched.length, 0);
});
