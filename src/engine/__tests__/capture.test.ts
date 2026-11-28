import test from 'node:test';
import assert from 'node:assert/strict';
import { mapCalendarEvent } from '../../capture/calendarMap';
import { store as st, memoryAdapter } from '../../store';

test('calendar map: keeps title/time/place/tz, drops notes, labels as sensor with stable externalId', () => {
  const r = mapCalendarEvent({
    id: 'e1', instanceId: 'e1-20261120', title: ' Garage visit ', location: 'Sharma Motors', timeZone: 'Asia/Kolkata',
    startDate: '2026-11-20T12:30:00+05:30', endDate: '2026-11-20T15:00:00+05:30', status: 'confirmed',
    notes: 'SECRET NOTE',
  } as never)!;
  assert.equal(r.type, 'calendar');
  assert.equal(r.title, 'Garage visit');
  assert.equal(r.place, 'Sharma Motors');
  assert.equal(r.source, 'sensor');
  assert.equal(r.externalId, 'cal:e1-20261120');
  assert.equal(r.endTime! - r.timestamp, 150 * 60000);
  assert.ok(!JSON.stringify(r).includes('SECRET'));
});

test('calendar map: cancelled and unreadable events are skipped, empty title gets a neutral label', () => {
  assert.equal(mapCalendarEvent({ id: 'x', startDate: '2026-11-20T10:00:00Z', status: 'canceled' }), null);
  assert.equal(mapCalendarEvent({ id: 'x', startDate: 'not a date' }), null);
  assert.equal(mapCalendarEvent({ id: 'x', title: '  ', startDate: '2026-11-20T10:00:00Z' })!.title, 'Calendar event');
});

test('store.importUnique: repeats across scans and inside one batch are skipped', async () => {
  st.setAdapter(memoryAdapter());
  st.resetForTests();
  await st.load(() => []);
  const ev = mapCalendarEvent({ id: 'a', instanceId: 'a1', title: 'T', startDate: '2026-11-20T10:00:00Z' })!;
  const n1 = await st.importUnique([ev, ev]);
  const n2 = await st.importUnique([ev]);
  assert.equal(n1, 1);
  assert.equal(n2, 0);
  assert.equal(st.all.filter((s) => s.type === 'calendar').length, 1);
});

import { planPhotoScan, PhotoLib, PhotoAsset, FIRST_SCAN_CAP, PAGE_SIZE, MAX_PAGES_PER_SCAN } from '../../capture/photoScanCore';

function fakeLib(all: PhotoAsset[], albums: Record<string, string> = {}): PhotoLib & { calls: number } {
  const lib = {
    calls: 0,
    async getPage(o: { first: number; after?: string; ascending: boolean; createdAfter?: number; createdBefore?: number }) {
      lib.calls++;
      let a = all.filter((x) => (o.createdAfter == null || x.creationTime >= o.createdAfter) && (o.createdBefore == null || x.creationTime <= o.createdBefore));
      a = a.sort((x, y) => (o.ascending ? x.creationTime - y.creationTime : y.creationTime - x.creationTime));
      const start = o.after ? Number(o.after) : 0;
      const slice = a.slice(start, start + o.first);
      return { assets: slice, endCursor: String(start + slice.length), hasNextPage: start + slice.length < a.length };
    },
    async albumTitles() { return albums; },
    async locationOf() { return null; },
  };
  return lib;
}
const mkPhoto = (i: number, extra: Partial<PhotoAsset> = {}): PhotoAsset => ({ id: `p${i}`, filename: `IMG_${i}.jpg`, creationTime: 1000 + i, ...extra });

test('photo scan: first scan imports only the newest 60 even for a huge library', async () => {
  const lib = fakeLib(Array.from({ length: 500 }, (_, i) => mkPhoto(i)));
  const r = await planPhotoScan(lib, 0, 1_000_000, 'history');
  assert.equal(r.inputs.length, FIRST_SCAN_CAP);
  assert.ok(r.firstScan);
  assert.equal(r.inputs[0].externalId, 'photo:p499');
});

test('photo scan: a backlog bigger than one page is imported fully and exactly once', async () => {
  const lib = fakeLib(Array.from({ length: 250 }, (_, i) => mkPhoto(i)));
  const r = await planPhotoScan(lib, 999, 1_000_000);
  assert.equal(r.inputs.length, 250);
  assert.equal(new Set(r.inputs.map((i) => i.externalId)).size, 250);
  assert.equal(r.watermark, 1_000_000);
  assert.ok(!r.partial);
});

test('photo scan: photos created after the scan started wait for the next scan', async () => {
  const lib = fakeLib([mkPhoto(1), mkPhoto(2, { creationTime: 5000 })]);
  const r = await planPhotoScan(lib, 500, 4000);
  assert.deepEqual(r.inputs.map((i) => i.externalId), ['photo:p1']);
  assert.equal(r.watermark, 4000);
  const r2 = await planPhotoScan(lib, r.watermark, 9000);
  assert.deepEqual(r2.inputs.map((i) => i.externalId), ['photo:p2']);
});

test('photo scan: the page cap stops early and the watermark only advances to what was read', async () => {
  const n = PAGE_SIZE * MAX_PAGES_PER_SCAN + 50;
  const lib = fakeLib(Array.from({ length: n }, (_, i) => mkPhoto(i)));
  const r = await planPhotoScan(lib, 999, 1_000_000);
  assert.ok(r.partial);
  assert.equal(r.inputs.length, PAGE_SIZE * MAX_PAGES_PER_SCAN);
  assert.ok(r.watermark < 1_000_000);
});

