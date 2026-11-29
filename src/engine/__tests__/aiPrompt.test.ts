import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksForAggregate, buildAskPrompt, buildRecapPrompt, formatRecordLine, MAX_CONTEXT_RECORDS, validateAnswer } from '../aiPrompt';
import { Signal } from '../../types';

const NOW = Date.parse('2026-11-27T10:00:00+05:30');

const mk = (id: string, ts: number, title: string, extra: Partial<Signal> = {}): Signal => ({
  id,
  type: 'location',
  title,
  timestamp: ts,
  source: 'manual',
  confidence: 0.95,
  createdAt: ts,
  updatedAt: ts,
  tz: 'Asia/Kolkata',
  ...extra,
});

test('ask prompt embeds every supplied record verbatim facts', () => {
  const recs = [
    mk('a', NOW - 3600e3, 'Garage stop', { place: 'Rajpur Road', detail: 'Fuel refill' }),
    mk('b', NOW - 1800e3, 'Cafe photo', { type: 'photo', people: ['Aditi'] }),
  ];
  const p = buildAskPrompt('What happened at the garage?', recs, NOW);
  assert.equal(p.recordCount, 2);
  assert.match(p.user, /Garage stop/);
  assert.match(p.user, /Rajpur Road/);
  assert.match(p.user, /Fuel refill/);
  assert.match(p.user, /Aditi/);
  assert.match(p.user, /Question: What happened at the garage\?/);
  assert.equal(p.truncated, false);
});

test('system prompt enforces records-only grounding', () => {
  const p = buildAskPrompt('anything', [mk('a', NOW, 'X')], NOW);
  assert.match(p.system, /ONLY from the records/i);
  assert.match(p.system, /Never invent/);
  assert.match(p.system, /No stored records answer that/);
  assert.match(p.system, /only the times actually available/i);
  assert.doesNotMatch(p.system, /at least four different record times/i);
  assert.match(p.system, /calendar entry is a scheduled plan/i);
});

test('aggregate questions do not request a generated total from overlapping records', () => {
  for (const q of ['How much did I spend?', 'What was the total?', 'How far did I travel?']) assert.equal(asksForAggregate(q), true);
  assert.equal(asksForAggregate('What happened at the garage?'), false);
  assert.equal(validateAnswer('At 9:00 AM the total was 100.', [mk('a', NOW, 'Total 100')], { capped: false, mode: 'sentences' }).ok, false);
});

test('prompt caps records at MAX_CONTEXT_RECORDS and flags truncation', () => {
  const recs = Array.from({ length: MAX_CONTEXT_RECORDS + 10 }, (_, i) =>
    mk(`r${i}`, NOW - i * 60000, `Event ${i}`),
  );
  const p = buildRecapPrompt('Today', recs, NOW);
  assert.equal(p.recordCount, MAX_CONTEXT_RECORDS);
  assert.equal(p.truncated, true);
  // oldest-first kept for recaps
  assert.ok(p.user.indexOf(`Event ${recs.length - MAX_CONTEXT_RECORDS}`) >= 0);
});

test('record line labels source so sensor vs manual stays visible to the model', () => {
  const line = formatRecordLine(mk('s', NOW, 'Ping', { source: 'sensor' }), NOW);
  assert.match(line, /\(source: sensor\)/);
  assert.match(line, /Ping/);
});

test('long details are truncated so context stays bounded', () => {
  const long = 'x'.repeat(500);
  const line = formatRecordLine(mk('d', NOW, 'Note', { detail: long }), NOW);
  assert.ok(line.length < 400);
  assert.match(line, /…/);
});


const G1 = mk('g1', Date.parse('2026-11-20T12:30:00+05:30'), 'Sharma Motors garage visit', {
  type: 'calendar', place: 'Muzaffarnagar', detail: 'Added to calendar while waiting. Radiator hose replaced.',
});
const G2 = mk('g2', Date.parse('2026-11-20T15:05:00+05:30'), 'Garage invoice PDF saved', {
  type: 'document', place: 'Muzaffarnagar', detail: 'Rs 2,850. Paid UPI.',
});
const gv = (t: string) => validateAnswer(t, [G1, G2], { capped: false, mode: 'sentences', coverage: false });

test('rt67 style: record-bound continuation sentences pass', () => {
  assert.equal(gv('At 12:30 PM you had a garage visit at Muzaffarnagar — Added to calendar while waiting. Radiator hose replaced. At 3:05 PM you saved a garage invoice PDF at Muzaffarnagar — Rs 2,850. Paid UPI.').ok, true);
});
test('spelled/ordinal date equal to the stored date passes (rt70/rt65 style)', () => {
  assert.equal(gv('At 12:30 PM on Friday, November 20th, a visit to Sharma Motors garage in Muzaffarnagar was made. The radiator hose was replaced during this visit.').ok, true);
  assert.equal(gv('At 12:30 PM on Friday, November 20, you visited Sharma Motors garage in Muzaffarnagar.').ok, true);
  assert.equal(gv('On 20th November at 12:30 PM you had a garage visit.').ok, true);
});
test('wrong date, wrong weekday and wrong year are rejected', () => {
  assert.equal(gv('At 12:30 PM on November 21st you had a garage visit.').ok, false);
  assert.equal(gv('At 12:30 PM on Thursday, November 20 you had a garage visit.').ok, false);
  assert.equal(gv('At 12:30 PM on November 20, 2025 you had a garage visit.').ok, false);
});
test('continuation must come from the record it follows, not another record or invention', () => {
  const r1 = gv('At 12:30 PM you had a garage visit at Muzaffarnagar. Paid UPI.');
  assert.equal(r1.ok, false);
  assert.equal(gv('At 3:05 PM you saved a garage invoice PDF. Radiator hose replaced.').ok, false);
  assert.equal(gv('At 12:30 PM you had a garage visit. Rs 3,500.').ok, false);
  assert.equal(gv('At 12:30 PM you had a garage visit. The mechanic was friendly.').ok, false);
  assert.equal(gv('Radiator hose replaced.').ok, false);
});

test('ordinary framing words ("day", "morning", "around") no longer reject a grounded answer', () => {
  assert.equal(gv('During the day, at 12:30 PM you had a garage visit at Muzaffarnagar. Later in the day, at 3:05 PM you saved a garage invoice PDF at Muzaffarnagar.').ok, true);
});
test('framing words do not let invented events through', () => {
  assert.equal(gv('During the day, at 12:30 PM you had lunch at Muzaffarnagar.').ok, false);
  assert.equal(gv('At 12:30 PM you had a garage visit at Muzaffarnagar and then caught a flight.').ok, false);
});
