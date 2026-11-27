import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseModelQuery, retrieveParsed, calendarTable, buildParseSystem } from '../aiParse';
import { demoSignals } from '../../data/demoSeed';
import { answerQuery } from '../query';

const NOW = Date.parse('2026-11-25T12:00:00+05:30');
test('parse validation', () => {
  assert.deepEqual(parseModelQuery('{"from":"2026-11-20","to":"2026-11-20","kw":["car","fix"]}'), { from: '2026-11-20', to: '2026-11-20', kw: ['car', 'fix'] });
  assert.equal(parseModelQuery('{"from":"2026-11-22","to":"2026-11-20","kw":[]}'), null);
  assert.equal(parseModelQuery('{"from":"2026-11-20","to":null,"kw":[]}'), null);
  assert.equal(parseModelQuery('nope'), null);
});
test('calendar + prompt', () => {
  assert.match(calendarTable(NOW), /2026-11-20 Friday \(5 days ago\)/);
  assert.match(buildParseSystem(NOW), /Today is Wednesday 2026-11-25/);
});
test('retrieval over sample records', () => {
  const sig = demoSignals();
  const r = retrieveParsed({ from: '2026-11-21', to: '2026-11-22', kw: [] }, sig);
  assert.ok(r.records.length > 8 && r.records.every((s) => s.timestamp >= Date.parse('2026-11-21T00:00:00+05:30')));
  const f = retrieveParsed({ from: null, to: null, kw: ['petrol', 'fuel'] }, sig);
  assert.deepEqual(f.records.map((s) => s.title), ['Voice note: trip expense split']);
  assert.equal(retrieveParsed({ from: null, to: null, kw: ['boss'] }, sig).records.length, 0);
});
test('rules baseline (node, TZ as set)', () => {
  const sig = demoSignals();
  for (const q of ['garage', 'What did I do last weekend?', 'What happened 5 days ago?', 'Where did we spend the night?']) {
    const a = answerQuery(q, sig, NOW);
    console.log('RULES', q, '=>', a.matched.length, a.unsupported.join('|'), a.matched.slice(0, 3).map((s) => s.title).join(' / '));
  }
});
