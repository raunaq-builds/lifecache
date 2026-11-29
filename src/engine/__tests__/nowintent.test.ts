import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatFreshLocation, latestFixAnswer, asksCurrentLocation } from '../nowIntent';

const mk = (id: string, ts: number, x: Record<string, unknown> = {}) => ({
  id, type: 'location' as const, timestamp: ts, title: id, source: 'sensor' as const, confidence: 0.95,
  createdAt: ts, updatedAt: ts, tz: 'Asia/Kolkata', ...x,
});
const NOW = Date.parse('2026-11-28T13:00:00+05:30');

test('detects current-location questions incl. Hinglish', () => {
  for (const q of ['where am I', 'what is my current location?', 'mera location abhi', 'abhi kahan hu', 'latest location']) assert.equal(asksCurrentLocation(q), true, q);
  for (const q of ['what happened at the garage', 'which location had lunch']) assert.equal(asksCurrentLocation(q), false, q);
});
test('answers from the newest real fix, states its age, never from saved-time or inferred records', () => {
  const a = latestFixAnswer('where am i', [
    mk('old', NOW - 5 * 3600000, { lat: 28.6, lon: 77.2 }),
    mk('new', NOW - 20 * 60000, { lat: 28.61234, lon: 77.20987 }),
    mk('saved', NOW - 1000, { lat: 1, lon: 1, timeBasis: 'saved' }),
    mk('inf', NOW - 1000, { lat: 2, lon: 2, source: 'inferred' }),
    mk('demo-000', NOW - 100, { lat: 3, lon: 3 }),
  ], NOW)!;
  assert.equal(a.kind, 'fix');
  assert.equal(a.signal!.id, 'new');
  assert.match(a.lines.join(' '), /28\.6123, 77\.2099/);
  assert.match(a.lines.join(' '), /20 min ago/);
  assert.match(a.lines.join(' '), /not a live reading/);
});
test('no fix says so; unrelated questions pass through', () => {
  assert.equal(latestFixAnswer('where am i', [], NOW)!.kind, 'none');
  assert.equal(latestFixAnswer('where am i', [mk('demo-001', NOW, { lat: 1, lon: 1 })], NOW)!.kind, 'none');
  assert.equal(latestFixAnswer('garage visit', [], NOW), null);
});

test('fresh fix states its age and accuracy and rejects stale or invalid readings', () => {
  const f = { latitude: 28.61234, longitude: 77.20987, accuracy: 14.2, timestamp: NOW - 10000 };
  assert.match(formatFreshLocation(f, NOW)!, /28\.61234, 77\.20987.*10 seconds ago.*±14 m/);
  assert.equal(formatFreshLocation({ ...f, timestamp: NOW - 121000 }, NOW), null);
  assert.equal(formatFreshLocation({ ...f, latitude: 91 }, NOW), null);
  assert.equal(formatFreshLocation({ ...f, timestamp: NOW + 6000 }, NOW), null);
  assert.match(formatFreshLocation({ ...f, accuracy: null }, NOW)!, /Accuracy unavailable/);
});