test('photo scan: screenshots are typed by album or filename, and say content is not read', async () => {
  const lib = fakeLib([mkPhoto(1, { albumId: 'a1' }), mkPhoto(2, { filename: 'Screenshot_2026.png' }), mkPhoto(3)], { a1: 'Screenshots' });
  const r = await planPhotoScan(lib, 500, 4000);
  const byId = Object.fromEntries(r.inputs.map((i) => [i.externalId, i]));
  assert.equal(byId['photo:p1'].type, 'screenshot');
  assert.equal(byId['photo:p2'].type, 'screenshot');
  assert.equal(byId['photo:p3'].type, 'photo');
  assert.ok(/not read/.test(byId['photo:p1'].detail ?? ''));
});

test('photo scan + store: overlapping scans (same watermark) import each photo once', async () => {
  st.setAdapter(memoryAdapter());
  st.resetForTests();
  await st.load(() => []);
  const lib = fakeLib(Array.from({ length: 30 }, (_, i) => mkPhoto(i)));
  const a = await planPhotoScan(lib, 999, 1_000_000);
  const b = await planPhotoScan(lib, 999, 1_000_000);
  const n = (await st.importUnique(a.inputs)) + (await st.importUnique(b.inputs));
  assert.equal(n, 30);
});

test('store: undefined fields never overwrite defaults; user-deleted device records are not re-imported; sync removes/updates', async () => {
  st.setAdapter(memoryAdapter());
  st.resetForTests();
  await st.load(() => []);
  await st.importMany([{ type: 'photo', title: 'x', timestamp: 1, source: undefined, confidence: undefined } as never]);
  assert.equal(st.all[0].source, 'import');
  assert.equal(st.all[0].confidence, 0.9);
  const mk2 = (id: string, title: string, ts: number) => mapCalendarEvent({ id, instanceId: id, title, startDate: new Date(ts).toISOString(), endDate: new Date(ts + 3600000).toISOString() })!;
  const T = Date.now() - 86400000;
  let r = await st.syncExternal('cal:', T - 1000, T + 10_000_000, [mk2('a', 'Old title', T), mk2('b', 'Gone soon', T + 5000)]);
  assert.deepEqual(r, { added: 2, removed: 0, updated: 0 });
  r = await st.syncExternal('cal:', T - 1000, T + 10_000_000, [mk2('a', 'New title', T)]);
  assert.deepEqual(r, { added: 0, removed: 1, updated: 1 });
  assert.ok(st.all.some((s) => s.title === 'New title'));
  assert.ok(!st.all.some((s) => s.title === 'Gone soon'));
  const mine = st.all.find((s) => s.title === 'New title')!;
  await st.remove(mine.id);
  r = await st.syncExternal('cal:', T - 1000, T + 10_000_000, [mk2('a', 'New title', T)]);
  assert.equal(r.added, 0, 'user deleted it: it must stay deleted');
});

test('calendar: one empty answer never deletes imported entries; a second consecutive one does', async () => {
  const { holdEmptyCalendarSync } = await import('../../capture/calendarMap');
  assert.equal(holdEmptyCalendarSync(0, 3, 0), true, 'first empty scan with prior imports is held');
  assert.equal(holdEmptyCalendarSync(0, 3, 1), false, 'second consecutive empty scan is accepted');
  assert.equal(holdEmptyCalendarSync(0, 0, 0), false, 'nothing imported, nothing to protect');
  assert.equal(holdEmptyCalendarSync(2, 3, 0), false, 'normal non-empty sync proceeds');
});

test('save-time (undated) records are never counted as agreement and say so', async () => {
  const { eventConfidence } = await import('../../capture/../engine/corroboration');
  const mk = (id: string, type: any, extra: any = {}) => ({ id, type, timestamp: 1000, title: id, source: 'sensor', confidence: 0.5, createdAt: 0, updatedAt: 0, ...extra });
  const cl = (signals: any[]) => ({ id: 'c', start: 1000, end: 1000, signals } as any);
  const two = eventConfidence(cl([mk('a', 'photo', { timeBasis: 'saved' }), mk('b', 'screenshot', { timeBasis: 'saved' })]));
  assert.equal(two.label, 'save time only');
  assert.ok(two.score <= 0.2);
  assert.ok(two.reasons.some((r) => /saved to this phone, not when it was taken/.test(r)));
  const mixed = eventConfidence(cl([mk('a', 'photo', { timeBasis: 'saved' }), mk('c', 'location', { confidence: 0.9 })]));
  assert.equal(mixed.label, 'one kind of record', 'a save-time photo does not make a second kind');
  const real = eventConfidence(cl([mk('a', 'photo', { confidence: 0.9 }), mk('c', 'location', { confidence: 0.9 })]));
  assert.equal(real.label, 'two kinds agree', 'dated records still corroborate');
});

test('first scan defaults to "from now": nothing already in the library is imported, watermark starts at scan start', async () => {
  const lib = fakeLib(Array.from({ length: 200 }, (_, i) => mkPhoto(i)));
  const r = await planPhotoScan(lib, 0, 1_000_000);
  assert.equal(r.inputs.length, 0);
  assert.equal(r.watermark, 1_000_000);
  assert.ok(r.firstScan);
});
