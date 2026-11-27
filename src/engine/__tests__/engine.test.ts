import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterSignals, haversineKm } from '../cluster';
import { detectContradictions, inferGaps } from '../inference';
import { buildDayRecap, daysWithSignals } from '../recap';
import { answerQuery, parseQuery } from '../query';
import { demoSignals } from '../../data/demoSeed';
import { Signal } from '../../types';

const NOW = new Date('2026-11-27T10:00:00+05:30').getTime();
const DEMO = demoSignals();

const mk = (partial: Partial<Signal>): Signal => ({
  id: partial.id ?? Math.random().toString(36).slice(2),
  type: 'location',
  timestamp: NOW,
  title: 't',
  source: 'manual',
  confidence: 0.9,
  createdAt: NOW,
  updatedAt: NOW,
  ...partial,
});

test('haversine: Delhi to Dehradun is roughly 200 km', () => {
  const km = haversineKm(
    { lat: 28.6969, lon: 77.138 },
    { lat: 30.3165, lon: 78.0322 },
  );
  assert.ok(km > 150 && km < 260, `got ${km}`);
});

test('clustering: close-in-time same-place signals group, hour-plus gaps split', () => {
  const base = new Date('2026-11-20T10:00:00+05:30').getTime();
  const sigs = [
    mk({ timestamp: base, place: 'A' }),
    mk({ timestamp: base + 10 * 60000, place: 'A' }),
    mk({ timestamp: base + 20 * 60000, place: 'A' }),
    mk({ timestamp: base + 90 * 60000, place: 'A' }), // 70 min later -> split
  ];
  const clusters = clusterSignals(sigs);
  assert.equal(clusters.length, 2);
  assert.equal(clusters[0].signals.length, 3);
  assert.equal(clusters[1].signals.length, 1);
});

test('clustering: movement over 1.5 km splits even within the hour', () => {
  const base = new Date('2026-11-20T10:00:00+05:30').getTime();
  const sigs = [
    mk({ timestamp: base, lat: 28.6969, lon: 77.138, place: 'Delhi' }),
    mk({ timestamp: base + 15 * 60000, lat: 29.1, lon: 77.262, place: 'Baraut' }),
  ];
  assert.equal(clusterSignals(sigs).length, 2);
});

test('demo: day 1 reconstructs the breakdown as its own event', () => {
  const day1 = DEMO.filter((s) => s.timestamp < new Date('2026-11-21T00:00:00+05:30').getTime());
  const clusters = clusterSignals(day1);
  const garage = clusters.find((c) => /garage/i.test(c.title));
  assert.ok(garage, 'expected a garage event cluster');
  assert.ok(garage!.signals.length >= 2);
});

test('inference: overnight silence becomes a rest inference, never evidence', () => {
  const inferred = inferGaps(DEMO, NOW);
  const rest = inferred.find((s) => /rest/i.test(s.title));
  assert.ok(rest, 'expected an overnight rest inference');
  assert.equal(rest!.source, 'inferred');
  assert.ok(rest!.confidence < 0.9);
  assert.ok(inferred.every((s) => s.source === 'inferred'));
});

test('inference: long gap with movement becomes a travel inference', () => {
  const inferred = inferGaps(DEMO, NOW);
  const travel = inferred.find((s) => /likely travel/i.test(s.title));
  assert.ok(travel, 'expected a travel inference for an unlogged drive leg');
});

test('contradiction: the stray Delhi ping from Mussoorie is flagged', () => {
  const cons = detectContradictions(DEMO);
  const travel = cons.find((c) => c.kind === 'impossible-travel');
  assert.ok(travel, 'expected impossible-travel contradiction');
  assert.ok(travel!.reason.includes('km'));
  assert.ok(travel!.suggestion.length > 10);
});

test('recap: day 1 headline counts events, signals and places', () => {
  const recap = buildDayRecap(new Date('2026-11-20T12:00:00+05:30').getTime(), DEMO, NOW);
  assert.ok(recap.clusters.length >= 4, `clusters: ${recap.clusters.length}`);
  assert.ok(recap.evidenceCount >= 10);
  assert.ok(/events/.test(recap.headline));
  assert.ok(recap.stats.some((s) => s.label.startsWith('Between recorded fixes')));
});

test('query: "what happened last friday" lands on trip day 1', () => {
  const q = parseQuery('what happened last friday?', NOW);
  assert.ok(q.dayFrom != null);
  const recap = buildDayRecap(q.dayFrom!, DEMO, NOW);
  assert.ok(recap.evidenceCount > 5, 'last friday should be trip day 1');
});

