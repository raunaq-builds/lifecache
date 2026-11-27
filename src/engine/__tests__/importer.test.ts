import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseImport, IMPORT_MAX_RECORDS } from '../importer';

const row = (over: Record<string, unknown> = {}) => ({
  type: 'photo',
  at: '2026-11-24T09:12:00+05:30',
  title: 'Garage receipt',
  ...over,
});

test('import: invalid JSON reports a parse error and imports nothing', () => {
  const r = parseImport('[{"type": "photo", bad json');
  assert.equal(r.valid.length, 0);
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0], /Not valid JSON/);
});

test('import: non-array JSON is rejected', () => {
  const r = parseImport('{"type":"photo"}');
  assert.equal(r.valid.length, 0);
  assert.match(r.errors[0], /array/);
});

test('import: empty array says there is nothing to import', () => {
  const r = parseImport('[]');
  assert.equal(r.valid.length, 0);
  assert.match(r.errors[0], /empty/);
});

test('import: over the size bound rejects the whole batch', () => {
  const big = Array.from({ length: IMPORT_MAX_RECORDS + 1 }, () => row());
  const r = parseImport(JSON.stringify(big));
  assert.equal(r.valid.length, 0);
  assert.equal(r.rejected, IMPORT_MAX_RECORDS + 1);
  assert.match(r.errors[0], /Too many records/);
});

test('import: at the size bound is accepted', () => {
  const ok = Array.from({ length: IMPORT_MAX_RECORDS }, () => row());
  const r = parseImport(JSON.stringify(ok));
  assert.equal(r.valid.length, IMPORT_MAX_RECORDS);
  assert.equal(r.errors.length, 0);
});

test('import: bad rows are skipped with reasons, good rows import', () => {
  const r = parseImport(
    JSON.stringify([
      row(),
      row({ type: 'hologram' }),
      row({ title: '' }),
      row({ at: 'not-a-date' }),
      'junk',
    ]),
  );
  assert.equal(r.valid.length, 1);
  assert.equal(r.rejected, 4);
  assert.equal(r.errors.length, 4);
  assert.equal(r.valid[0].source, 'import');
  assert.equal(r.valid[0].confidence, 0.9);
});

test('import: oversized strings are clipped, not rejected', () => {
  const r = parseImport(JSON.stringify([row({ title: 'x'.repeat(500) })]));
  assert.equal(r.valid.length, 1);
  assert.equal(r.valid[0].title!.length, 200);
});

test('import: non-finite coordinates are dropped, timestamps normalized', () => {
  const r = parseImport(
    JSON.stringify([row({ lat: 'delhi', lon: NaN, people: 'not-an-array' })]),
  );
  assert.equal(r.valid.length, 1);
  assert.equal(r.valid[0].lat, undefined);
  assert.equal(r.valid[0].lon, undefined);
  assert.equal(r.valid[0].people, undefined);
  assert.ok(!isNaN(r.valid[0].timestamp));
});

test('roundtrip: accepts own export format (timestamp + tz), strips attachment references honestly', () => {
  // Exactly what the Export button writes: JSON.stringify(store.all).
  const exported = JSON.stringify([
    {
      id: 'sig_x', source: 'camera', confidence: 0.95,
      type: 'photo', title: 'Lab table', timestamp: 1763990400000,
      tz: 'Asia/Calcutta', detail: 'whiteboard', place: 'BML C-201',
      lat: 28.4, lon: 77.1, people: ['Aarav'],
      attachmentUri: 'file:///data/user/0/app.lifecache.mobile/files/attachments/photo_1.jpg',
      attachmentName: 'photo_1.jpg', attachmentMime: 'image/jpeg',
    },
  ]);
  const r = parseImport(exported);
  assert.deepEqual(r.errors, []);
  assert.equal(r.valid.length, 1);
  assert.equal(r.valid[0].timestamp, 1763990400000);
  assert.equal(r.valid[0].tz, 'Asia/Calcutta');
  assert.equal(r.valid[0].place, 'BML C-201');
  assert.deepEqual(r.valid[0].people, ['Aarav']);
  assert.equal(r.valid[0].attachmentUri, undefined);
  assert.equal(r.attachmentsSkipped, 1);
});

test('roundtrip: bad timestamps still rejected; unknown timezone dropped but record kept', () => {
  const bad = parseImport('[{"type":"message","title":"x"}]');
  assert.equal(bad.valid.length, 0);
  assert.equal(bad.rejected, 1);
  const odd = parseImport('[{"type":"message","title":"x","timestamp":1763990400000,"tz":"Mars/Olympus"}]');
  assert.equal(odd.valid.length, 1);
  assert.equal(odd.valid[0].tz, undefined);
  assert.equal(odd.attachmentsSkipped, 0);
});
