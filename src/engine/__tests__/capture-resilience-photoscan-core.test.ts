import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planPhotoScan,
  PhotoLib,
  PhotoAsset,
  PAGE_SIZE,
  MAX_PAGES_PER_SCAN,
} from '../../capture/photoScanCore';
import { store as st, memoryAdapter } from '../../store';

// Android MediaStore DATE_ADDED has whole-second precision and the boundary
// operator of expo-media-library's createdAfter filter is not something the
// app can rely on (expo's own tests only assert >=; platform behavior has
// differed across versions). Model the WORST case: an EXCLUSIVE filter.
function exclusiveLib(all: PhotoAsset[]): PhotoLib {
  return {
    async getPage(o) {
      let a = all.filter(
        (x) =>
          (o.createdAfter == null || x.creationTime > o.createdAfter) &&
          (o.createdBefore == null || x.creationTime <= o.createdBefore),
      );
      a = a.sort((x, y) => (o.ascending ? x.creationTime - y.creationTime : y.creationTime - x.creationTime));
      const start = o.after ? Number(o.after) : 0;
      const slice = a.slice(start, start + o.first);
      return {
        assets: slice,
        endCursor: String(start + slice.length),
        hasNextPage: start + slice.length < a.length,
      };
    },
    async albumTitles() {
      return {};
    },
    async locationOf() {
      return null;
    },
  };
}

const mk = (id: string, t: number): PhotoAsset => ({ id, filename: `${id}.jpg`, creationTime: t });

test('partial scan: assets sharing the boundary second are not lost even with an exclusive createdAfter filter', async () => {
  st.setAdapter(memoryAdapter());
  st.resetForTests();
  await st.load(() => []);

  const cap = PAGE_SIZE * MAX_PAGES_PER_SCAN; // one full partial scan
  const assets: PhotoAsset[] = [];
  // 2000 assets spread across seconds 1000..2999 (one per ms step)...
  for (let i = 0; i < cap; i++) assets.push(mk(`bulk-${i}`, 1000 + i));
  // ...plus 5 more sharing the boundary second with the newest one read.
  for (let i = 0; i < 5; i++) assets.push(mk(`boundary-${i}`, 1000 + cap - 1));
  const lib = exclusiveLib(assets);

  const first = await planPhotoScan(lib, 999, 50000);
  assert.ok(first.partial, 'page cap must stop this scan');
  assert.equal(first.inputs.length, cap);
  await st.importUnique(first.inputs);

  // Whatever the first scan could not read must arrive on the NEXT scan.
  const second = await planPhotoScan(lib, first.watermark, 60000);
  assert.ok(!second.partial, 're-scan must finish the backlog');
  await st.importUnique(second.inputs);
  const unique = new Set(st.all.map((s) => s.externalId));
  assert.equal(unique.size, cap + 5, 'boundary-second assets must not be skipped permanently');
  // And the overlap this creates must not duplicate anything.
  assert.equal(st.all.length, cap + 5);
});

test('partial scan: a single-second backlog larger than the page cap still advances (no livelock)', async () => {
  const cap = PAGE_SIZE * MAX_PAGES_PER_SCAN;
  // Pathological: MORE same-second assets than one scan can read.
  const assets: PhotoAsset[] = [];
  for (let i = 0; i < cap + 5; i++) assets.push(mk(`same-${i}`, 1000));
  const lib = exclusiveLib(assets);

  const first = await planPhotoScan(lib, 999, 5000);
  assert.ok(first.partial);
  assert.equal(first.watermark, 1000, 'watermark must advance even though same-second stragglers may be lost');
  const second = await planPhotoScan(lib, first.watermark, 9000);
  assert.ok(!second.partial, 'next scan must not re-read the same pages forever');
});

test('undated files (no capture date) import by save time, labelled, within the same scope; dated ones are not duplicated', async () => {
  const all: PhotoAsset[] = [
    { id: 'd1', filename: 'dated.jpg', creationTime: 40000, modificationTime: 41000 },
    { id: 'u1', filename: 'Screenshot_new.png', creationTime: 0, modificationTime: 45000 },
    { id: 'u0', filename: 'Screenshot_old.png', creationTime: 0, modificationTime: 1000 },
    { id: 'u2', filename: 'future.png', creationTime: 0, modificationTime: 99999 },
  ];
  const lib: PhotoLib = {
    ...exclusiveLib(all.filter((a) => a.creationTime > 0)),
    async getRecentBySaveTime(n) {
      return [...all].sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0)).slice(0, n);
    },
  };
  const later = await planPhotoScan(lib, 30000, 50000);
  const ids = later.inputs.map((i) => i.externalId).sort();
  assert.deepEqual(ids, ['photo:d1', 'photo:u1'], 'old undated and future undated are left out');
  const u1 = later.inputs.find((i) => i.externalId === 'photo:u1')!;
  assert.equal(u1.timestamp, 45000);
  assert.match(u1.detail ?? '', /saved to the phone, not when it was taken/);
  const first = await planPhotoScan(lib, 0, 50000, 'history');
  assert.ok(first.inputs.some((i) => i.externalId === 'photo:u0'), 'first scan takes newest files incl. older undated');
});