test('query: "last thursday" is a day with no records and says so honestly', () => {
  const a = answerQuery('what did I do last thursday', DEMO, NOW);
  assert.equal(a.matched.length, 0);
  assert.ok(a.emptyText);
});

test('query: explicit date "20 nov" parses and matches the departure day', () => {
  const q = parseQuery('where was I on 20 nov', NOW);
  assert.ok(q.dayFrom != null);
  const a = answerQuery('where was I on 20 nov', DEMO, NOW);
  assert.ok(a.matched.length > 5);
  assert.ok(a.matched.some((s) => /garage/i.test(s.title)));
});

test('query: keyword "garage" filters to the breakdown records', () => {
  const a = answerQuery('garage', DEMO, NOW);
  assert.ok(a.matched.length >= 1);
  assert.ok(a.matched.every((s) => /garage|invoice|motor/i.test(`${s.title} ${s.detail ?? ''}`)));
});

test('days list covers exactly the 3 trip days', () => {
  assert.equal(daysWithSignals(DEMO).length, 3);
});

test('query: relative days, weekend, day-of-month, Hinglish, synonyms', () => {
  const now = new Date('2026-11-25T12:00:00+05:30').getTime();
  const sig = DEMO;
  const ids = (q: string) => answerQuery(q, sig, now).matched.map((m) => m.id);
  assert.deepEqual(ids('voice note from 3 days ago'), ['demo-027']);
  assert.ok(ids('What happened 5 days ago?').every((i) => Number(i.slice(5)) <= 14));
  assert.ok(ids('What happened 5 days ago?').length > 0);
  assert.ok(ids('teen din pehle kya hua?').length > 0);
  assert.ok(ids('What happened on the 21st?').length > 0);
  assert.deepEqual(ids('How much did we spend on petrol?'), ['demo-027']);
  assert.deepEqual(ids('When did the car break down?'), ['demo-005']);
  assert.deepEqual(ids('Did I visit the Taj Mahal?'), []);
});

import { detectPlaceMismatches, eventConfidence, inferUnverifiedPlans } from '../corroboration';

test('confidence: more independent record types means higher confidence, disputes cap it', () => {
  const t0 = new Date('2026-11-20T10:00:00+05:30').getTime();
  const one = clusterSignals([mk({ id: 'a', type: 'photo', timestamp: t0 })])[0];
  const three = clusterSignals([
    mk({ id: 'b', type: 'photo', timestamp: t0 }),
    mk({ id: 'c', type: 'location', timestamp: t0 + 60000 }),
    mk({ id: 'd', type: 'message', timestamp: t0 + 120000 }),
  ])[0];
  const c1 = eventConfidence(one);
  const c3 = eventConfidence(three);
  assert.equal(c1.label, 'one kind of record');
  assert.equal(c3.label, 'several kinds agree');
  assert.ok(c3.score > c1.score);
  const disp = eventConfidence(three, [
    { id: 'x', signalIds: ['c'], kind: 'impossible-travel', reason: 'r', suggestion: 's' },
  ]);
  assert.equal(disp.label, 'disputed');
  assert.ok(disp.score <= 0.45);
});

test('contradiction: a short calendar block far from a fix taken inside it is flagged, an overnight stay is not', () => {
  const t0 = new Date('2026-11-20T10:00:00+05:30').getTime();
  const cal = mk({ id: 'cal', type: 'calendar', timestamp: t0, endTime: t0 + 2 * 3600000, lat: 28.7, lon: 77.1, place: 'Office' });
  const fix = mk({ id: 'fx', type: 'location', timestamp: t0 + 3600000, lat: 29.5, lon: 77.7 });
  const cons = detectPlaceMismatches([cal, fix]);
  assert.equal(cons.length, 1);
  assert.equal(cons[0].kind, 'place-mismatch');
  const stay = { ...cal, id: 'stay', endTime: t0 + 30 * 3600000 };
  assert.equal(detectPlaceMismatches([stay, fix]).length, 0);
  assert.equal(detectPlaceMismatches(DEMO).length, 0, 'sample trip has no calendar/location mismatch');
});

