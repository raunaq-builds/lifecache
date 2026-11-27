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
