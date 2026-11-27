import { test } from 'node:test';
import assert from 'node:assert';
import {
  dayKeyInZone,
  dayStartInZone,
  fmtTimeZ,
  fmtDateLabelZ,
  greetingFor,
  zoneShort,
  DAY_MS,
} from '../tz';
import { buildDayRecap, daysWithSignals } from '../recap';
import { demoSignals } from '../../data/demoSeed';

const IST = 'Asia/Calcutta';
// 2026-11-22T10:40:00+05:30 = 05:10 UTC (demo hotel checkout)
const CHECKOUT = new Date('2026-11-22T10:40:00+05:30').getTime();

test('record wall time renders in its own zone, not the viewer zone', () => {
  assert.equal(fmtTimeZ(CHECKOUT, IST), '10:40 AM');
  assert.equal(fmtTimeZ(CHECKOUT, 'UTC'), '5:10 AM');
});

test('day grouping follows the record zone across UTC midnight', () => {
  // 00:30 IST on the 22nd is still the 21st in UTC
  const ts = new Date('2026-11-22T00:30:00+05:30').getTime();
  assert.equal(dayKeyInZone(ts, IST), '2026-11-22');
  assert.equal(dayKeyInZone(ts, 'UTC'), '2026-11-21');
});

test('midnight boundary splits days inside one zone', () => {
  const before = new Date('2026-11-22T23:55:00+05:30').getTime();
  const after = new Date('2026-11-23T00:05:00+05:30').getTime();
  assert.notEqual(dayKeyInZone(before, IST), dayKeyInZone(after, IST));
});

test('DST: US spring-forward day is 23h, fall-back is 25h', () => {
  const NY = 'America/New_York';
  const d1 = dayStartInZone(new Date('2026-03-08T12:00:00Z').getTime(), NY);
  const d2 = dayStartInZone(new Date('2026-03-09T12:00:00Z').getTime(), NY);
  assert.equal(d2 - d1, 23 * 3600 * 1000);
  const d3 = dayStartInZone(new Date('2026-11-01T12:00:00Z').getTime(), NY);
  const d4 = dayStartInZone(new Date('2026-11-02T12:00:00Z').getTime(), NY);
  assert.equal(d4 - d3, 25 * 3600 * 1000);
});

test('travel: same trip keeps per-record zones in separate day groups', () => {
  const sigs = [
    { tz: IST, timestamp: new Date('2026-11-22T10:40:00+05:30').getTime() },
    { tz: 'America/New_York', timestamp: new Date('2026-11-22T09:00:00-05:00').getTime() },
  ] as any;
  const days = daysWithSignals(sigs);
  assert.equal(days.length, 2);
  assert.deepEqual(new Set(days.map((d) => d.tz)), new Set([IST, 'America/New_York']));
});

test('greeting follows the displayed zone, not the device clock', () => {
  // 09:51 UTC is 15:21 in IST: not "winding down"
  const ts = new Date('2026-11-22T09:51:00Z').getTime();
  assert.equal(greetingFor(ts, IST), 'Good afternoon');
  assert.equal(greetingFor(ts, 'UTC'), 'Good morning');
  assert.equal(greetingFor(new Date('2026-11-22T23:30:00+05:30').getTime(), IST), 'Winding down');
});

test('demo journey recaps show India wall times on any device zone', () => {
  const demo = demoSignals();
  const day3 = new Date('2026-11-22T12:00:00+05:30').getTime();
  const recap = buildDayRecap(day3, demo, Date.now());
  assert.equal(recap.tz, IST);
  const joined = recap.lines.join('\n');
  assert.ok(joined.includes('10:40 AM'), 'checkout shows 10:40 AM IST');
  assert.ok(joined.includes('12:30 PM'), 'lunch shows 12:30 PM IST');
  assert.ok(!joined.includes('5:10 AM'), 'no UTC-shifted checkout');
});

test('date labels are zone-relative and zone name is readable', () => {
  const now = new Date('2026-11-22T20:00:00+05:30').getTime();
  assert.ok(fmtDateLabelZ(CHECKOUT, now, IST).startsWith('Today'));
  const yest = new Date('2026-11-21T10:00:00+05:30').getTime();
  assert.ok(fmtDateLabelZ(yest, now, IST).startsWith('Yesterday'));
  assert.ok(['IST', 'GMT+5:30'].includes(zoneShort(CHECKOUT, IST)), 'readable zone label');
  assert.ok(DAY_MS === 86400000);
});

test('Today/Yesterday are relative to the phone date for every zone (one rule)', () => {
  // 28 Nov 04:20 IST == 27 Nov 22:50 UTC. Entry on 27 Nov wall date in IST.
  const now = new Date('2026-11-28T04:20:00+05:30').getTime();
  const entry = new Date('2026-11-27T02:20:00+05:30').getTime();
  const a = fmtDateLabelZ(entry, now, IST);
  const b = fmtDateLabelZ(entry, now, 'Asia/Kolkata');
  assert.equal(a, b);
  assert.ok(/^(Today|Yesterday) · /.test(a), a);
});
