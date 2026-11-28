import test from 'node:test';
import assert from 'node:assert/strict';
import { attachPhotoText, MAX_TEXT_READS_PER_SCAN } from '../../capture/photoText';
import type { NewSignal } from '../../store';

const sig = (id: string, type = 'screenshot'): NewSignal =>
  ({ type, timestamp: 1, title: `${id}.png`, detail: 'Screenshot file', source: 'sensor', confidence: 0.9, externalId: `photo:${id}` } as NewSignal);

test('reads text only for inputs with a uri, keeps literal quotes with a misread caution', async () => {
  const a = sig('a');
  const b = sig('b');
  const n = await attachPhotoText([a, b], { 'photo:a': 'file:///a' }, async () => 'SAMPLE INVOICE | Total due: Rs 4,250.00 | 12 Mar 2026 6:30 PM');
  assert.equal(n, 1);
  assert.equal(a.contentRead?.method, 'ocr');
  assert.deepEqual(a.contentRead?.items.map((i) => i.quote), ['Rs 4,250.00', '12 Mar 2026', '6:30 PM']);
  assert.ok(a.contentRead?.items.every((i) => /misread/.test(i.caution ?? '')));
  assert.match(a.detail ?? '', /can be misread/);
  assert.equal(b.contentRead, undefined);
});

test('no recogniser or no recognised items leaves the record name and time only', async () => {
  const a = sig('a');
  await attachPhotoText([a], { 'photo:a': 'file:///a' }, null);
  assert.equal(a.contentRead, undefined);
  const b = sig('b');
  await attachPhotoText([b], { 'photo:b': 'file:///b' }, async () => 'just words, no figures');
  assert.equal(b.contentRead, undefined);
});

test('a throwing recogniser is recorded as failed, not as read', async () => {
  const a = sig('a');
  await attachPhotoText([a], { 'photo:a': 'file:///a' }, async () => { throw new Error('x'); });
  assert.equal(a.contentRead?.status, 'failed');
});

test('bounded per scan and stops when consent is withdrawn', async () => {
  const many = Array.from({ length: 40 }, (_, i) => sig(String(i)));
  const uris = Object.fromEntries(many.map((m) => [m.externalId as string, 'file:///x']));
  assert.equal(await attachPhotoText(many, uris, async () => 'Rs 5'), MAX_TEXT_READS_PER_SCAN);
  let calls = 0;
  const more = Array.from({ length: 5 }, (_, i) => sig('m' + i));
  const u2 = Object.fromEntries(more.map((m) => [m.externalId as string, 'file:///x']));
  const n = await attachPhotoText(more, u2, async () => 'Rs 5', () => ++calls <= 2);
  assert.equal(n, 2);
});

test('non-picture inputs are never read', async () => {
  const loc = sig('l', 'location');
  assert.equal(await attachPhotoText([loc], { 'photo:l': 'file:///l' }, async () => 'Rs 9'), 0);
});