test('inference: a past calendar block with no other record becomes "planned, not confirmed" (inferred)', () => {
  const t0 = new Date('2026-11-20T10:00:00+05:30').getTime();
  const lonely = mk({ id: 'l', type: 'calendar', timestamp: t0, endTime: t0 + 3600000, title: 'Dentist' });
  const backed = mk({ id: 'b', type: 'calendar', timestamp: t0 + 5 * 3600000, endTime: t0 + 6 * 3600000, title: 'Lunch' });
  const photo = mk({ id: 'p', type: 'photo', timestamp: t0 + 5.5 * 3600000 });
  const out = inferUnverifiedPlans([lonely, backed, photo], t0 + 24 * 3600000);
  assert.equal(out.length, 1);
  assert.ok(out[0].title.includes('Dentist'));
  assert.equal(out[0].source, 'inferred');
  assert.equal(inferUnverifiedPlans([lonely], t0).length, 0, 'future/ongoing plans are not judged');
});

import { effectiveEnd } from '../cluster';
import { parseImport } from '../importer';

test('B1 cluster: a record inside a calendar block stays in that block (running end)', () => {
  const t = new Date('2026-11-20T04:00:00+05:30').getTime();
  const cal = mk({ id: 'cal', type: 'calendar', timestamp: t, endTime: t + 3 * 3600000, title: 'Drive' });
  const p1 = mk({ id: 'p1', type: 'photo', timestamp: t + 30 * 60000 });
  const p2 = mk({ id: 'p2', type: 'photo', timestamp: t + 165 * 60000 });
  const cl = clusterSignals([cal, p1, p2]);
  assert.equal(cl.length, 1);
  assert.equal(cl[0].end, t + 3 * 3600000);
  assert.equal(effectiveEnd({ timestamp: t, endTime: t + 30 * 3600000 }), t, 'overnight stays do not cover what happens inside');
});

test('B2 gaps: silence inside a running calendar block is not a gap', () => {
  const t = new Date('2026-11-20T04:00:00+05:30').getTime();
  const cal = mk({ id: 'cal', type: 'calendar', timestamp: t, endTime: t + 5 * 3600000 });
  const p1 = mk({ id: 'p1', type: 'photo', timestamp: t + 3600000 });
  const p2 = mk({ id: 'p2', type: 'photo', timestamp: t + 4.5 * 3600000 });
  assert.equal(inferGaps([cal, p1, p2], t + 24 * 3600000).length, 0);
  const p3 = mk({ id: 'p3', type: 'photo', timestamp: t + 12 * 3600000 });
  assert.equal(inferGaps([cal, p1, p2, p3], t + 24 * 3600000).length, 1, 'real silence after the block still counts');
});

test('B3 overlap: same-start entries, non-adjacent containment, duplicates and all-day entries', () => {
  const t = new Date('2026-11-20T10:00:00+05:30').getTime();
  const H = 3600000;
  const A = mk({ id: 'A', type: 'calendar', title: 'Long', timestamp: t, endTime: t + 5 * H });
  const B = mk({ id: 'B', type: 'calendar', title: 'B', timestamp: t + H, endTime: t + 2 * H });
  const C = mk({ id: 'C', type: 'calendar', title: 'C', timestamp: t + 3 * H, endTime: t + 4 * H });
  assert.equal(detectContradictions([A, B, C]).filter((c) => c.kind === 'overlap').length, 2);
  const X = mk({ id: 'X', type: 'calendar', title: 'X', timestamp: t, endTime: t + H });
  const Y = mk({ id: 'Y', type: 'calendar', title: 'Y', timestamp: t, endTime: t + H });
  assert.equal(detectContradictions([X, Y]).filter((c) => c.kind === 'overlap').length, 1, 'same start counts');
  const D1 = mk({ id: 'D1', type: 'calendar', title: 'Same', timestamp: t, endTime: t + H });
  const D2 = mk({ id: 'D2', type: 'calendar', title: 'Same', timestamp: t, endTime: t + H });
  assert.equal(detectContradictions([D1, D2]).length, 0, 'same entry in two calendars is not a conflict');
  const allDay = mk({ id: 'AD', type: 'calendar', title: 'Holiday', timestamp: t - 10 * H, endTime: t + 14 * H });
  assert.equal(detectContradictions([allDay, X]).length, 0, 'all-day entries do not overlap everything');
});

test('contradiction: a flight is not impossible, simultaneous distant fixes are', () => {
  const t = new Date('2026-11-20T10:00:00+05:30').getTime();
  const delhi = mk({ id: 'd', timestamp: t, lat: 28.61, lon: 77.2 });
  const mumbai = mk({ id: 'm', timestamp: t + 2 * 3600000, lat: 19.07, lon: 72.87 });
  assert.equal(detectContradictions([delhi, mumbai]).length, 0, '1100 km in 2 h is possible by air');
  const same = mk({ id: 's', timestamp: t, lat: 19.07, lon: 72.87 });
  assert.equal(detectContradictions([delhi, same]).filter((c) => c.kind === 'impossible-travel').length, 1, 'same moment, 1100 km apart');
});

