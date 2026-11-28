import test from 'node:test';
import assert from 'node:assert/strict';
import { processPendingPhotoText, MAX_TEXT_READS_PER_RUN, MAX_TRIES, isPendingTextRead } from '../../capture/photoText';
import type { Signal } from '../../types';

let n = 0;
const mk = (id: string, over: Partial<Signal> = {}): Signal =>
  ({ id: 'id' + id + n++, type: 'screenshot', timestamp: 1000 + Number(id.replace(/\D/g, '') || 0), title: `${id}.png`, detail: 'Screenshot file', source: 'sensor', confidence: 0.9, externalId: `photo:${id}`, createdAt: 5000, updatedAt: 5000, ...over } as Signal);

function harness(sigs: Signal[], opts: { text?: string | ((u: string) => string); uri?: (a: string) => string | null; allowed?: () => boolean; recognize?: boolean; since?: number; max?: number } = {}) {
  const list = sigs;
  const deps = {
    all: () => list,
    update: async (id: string, patch: Partial<Signal>) => { const i = list.findIndex((s) => s.id === id); list[i] = { ...list[i], ...patch }; },
    uriOf: async (a: string) => (opts.uri ? opts.uri(a) : `file:///${a}`),
    recognize: opts.recognize === false ? null : async (u: string) => { const t = typeof opts.text === 'function' ? opts.text(u) : opts.text ?? 'Total Rs 4,250.00 on 12 Mar 2026 at 6:30 PM'; return t; },
    allowed: opts.allowed ?? (() => true),
    since: opts.since ?? 0,
    max: opts.max,
  };
  return { list, deps };
}

test('stores exact quotes with a misread caution and marks the record done', async () => {
  const { list, deps } = harness([mk('a')]);
  assert.equal(await processPendingPhotoText(deps), 1);
  assert.equal(list[0].contentRead?.method, 'ocr');
  assert.deepEqual(list[0].contentRead?.items.map((i) => i.quote), ['Rs 4,250.00', '12 Mar 2026', '6:30 PM']);
  assert.ok(list[0].contentRead?.items.every((i) => /misread/.test(i.caution ?? '')));
  assert.match(list[0].detail ?? '', /can be misread/);
  assert.equal(list[0].textReadDone, true);
});

test('beyond the per-run cap: the rest stay pending and are read on later runs, none skipped', async () => {
  const sigs = Array.from({ length: 45 }, (_, i) => mk(String(i)));
  const { list, deps } = harness(sigs);
  assert.equal(await processPendingPhotoText(deps), MAX_TEXT_READS_PER_RUN);
  assert.equal(list.filter((s) => s.textReadDone).length, 20);
  assert.equal(await processPendingPhotoText(deps), 20);
  assert.equal(await processPendingPhotoText(deps), 5);
  assert.equal(list.filter((s) => s.textReadDone).length, 45);
  assert.equal(await processPendingPhotoText(deps), 0);
});

test('read failure is retried up to MAX_TRIES then given up, never marked read', async () => {
  const { list, deps } = harness([mk('a')], { text: () => { throw new Error('boom'); } });
  for (let i = 0; i < MAX_TRIES; i++) assert.equal(await processPendingPhotoText(deps), 1);
  assert.equal(list[0].textReadTries, MAX_TRIES);
  assert.equal(list[0].contentRead?.status, 'failed'); // visible give-up, never 'read'
  assert.equal(list[0].textReadDone, undefined);
  assert.equal(await processPendingPhotoText(deps), 0);
});

test('a missing file counts as a failed try; an unreadable-for-figures picture is done with no content', async () => {
  const { list, deps } = harness([mk('gone'), mk('words')], { uri: (a) => (a === 'gone' ? null : `file:///${a}`), text: 'only words here' });
  await processPendingPhotoText(deps);
  const gone = list.find((s) => s.externalId === 'photo:gone') as Signal;
  const words = list.find((s) => s.externalId === 'photo:words') as Signal;
  assert.equal(gone.textReadTries, 1);
  assert.equal(words.textReadDone, true);
  assert.equal(words.contentRead, undefined);
});

test('consent withdrawn or paused: nothing is read, nothing consumed, and reading resumes later', async () => {
  const sigs = [mk('a'), mk('b')];
  const off = harness(sigs, { allowed: () => false });
  assert.equal(await processPendingPhotoText(off.deps), 0);
  assert.ok(sigs.every((s) => !s.textReadDone && !s.textReadTries));
  const on = harness(sigs);
  assert.equal(await processPendingPhotoText(on.deps), 2);
  assert.ok(on.list.every((s) => s.textReadDone));
});

test('consent withdrawn mid-run: the in-flight read is discarded and the rest stay pending', async () => {
  const sigs = [mk('a'), mk('b'), mk('c')];
  let reads = 0;
  const { list, deps } = harness(sigs, { text: () => { reads++; return 'Rs 5'; }, allowed: () => reads < 1 });
  await processPendingPhotoText(deps);
  assert.equal(list.filter((s) => s.textReadDone).length, 0);
  assert.equal(reads, 1);
});

test('no recogniser: nothing consumed; records stay pending', async () => {
  const { list, deps } = harness([mk('a')], { recognize: false });
  assert.equal(await processPendingPhotoText(deps), 0);
  assert.equal(list[0].textReadDone, undefined);
});

test('only picture records from the photo source, captured after the text source was turned on', async () => {
  const ok = mk('a');
  assert.equal(isPendingTextRead(ok, 0), true);
  assert.equal(isPendingTextRead(ok, 9999), false); // older than the switch-on time
  assert.equal(isPendingTextRead(mk('b', { type: 'location' } as Partial<Signal>), 0), false);
  assert.equal(isPendingTextRead(mk('c', { source: 'manual' } as Partial<Signal>), 0), false);
  assert.equal(isPendingTextRead(mk('d', { externalId: 'cal:1' }), 0), false);
});

import { isGivenUpTextRead, retryPatch } from '../../capture/photoText';
test('give-up is visible as failed/retryable, and an explicit retry makes it pending again', async () => {
  const { list, deps } = harness([mk('a')], { text: () => { throw new Error('boom'); } });
  for (let i = 0; i < MAX_TRIES; i++) await processPendingPhotoText(deps);
  assert.equal(isGivenUpTextRead(list[0]), true);
  assert.equal(list[0].contentRead?.status, 'failed');
  assert.match(list[0].contentRead?.reason ?? '', /NOT be read.*retry|could NOT be read/i);
  assert.equal(isPendingTextRead(list[0], 0), false);
  list[0] = { ...list[0], ...retryPatch() };
  assert.equal(isPendingTextRead(list[0], 0), true);
  assert.equal(isGivenUpTextRead(list[0]), false);
});
