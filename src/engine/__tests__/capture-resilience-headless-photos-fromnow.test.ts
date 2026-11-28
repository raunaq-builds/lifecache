import test from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as BackgroundTask from 'expo-background-task';
import { PHOTO_SCAN_TASK } from '../../capture/photoScan';

// First-ever scan with consent: processing starts from now. Photos already in the library are not imported.
test('headless first scan imports nothing already in the library and starts the watermark', async () => {
  await AsyncStorage.setItem('lifecache.seeded.v1', '1');
  await AsyncStorage.setItem('lifecache.signals.v1', '[]');
  await AsyncStorage.setItem(
    'lifecache.capture.v1',
    JSON.stringify({
      consentAsked: true, consentGiven: true, pauseAll: false,
      sources: { location: false, photos: true, calendar: false },
      lastPhotoScan: 0, lastCalendarScan: 0,
    }),
  );
  (MediaLibrary as never as { __setAssets(a: unknown[]): void }).__setAssets([
    { id: 'a1', filename: 'IMG_1.jpg', creationTime: 1000 },
    { id: 'a2', filename: 'IMG_2.jpg', creationTime: 2000 },
  ]);
  const before = Date.now();
  const task = (TaskManager as never as { __getTask(n: string): () => Promise<number> }).__getTask(PHOTO_SCAN_TASK);
  const result = await task();
  assert.equal(result, BackgroundTask.BackgroundTaskResult.Success);
  const stored = JSON.parse((await AsyncStorage.getItem('lifecache.signals.v1')) ?? '[]');
  assert.equal(stored.filter((s: { externalId?: string }) => s.externalId?.startsWith('photo:')).length, 0);
  const cap = JSON.parse((await AsyncStorage.getItem('lifecache.capture.v1')) ?? '{}');
  assert.ok(cap.lastPhotoScan >= before, 'watermark must start at the scan time');
});