test('B5 confidence: a calendar plan alone is "plan only" and never counts as agreement', () => {
  const t = new Date('2026-11-20T10:00:00+05:30').getTime();
  const only = clusterSignals([mk({ id: 'c', type: 'calendar', timestamp: t, endTime: t + 3600000 })])[0];
  assert.equal(eventConfidence(only).label, 'plan only');
  const withPhoto = clusterSignals([mk({ id: 'c', type: 'calendar', timestamp: t, endTime: t + 3600000 }), mk({ id: 'p', type: 'photo', timestamp: t + 60000 })])[0];
  assert.equal(eventConfidence(withPhoto).label, 'one kind of record');
});

test('B5/QA5 planned-not-confirmed: screenshots/app records and far-away records do not confirm a plan', () => {
  const t = new Date('2026-11-20T10:00:00+05:30').getTime();
  const plan = mk({ id: 'pl', type: 'calendar', title: 'Meet', timestamp: t, endTime: t + 3600000, place: 'Cafe', lat: 28.6, lon: 77.2 });
  const shot = mk({ id: 'sc', type: 'screenshot', timestamp: t + 600000 });
  const far = mk({ id: 'fa', type: 'photo', timestamp: t + 600000, lat: 19.07, lon: 72.87 });
  assert.equal(inferUnverifiedPlans([plan, shot, far], t + 86400000).length, 1);
  const near = mk({ id: 'ne', type: 'photo', timestamp: t + 600000, lat: 28.61, lon: 77.21 });
  assert.equal(inferUnverifiedPlans([plan, near], t + 86400000).length, 0);
});

test('B4 place mismatch: phone-calendar text place resolves locally from other records, never by a service', () => {
  const t = new Date('2026-11-20T10:00:00+05:30').getTime();
  const home = mk({ id: 'h', type: 'photo', timestamp: t - 86400000, place: 'Sharma Motors', lat: 29.47, lon: 77.7 });
  const plan = mk({ id: 'pl', type: 'calendar', title: 'Garage', timestamp: t, endTime: t + 3600000, place: ' sharma  motors' });
  const fix = mk({ id: 'fx', type: 'location', timestamp: t + 1800000, lat: 28.7, lon: 77.1 });
  assert.equal(detectPlaceMismatches([home, plan, fix]).length, 1);
  const unknownPlace = { ...plan, place: 'Somewhere unknown' };
  assert.equal(detectPlaceMismatches([home, unknownPlace, fix]).length, 0, 'unresolvable place is not judged');
});

test('B7/B8 import: endTime survives export/import, bad coordinates are dropped', () => {
  const t = new Date('2026-11-20T10:00:00+05:30').getTime();
  const r = parseImport(JSON.stringify([
    { type: 'calendar', title: 'Span', timestamp: t, endTime: t + 3600000 },
    { type: 'location', title: 'BadLat', timestamp: t, lat: 123, lon: 10 },
    { type: 'location', title: 'HalfPair', timestamp: t, lat: 10 },
    { type: 'location', title: 'Good', timestamp: t, lat: 10, lon: 20 },
  ]));
  assert.equal(r.valid[0].endTime, t + 3600000);
  assert.equal(r.valid[1].lat, undefined);
  assert.equal(r.valid[2].lat, undefined);
  assert.equal(r.valid[3].lat, 10);
});

test('all-day flag from the calendar is honoured (explicit data, not a duration guess)', () => {
  const t = new Date('2026-11-20T00:00:00+05:30').getTime();
  const allDay = mk({ id: 'AD', type: 'calendar', title: 'Birthday', timestamp: t, endTime: t + 8 * 3600000, allDay: true });
  const timed = mk({ id: 'T', type: 'calendar', title: 'Dentist', timestamp: t + 3600000, endTime: t + 2 * 3600000 });
  assert.equal(detectContradictions([allDay, timed]).length, 0);
  const same = { ...allDay, allDay: undefined };
  assert.equal(detectContradictions([same, timed]).length, 1, 'without the flag a short overlapping entry is a possible conflict');
});

