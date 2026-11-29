import test from 'node:test';
import assert from 'node:assert/strict';
import { mapInboxSms, scanSmsWindow, smsQueryStart, smsWindow, SMS_OVERLAP_MS, SMS_WINDOW_MS } from '../../capture/messagesCore';

test('SMS windows preserve the opt-in boundary and revisit delayed records', () => {
  assert.equal(smsQueryStart(1000, 1000), 1001);
  assert.equal(smsQueryStart(1000, 1000 + SMS_OVERLAP_MS + 200), 1200);
  assert.equal(smsQueryStart(0, 1000), null);
  assert.deepEqual(smsWindow(1000, 1000 + 2 * SMS_WINDOW_MS), { from: 1000, until: 1000 + SMS_WINDOW_MS });
  assert.equal(smsWindow(2000, 1000), null);
});

test('only valid inbox rows in the requested interval become literal, UTC evidence', () => {
  const sample = { id: '42', timestamp: 1500, address: '+10000000000', body: 'SAMPLE: meet at 6:30 PM' };
  assert.equal(mapInboxSms({ ...sample, timestamp: 999 }, 1000, 2000), null);
  assert.equal(mapInboxSms({ ...sample, timestamp: 2000 }, 1000, 2000), null);
  assert.equal(mapInboxSms({ ...sample, id: '../42' }, 1000, 2000), null);
  const item = mapInboxSms(sample, 1000, 2000)!;
  assert.equal(item.source, 'sensor');
  assert.equal(item.type, 'message');
  assert.equal(item.tz, 'UTC');
  assert.equal(item.detail, `SMS text: ${sample.body}`);
  assert.deepEqual(item.people, [sample.address]);
  assert.equal(item.externalId, 'sms-inbox:42:1500');
  const long = mapInboxSms({ ...sample, body: 'x'.repeat(4095) + '😀tail' }, 1000, 2000)!;
  assert.equal(long.detail, `SMS text (excerpt): ${'x'.repeat(4095)}`);
});

test('SMS query never reads without consent or permission and discards data when either changes', async () => {
  for (const mode of ['off', 'permission', 'pause-during-query', 'permission-during-query'] as const) {
    let active = mode !== 'off';
    let permission = mode !== 'permission';
    let queries = 0;
    let writes = 0;
    let watermark = 0;
    const result = await scanSmsWindow({
      from: 1000, now: 2000,
      active: () => active,
      hasAccess: async () => permission,
      query: async () => {
        queries++;
        if (mode === 'pause-during-query') active = false;
        if (mode === 'permission-during-query') permission = false;
        return [{ id: '1', timestamp: 1500, address: '', body: 'SAMPLE' }];
      },
      save: async () => { writes++; return 1; },
      hadPersistFailure: () => false,
      advance: (value) => { watermark = value; },
    });
    assert.equal(result.scanned, false);
    assert.equal(queries, mode === 'off' || mode === 'permission' ? 0 : 1);
    assert.equal(writes, 0);
    assert.equal(watermark, 0);
  }
});

test('SMS storage failure and pause during save do not advance the watermark', async () => {
  for (const mode of ['storage', 'pause'] as const) {
    let active = true;
    let watermark = 0;
    const result = await scanSmsWindow({
      from: 1000, now: 2000,
      active: () => active,
      hasAccess: async () => true,
      query: async () => [{ id: '1', timestamp: 1500, address: '', body: 'SAMPLE' }],
      save: async (items) => { if (mode === 'pause') active = false; return items.length; },
      hadPersistFailure: () => mode === 'storage',
      advance: (value) => { watermark = value; },
    });
    assert.equal(result.scanned, false);
    assert.equal(watermark, 0);
  }
});

test('a successful SMS scan advances to the queried exclusive end', async () => {
  let watermark = 0;
  let range: number[] = [];
  const result = await scanSmsWindow({
    from: 1000, now: 1000 + 2 * SMS_WINDOW_MS,
    active: () => true,
    hasAccess: async () => true,
    query: async (from, until) => { range = [from, until]; return []; },
    save: async () => { throw new Error('empty scan should not save'); },
    hadPersistFailure: () => false,
    advance: (value) => { watermark = value; },
  });
  assert.equal(result.scanned, true);
  assert.deepEqual(range, [1000, 1000 + SMS_WINDOW_MS]);
  assert.equal(watermark, 1000 + SMS_WINDOW_MS);
});
