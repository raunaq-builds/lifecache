import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSelectPrompt, composeAnswer, parseSelection, verifySelection } from '../aiSelect';
import { Signal } from '../../types';

const NOW = Date.parse('2026-11-27T10:00:00+05:30');
const mk = (id: string, iso: string, title: string, extra: Partial<Signal> = {}): Signal => {
  const ts = Date.parse(iso);
  return { id, type: 'calendar', title, timestamp: ts, source: 'manual', confidence: 0.9, createdAt: ts, updatedAt: ts, tz: 'Asia/Kolkata', ...extra };
};
const recs = [
  mk('a', '2026-11-20T12:30:00+05:30', 'Sharma Motors garage visit', { place: 'Muzaffarnagar', detail: 'Radiator hose replaced.' }),
  mk('b', '2026-11-20T15:05:00+05:30', 'Garage invoice PDF saved', { type: 'document', detail: 'Rs 2,850. Paid UPI.' }),
  mk('c', '2026-11-20T07:48:00+05:30', 'Left home', { type: 'location' }),
];

test('parseSelection accepts only numbers in range, NONE, else null', () => {
  assert.deepEqual(parseSelection('1, 2', 3), [1, 2]);
  assert.equal(parseSelection('NONE', 3), 'NONE');
  assert.equal(parseSelection('4', 3), null);
  assert.equal(parseSelection('0', 3), null);
  assert.equal(parseSelection('The garage visit in 2022', 3), null);
});

test('prompt numbers the records in time order', () => {
  const p = buildSelectPrompt('What was at the garage', recs, NOW);
  assert.match(p.user, /\[1\] .*Left home/);
  assert.match(p.user, /\[2\] .*Sharma Motors/);
});

test('verify accepts a selection that matches the question and rejects one that does not', () => {
  const p = buildSelectPrompt('What was at the garage', recs, NOW);
  const idx = (t: string) => p.used.findIndex((s) => s.title === t) + 1;
  const good = verifySelection('What was at the garage', p.used, [idx('Sharma Motors garage visit')], NOW);
  assert.equal(good.ok, true);
  const bad = verifySelection('What was at the garage', p.used, [idx('Left home')], NOW);
  assert.equal(bad.ok, false);
  assert.match(bad.reason ?? '', /does not match/);
});

test('verify requires every question word to be covered by the chosen set', () => {
  const p = buildSelectPrompt('garage invoice', recs, NOW);
  const idx = (t: string) => p.used.findIndex((s) => s.title === t) + 1;
  const partial = verifySelection('garage invoice', p.used, [idx('Sharma Motors garage visit')], NOW);
  assert.equal(partial.ok, false);
  assert.match(partial.reason ?? '', /invoice/);
});

test('composed answer only contains record facts (year and subject come from records)', () => {
  const p = buildSelectPrompt('garage', recs, NOW);
  const v = verifySelection('garage', p.used, [p.used.findIndex((s) => s.id === 'b') + 1], NOW);
  const text = composeAnswer(v.selected, NOW);
  assert.match(text, /Garage invoice PDF saved/);
  assert.doesNotMatch(text, /2022/);
});
