import test from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  defaultCaptureState,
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
  setPauseAll(true);
  for (const source of ['voiceText', 'messages', 'appActivity'] as const) assert.equal(isCaptureActive(source), false);
  setPauseAll(false);
  setConsent(false);
  for (const source of ['voiceText', 'messages', 'appActivity'] as const) {
    assert.equal(getCaptureState().sources[source], false);
    assert.equal(isCaptureActive(source), false);
  }
});
