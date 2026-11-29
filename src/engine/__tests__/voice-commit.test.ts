import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanVoiceTranscript, commitVoiceInference } from '../../capture/voiceCommit';

test('silence markers never become a voice transcript', () => {
  assert.equal(cleanVoiceTranscript('[BLANK_AUDIO] [BLANK_AUDIO]'), '');
  assert.equal(cleanVoiceTranscript('<|nospeech|>  Hello there. <|endoftext|>'), 'Hello there.');
  assert.equal(cleanVoiceTranscript('Please keep this sentence.'), 'Please keep this sentence.');
});

test('voice inference is discarded if consent changes during the storage write', async () => {
  let active = true;
  let finish!: (value: string) => void;
  const pending = new Promise<string>((resolve) => { finish = resolve; });
  const removed: string[] = [];
  const job = commitVoiceInference({ active: () => active, save: () => pending,
    remove: async (id) => { removed.push(id); }, storageFailed: () => false });
  active = false;
  finish('synthetic-inference');
  assert.equal(await job, 'off');
  assert.deepEqual(removed, ['synthetic-inference']);
});

test('voice inference never writes while off and reports a failed storage write', async () => {
  let writes = 0;
  const save = async () => { writes++; return 'synthetic'; };
  assert.equal(await commitVoiceInference({ active: () => false, save, remove: async () => {}, storageFailed: () => false }), 'off');
  assert.equal(writes, 0);
  assert.equal(await commitVoiceInference({ active: () => true, save, remove: async () => {}, storageFailed: () => true }), 'not-saved');
  assert.equal(writes, 1);
});
