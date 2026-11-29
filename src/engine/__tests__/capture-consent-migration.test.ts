import test from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  defaultCaptureState,
  flushCaptureState,
  getCaptureState,
  isCaptureActive,
  loadCaptureState,
  setConsent,
  setPauseAll,
  setSourceEnabled,
} from '../../capture/captureState';

test('new capture sources stay off on existing installations and obey pause and consent', async () => {
  await AsyncStorage.setItem('lifecache.capture.v1', JSON.stringify({
    consentAsked: true,
    consentGiven: true,
    pauseAll: false,
    sources: { location: true, photos: false, calendar: true, photoText: false },
    lastPhotoScan: 123,
    lastCalendarScan: 456,
  }));
  const migrated = await loadCaptureState();
  assert.equal(migrated.sources.location, true);
  assert.equal(migrated.sources.calendar, true);
  assert.equal(migrated.lastPhotoScan, 123);
  for (const source of ['voiceText', 'messages', 'appActivity'] as const) {
    assert.equal(defaultCaptureState().sources[source], false);
    assert.equal(migrated.sources[source], false);
    assert.equal(isCaptureActive(source), false);
    setSourceEnabled(source, true);
    assert.equal(isCaptureActive(source), true);
  }
  const beforePause = getCaptureState().activityGeneration;
  const messagesBeforePause = getCaptureState().messagesGeneration;
  const voiceBeforePause = getCaptureState().voiceGeneration;
  setPauseAll(true);
  for (const source of ['voiceText', 'messages', 'appActivity'] as const) assert.equal(isCaptureActive(source), false);
  setPauseAll(false);
  assert.ok(getCaptureState().activityGeneration > beforePause, 'pause/resume invalidates an in-flight activity scan');
  assert.ok(getCaptureState().messagesGeneration > messagesBeforePause, 'pause/resume invalidates an in-flight SMS scan');
  assert.ok(getCaptureState().voiceGeneration > voiceBeforePause, 'pause/resume invalidates an in-flight transcription');
  assert.ok(getCaptureState().appActivitySince > 0);
  assert.equal(getCaptureState().lastActivityScan, getCaptureState().appActivitySince, 'resume skips the paused interval');
  assert.equal(getCaptureState().lastMessagesScan, getCaptureState().messagesSince, 'resume skips paused SMS');
  setConsent(false);
  for (const source of ['voiceText', 'messages', 'appActivity'] as const) {
    assert.equal(getCaptureState().sources[source], false);
    assert.equal(isCaptureActive(source), false);
  }
});

test('rapid pause transitions are persisted in order', async () => {
  await flushCaptureState();
  const storage = AsyncStorage as { setItem(key: string, value: string): Promise<void> };
  const original = storage.setItem;
  let releaseFirst!: () => void;
  const firstBlocked = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let calls = 0;
  storage.setItem = async (key, value) => {
    calls++;
    if (calls === 1) await firstBlocked;
    await original(key, value);
  };
  try {
    setPauseAll(true);
    setPauseAll(false);
    await Promise.resolve();
    assert.equal(calls, 1, 'the second write waits for the first');
    releaseFirst();
    await flushCaptureState();
    assert.equal(calls, 2);
    const saved = JSON.parse((await AsyncStorage.getItem('lifecache.capture.v1'))!);
    assert.equal(saved.pauseAll, false, 'the latest choice survives reload');
  } finally {
    releaseFirst();
    await flushCaptureState();
    storage.setItem = original;
  }
});
