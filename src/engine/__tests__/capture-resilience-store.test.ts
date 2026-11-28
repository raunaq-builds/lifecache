import test from 'node:test';
import assert from 'node:assert/strict';
import { store as st, memoryAdapter } from '../../store';

test('corrupted stored JSON: original is backed up, app starts empty (not demo), later writes cannot clobber it', async () => {
  const adapter = memoryAdapter();
  st.setAdapter(adapter);
  st.resetForTests();
  // Torn JSON with real user data still inside (truncated write, full storage).
  await adapter.setItem('lifecache.signals.v1', '[{"id":"real-1",');
  await st.load(() => [{ id: 'demo-x' } as never]);

  assert.equal(st.all.length, 0, 'must not fall back to demo seed over unreadable user data');
  assert.equal(
    adapter.data.get('lifecache.signals.v1.corrupt-backup'),
    '[{"id":"real-1",',
    'the unreadable original must be preserved under a backup key',
  );

  // Any later write must not overwrite the possibly-recoverable stored value.
  await st.add({ type: 'location', timestamp: 1, title: 't', source: 'sensor' } as never);
  assert.equal(
    adapter.data.get('lifecache.signals.v1'),
    '[{"id":"real-1",',
    'persistence must stay blocked after a read failure',
  );
  assert.equal(st.hadReadFailure, true, 'UI needs a way to surface this');
});

test('a failed persist is flagged instead of silently losing records at next restart', async () => {
  const adapter = memoryAdapter();
  st.setAdapter(adapter);
  st.resetForTests();
  await st.load(() => []);
  adapter.setItem = async () => {
    throw new Error('storage full');
  };
  await st.add({ type: 'photo', timestamp: 1, title: 't' } as never);
  assert.equal(st.hadPersistFailure, true, 'silent data loss must be visible');
});

test('failed tombstone write keeps the warning even when the records write succeeds; a retry clears it', async () => {
  const adapter = memoryAdapter();
  st.setAdapter(adapter);
  st.resetForTests();
  await st.load(() => []);
  const sig = await st.add({ type: 'calendar', timestamp: 5, title: 'ev', source: 'imported', externalId: 'ext-1' } as never);
  const realSet = adapter.setItem;
  let failTomb = true;
  adapter.setItem = async (k, v) => {
    if (failTomb && k === 'lifecache.tombstones.v1') throw new Error('storage full');
    return realSet(k, v);
  };
  await st.remove(sig.id);
  assert.equal(adapter.data.has('lifecache.tombstones.v1'), false, 'tombstone did not reach storage');
  assert.equal(st.hadPersistFailure, true, 'failed tombstone must warn even though the records write succeeded');
  // an unrelated successful records write must not clear the unresolved tombstone failure
  failTomb = true;
  await st.add({ type: 'note', timestamp: 6, title: 'later' } as never);
  assert.equal(st.hadPersistFailure, true, 'later records write must not hide the unresolved tombstone failure');
  // space is back: the next write retries the tombstones durably and clears the warning
  failTomb = false;
  await st.add({ type: 'note', timestamp: 7, title: 'later2' } as never);
  assert.equal(JSON.parse(adapter.data.get('lifecache.tombstones.v1')!).includes('ext-1'), true, 'tombstone is durable after retry');
  assert.equal(st.hadPersistFailure, false, 'warning clears once tombstones are durable');
});

test('retrySave: clears only on a real success, covers both writes, and never runs after a read failure', async () => {
  const adapter = memoryAdapter();
  st.setAdapter(adapter);
  st.resetForTests();
  await st.load(() => []);
  const realSet = adapter.setItem;
  let full = true;
  adapter.setItem = async (k, v) => { if (full) throw new Error('storage full'); return realSet(k, v); };
  const sig = await st.add({ type: 'calendar', timestamp: 5, title: 'ev', source: 'imported', externalId: 'ext-9' } as never);
  await st.remove(sig.id);
  await st.add({ type: 'note', timestamp: 6, title: 'kept in memory' } as never);
  assert.equal(st.hadPersistFailure, true);
  assert.equal(await st.retrySave(), false, 'still full: retry must not claim success');
  assert.equal(st.hadPersistFailure, true);
  full = false;
  assert.equal(await st.retrySave(), true);
  assert.equal(st.hadPersistFailure, false);
  assert.ok(JSON.parse(adapter.data.get('lifecache.signals.v1')!).some((x: { title: string }) => x.title === 'kept in memory'), 'the in-memory record is now durable');
  assert.ok(JSON.parse(adapter.data.get('lifecache.tombstones.v1')!).includes('ext-9'), 'tombstone durable too');

  // read failure: retry must not overwrite the unreadable stored copy
  const a2 = memoryAdapter();
  a2.data.set('lifecache.signals.v1', '[{"id":"real-1",');
  st.setAdapter(a2);
  st.resetForTests();
  await st.load(() => []);
  assert.equal(st.hadReadFailure, true);
  assert.equal(await st.retrySave(), false);
  assert.equal(a2.data.get('lifecache.signals.v1'), '[{"id":"real-1",', 'unreadable copy untouched');
});
