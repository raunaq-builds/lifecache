import test from 'node:test';
import assert from 'node:assert/strict';
import { semanticAnswer, unsupportedNames, normalize, SEM_THRESHOLD } from '../semantic';
import { demoSignals } from '../../data/demoSeed';

const NOW = new Date('2026-11-25T12:00:00+05:30').getTime();
const sig = demoSignals();
const unit = (i: number) => { const v = new Array(8).fill(0); v[i % 8] = 1; return v; };

test('semantic: unsupported proper nouns abstain', () => {
  assert.deepEqual(unsupportedNames('Did I visit the Taj Mahal?', sig), ['Taj', 'Mahal']);
  assert.deepEqual(unsupportedNames('When did we leave Dehradun on Friday?', sig), []);
  const vecs = new Map(sig.map((s, i) => [s.id, unit(i)]));
  const r = semanticAnswer('Did I visit the Taj Mahal?', sig, NOW, unit(0), vecs);
  assert.equal(r.mode, 'abstain');
  assert.equal(r.shown.length, 0);
});

test('semantic: ranks by similarity, caps at 3, abstains under the floor', () => {
  const vecs = new Map(sig.map((s, i) => [s.id, unit(i + 1)])); // record i -> axis (i+1)%8
  const q = normalize([0, 1, 0, 0, 0, 0, 0, 0]); // matches records whose index%8 == 0
  const r = semanticAnswer('what about the thing', sig, NOW, q, vecs);
  assert.equal(r.mode, 'ranked');
  assert.ok(r.shown.length >= 1 && r.shown.length <= 3);
  assert.ok(r.scores[0] >= SEM_THRESHOLD);
  const far = semanticAnswer('what about the thing', sig, NOW, normalize([0, 0, 0, 0, 0, 0, 0, 0.0001]), new Map(sig.map((s) => [s.id, unit(0)])));
  assert.equal(far.mode, 'abstain');
});

test('semantic: pure date questions show the day, not a similarity guess', () => {
  const vecs = new Map(sig.map((s, i) => [s.id, unit(i)]));
  const r = semanticAnswer('What happened 5 days ago?', sig, NOW, unit(0), vecs);
  assert.equal(r.mode, 'day');
  assert.ok(r.shown.length > 0 && r.shown.every((s) => Number(s.id.slice(5)) <= 14));
});
