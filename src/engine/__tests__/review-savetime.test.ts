/**
 * Review regressions for the save-time fallback (candidate c5b043b).
 * Semantics under test: a record whose time is the file-SAVE time (MediaStore
 * DATE_TAKEN null, fallback in photoScanCore) is arrival-truth in time and
 * capture-truth in place. No rule may combine its time and coordinates, and
 * coincident save times must never manufacture corroboration.
 *
 * Field name `timeBasis: 'saved'` matches owner's patch 0b58157;
 * 
 * All tests FAIL on e26d672 + c5b043b as reported by QA (run 46085855331).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectContradictions, inferGaps } from '../inference';
import { eventConfidence, inferUnverifiedPlans } from '../corroboration';
import { buildDayRecap } from '../recap';
import { Signal } from '../../types';

const IST = 'Asia/Calcutta';
const at = (s: string) => new Date(s + '+05:30').getTime();
const NOW = at('2026-11-28T12:00:00');

let seq = 0;
const mk = (partial: Partial<Signal> & { timeBasis?: 'saved' }): Signal => ({
  id: `st-${(seq++).toString(36)}`,
  type: 'location',
  timestamp: NOW,
  title: 't',
  source: 'sensor',
  confidence: 0.9,
  tz: IST,
  createdAt: NOW,
  updatedAt: NOW,
  ...partial,
});

// QA run 46085855331: an undated photo and an undated screenshot pushed in the
// same minute produced "Event confidence 67% - two kinds agree". They agree
// only because both files were saved in that minute.
test('R1: coincident save times do not manufacture cross-kind agreement', () => {
  const photo = mk({
    type: 'photo', timestamp: at('2026-11-28T00:08:00'), title: 'a.jpg',
    timeBasis: 'saved', detail: 'Time shown is when the file was saved to the phone',
  } as Partial<Signal>);
  const shot = mk({
    type: 'screenshot', timestamp: at('2026-11-28T00:08:30'), title: 'Screenshot_b.png',
    timeBasis: 'saved',
  } as Partial<Signal>);
  const cluster = {
    id: 'c1', title: 't', start: photo.timestamp, end: shot.timestamp,
    signals: [photo, shot], typeCounts: { photo: 1, screenshot: 1 },
    evidenceCount: 2, inferredCount: 0,
  };
  const ec = eventConfidence(cluster, []);
  assert.notEqual(ec.label, 'two kinds agree', 'save-time coincidence is not corroboration');
  assert.notEqual(ec.label, 'several kinds agree');
  assert.ok(
    ec.reasons.join(' ').toLowerCase().includes('save') || ec.score <= 0.5,
    'confidence must say why, or stay at the floor',
  );
});

// A restored/synced photo carries capture-time GPS with a save-time
// timestamp: a photo taken in Delhi last year, landing on the phone while the
// user is in Mumbai, must not flag impossible travel.
test('R2: save-time records never enter the impossible-travel chain', () => {
  const restored = mk({
    type: 'photo', timestamp: at('2026-11-27T10:00:00'), title: 'old-goa-trip.jpg',
    lat: 28.6969, lon: 77.138, timeBasis: 'saved',
  } as Partial<Signal>);
  const realFix = mk({
    timestamp: at('2026-11-27T10:10:00'), title: 'fix', place: 'Mumbai',
    lat: 19.076, lon: 72.8777,
  });
  const cons = detectContradictions([restored, realFix]);
  const involvingRestored = cons.filter((c) => c.signalIds.includes(restored.id));
  assert.equal(
    involvingRestored.length, 0,
    `save-time record flagged: ${involvingRestored.map((c) => c.reason).join(' | ')}`,
  );
});

// A plan with no place is matched by time only. A file that merely landed on
// the phone inside the window says nothing about the plan happening.
test('R3: save-time records do not corroborate a planned event', () => {
  const plan = mk({
    type: 'calendar', timestamp: at('2026-11-26T14:00:00'),
    endTime: at('2026-11-26T15:00:00'), title: 'Call with Ravi',
  });
  const landed = mk({
    type: 'photo', timestamp: at('2026-11-26T14:20:00'), title: 'fwd-meme.jpg',
    timeBasis: 'saved',
  } as Partial<Signal>);
  const out = inferUnverifiedPlans([plan, landed], NOW);
  assert.equal(out.length, 1, 'a file saved during the window is not evidence the plan happened');
});

// Distance between fixes is a time-ordered coordinate sum; save-time records
// inject false legs (restore a Goa photo while in Delhi).
test('R4: save-time records add no travelled distance', () => {
  const daySignals = [
    mk({ timestamp: at('2026-11-27T09:00:00'), title: 'fix A', lat: 28.6969, lon: 77.138 }),
    mk({
      type: 'photo', timestamp: at('2026-11-27T10:00:00'), title: 'old.jpg',
      lat: 26.9124, lon: 75.7873, timeBasis: 'saved', // Jaipur, ~240 km legs: under the 500 km jump filter
    } as Partial<Signal>),
    mk({ timestamp: at('2026-11-27T11:00:00'), title: 'fix B', lat: 28.7, lon: 77.14 }),
  ];
  const recap = buildDayRecap(at('2026-11-27T12:00:00'), daySignals, NOW, IST);
  const dist = recap.stats.find((s) => s.label.startsWith('Between recorded fixes'));
  const km = dist ? parseFloat(dist.value) : 0;
  assert.ok(km < 5, `save-time photo injected a false leg: recap reports ${km} km`);
});

// A photo merely SAVED at 13:00 (taken anytime) with capture-time GPS becomes
// the anchor for a "likely travel" window it does not belong to.
test('R5: save-time records do not anchor travel inference', () => {
  const before = mk({ timestamp: at('2026-11-27T09:00:00'), title: 'fix', place: 'Delhi', lat: 28.6969, lon: 77.138 });
  const savedPhoto = mk({
    type: 'photo', timestamp: at('2026-11-27T13:00:00'), title: 'old-mussorie.jpg',
    place: 'Mussoorie', lat: 30.4598, lon: 78.0644, timeBasis: 'saved',
  } as Partial<Signal>);
  const after = mk({ timestamp: at('2026-11-27T18:00:00'), title: 'fix', place: 'Delhi', lat: 28.7, lon: 77.14 });
  const travel = inferGaps([before, savedPhoto, after], NOW).filter((i) => i.title.startsWith('Likely travel'));
  assert.equal(travel.length, 0, `save-time photo anchored: ${travel.map((t) => t.title).join(' | ')}`);
});
