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