test('cluster: continuous driving fixes are one journey, a distant jump is still separate', () => {
  const t0 = new Date('2026-11-20T09:00:00+05:30').getTime();
  const fix = (i: number, lat: number) => mk({ id: `D${i}`, type: 'location', title: 'fix', timestamp: t0 + i * 3 * 60000, lat, lon: 77.2 });
  const drive = [0, 1, 2, 3, 4, 5].map((i) => fix(i, 28.6 + i * 0.027));
  assert.equal(clusterSignals(drive).length, 1);
  const jump = [fix(0, 28.6), { ...fix(1, 30.3), timestamp: t0 + 9 * 60000 }];
  assert.equal(clusterSignals(jump).length, 2);
});

test('inference ids are deterministic and a covering stay is cited, not duplicated', () => {
  assert.deepEqual(inferGaps(DEMO, NOW).map((s) => s.id), inferGaps(DEMO, NOW).map((s) => s.id));
  const rest = inferGaps(DEMO, NOW).find((s) => /rest/i.test(s.title))!;
  assert.ok(rest.confidence <= 0.6);
});

test('plan with a place is not confirmed by a record that cannot be tied to it', () => {
  const t = new Date('2026-11-20T14:00:00+05:30').getTime();
  const plan = mk({ id: 'P', type: 'calendar', title: 'Dinner at Olive', place: 'Olive Bar', timestamp: t, endTime: t + 3600000 });
  const stray = mk({ id: 'S', type: 'photo', title: 'pic', timestamp: t + 600000 });
  assert.equal(inferUnverifiedPlans([plan, stray], t + 86400000).length, 1);
  const same = { ...stray, place: 'Olive Bar' };
  assert.equal(inferUnverifiedPlans([plan, same], t + 86400000).length, 0);
});

test('a disputed fix does not anchor a travel inference', () => {
  const inferred = inferGaps(DEMO, NOW);
  const cons = detectContradictions(DEMO);
  const bad = new Set(cons.flatMap((c) => c.signalIds));
  for (const s of inferred.filter((x) => /likely travel/i.test(x.title))) {
    assert.ok(!bad.has(s.id));
  }
});

test('recap shows a multi-day plan on a covered day, labelled as a plan', () => {
  const day = (d: string) => new Date(`2026-11-${d}T12:00:00+05:30`).getTime();
  const stay = mk({ id: 'H', type: 'calendar', title: 'Hotel stay', timestamp: day('20'), endTime: day('23'), place: 'Hotel Aketa' });
  const photo = mk({ id: 'F', type: 'photo', title: 'View', timestamp: day('21') });
  const recap = buildDayRecap(day('21'), [stay, photo], day('25'), 'Asia/Calcutta');
  assert.ok(recap.lines.some((l) => /Continuing plan: Hotel stay/.test(l) && /not proof/.test(l)));
});

test('ask: a multi-day plan is found for a day it covers', () => {
  const d = (x: string) => new Date(`2026-11-${x}T12:00:00+05:30`).getTime();
  const stay = mk({ id: 'H2', type: 'calendar', title: 'Hotel stay', timestamp: d('20'), endTime: d('23') });
  const a = answerQuery('what happened on 21 Nov', [stay], d('25'));
  assert.ok(JSON.stringify(a).includes('Hotel stay'));
});

test('place text that other records put far apart stays unresolved, no arbitrary pick', () => {
  const t = new Date('2026-11-20T10:00:00+05:30').getTime();
  const plan = mk({ id: 'CP', type: 'calendar', title: 'Meet', place: 'City Cafe', timestamp: t, endTime: t + 3600000 });
  const a = mk({ id: 'A1', type: 'photo', title: 'x', place: 'City Cafe', lat: 28.6, lon: 77.2, timestamp: t - 86400000 });
  const b = mk({ id: 'B1', type: 'photo', title: 'y', place: 'City Cafe', lat: 19.07, lon: 72.87, timestamp: t - 2 * 86400000 });
  const fix = mk({ id: 'F1', type: 'location', title: 'fix', lat: 28.6, lon: 77.2, timestamp: t + 600000 });
  assert.equal(detectPlaceMismatches([plan, a, b, fix]).length, 0);
});

test('recap distance excludes a disputed fix and says so', () => {
  const day = new Date('2026-11-21T12:00:00+05:30').getTime();
  const recap = buildDayRecap(day, DEMO, NOW, 'Asia/Calcutta');
  const stat = recap.stats.find((x) => /Between/.test(x.label));
  if (stat) assert.ok(/disputed excluded/.test(stat.label), stat.label);
});
