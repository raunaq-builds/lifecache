import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVITY_OVERLAP_MS, ACTIVITY_WINDOW_MS, activityQueryStart, activityWindow, mapForegroundActivity, scanActivityWindow } from '../../capture/activityCore';
import type { NewSignal } from '../../store';

test('activity windows are bounded and mapping keeps only actual foreground-event facts', () => {
  assert.equal(activityQueryStart(1000, 1000), 1001, 'never read the opt-in millisecond');
  assert.equal(activityQueryStart(1000, 1000 + ACTIVITY_OVERLAP_MS + 500), 1500);
  assert.equal(activityQueryStart(0, 1000), null);
  assert.deepEqual(activityWindow(1000, 1000 + 2 * ACTIVITY_WINDOW_MS), { from: 1000, until: 1000 + ACTIVITY_WINDOW_MS });
  assert.equal(activityWindow(0, 1000), null);
  assert.equal(activityWindow(2000, 1000), null);
  assert.equal(mapForegroundActivity({ packageName: 'org.example.app', timestamp: 999 }, 1000, 2000), null);
  assert.equal(mapForegroundActivity({ packageName: 'org.example.app', timestamp: 2000 }, 1000, 2000), null);
  assert.equal(mapForegroundActivity({ packageName: '../bad', timestamp: 1500 }, 1000, 2000), null);
  const item = mapForegroundActivity({ packageName: 'org.example.app', timestamp: 1500 }, 1000, 2000)!;
  assert.equal(item.type, 'app');
  assert.equal(item.source, 'sensor');
  assert.equal(item.timestamp, 1500);
  assert.equal(item.tz, 'UTC', 'the event does not supply its historical local time zone');
  assert.equal(item.externalId, 'activity:org.example.app:1500');
  assert.match(item.detail!, /what happened inside it is unknown/i);
});

test('an initially paused or unauthorized activity scan never queries or advances', async () => {
  for (const gate of ['paused', 'permission'] as const) {
    let queries = 0;
    let watermark = 0;
    const result = await scanActivityWindow({
      from: 1000, now: 2000,
      active: () => gate !== 'paused',
      hasAccess: async () => gate !== 'permission',
      query: async () => { queries++; return []; },
      save: async () => 0,
      hadPersistFailure: () => false,
      advance: (value) => { watermark = value; },
    });
    assert.equal(result.scanned, false);
    assert.equal(queries, 0);
    assert.equal(watermark, 0);
  }
});

test('withdrawal or permission loss during activity query discards the in-flight data', async () => {
  for (const withdrawal of ['pause', 'permission'] as const) {
    let active = true;
    let permission = true;
    let writes = 0;
    let watermark = 0;
    const result = await scanActivityWindow({
      from: 1000, now: 2000,
      active: () => active,
      hasAccess: async () => permission,
      query: async () => {
        if (withdrawal === 'pause') active = false;
        else permission = false;
        return [{ packageName: 'org.example.app', timestamp: 1500 }];
      },
      save: async () => { writes++; return 1; },
      hadPersistFailure: () => false,
      advance: (value) => { watermark = value; },
    });
    assert.equal(result.scanned, false);
    assert.equal(writes, 0);
    assert.equal(watermark, 0);
  }
});

test('failed storage or a pause during persistence does not advance the activity watermark', async () => {
  for (const failure of ['storage', 'pause'] as const) {
    let active = true;
    let watermark = 0;
    let saved: NewSignal[] = [];
    const result = await scanActivityWindow({
      from: 1000, now: 2000,
      active: () => active,
      hasAccess: async () => true,
      query: async () => [{ packageName: 'org.example.app', timestamp: 1500 }],
      save: async (items) => { saved = items; if (failure === 'pause') active = false; return items.length; },
      hadPersistFailure: () => failure === 'storage',
      advance: (value) => { watermark = value; },
    });
    assert.equal(saved.length, 1);
    assert.equal(result.scanned, false);
    assert.equal(watermark, 0);
  }
});

test('successful activity scan advances only to the queried exclusive end', async () => {
  let watermark = 0;
  let queried: number[] = [];
  const result = await scanActivityWindow({
    from: 1000, now: 1000 + 2 * ACTIVITY_WINDOW_MS,
    active: () => true,
    hasAccess: async () => true,
    query: async (from, until) => { queried = [from, until]; return []; },
    save: async () => { throw new Error('no records to save'); },
    hadPersistFailure: () => false,
    advance: (value) => { watermark = value; },
  });
  assert.equal(result.scanned, true);
  assert.deepEqual(queried, [1000, 1000 + ACTIVITY_WINDOW_MS]);
  assert.equal(watermark, 1000 + ACTIVITY_WINDOW_MS);
});
