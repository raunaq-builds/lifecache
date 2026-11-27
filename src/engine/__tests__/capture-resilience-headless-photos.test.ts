import test from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as BackgroundFetch from 'expo-background-fetch';
import { PHOTO_SCAN_TASK } from '../../capture/photoScan';

// Same headless scenario as the location test: background fetch fires while
// no UI has ever mounted, with persisted consent for photo scan.
test('headless background photo scan: persisted consent is honored and new assets import', async () => {
  await AsyncStorage.setItem('lifecache.seeded.v1', '1');
  await AsyncStorage.setItem('lifecache.signals.v1', '[]');
  await AsyncStorage.setItem(
    'lifecache.capture.v1',
    JSON.stringify({
      consentAsked: true,
      consentGiven: true,
      pauseAll: false,
      sources: { location: false, photos: true, calendar: false },
      lastPhotoScan: 0,
      lastCalendarScan: 0,
    }),
  );
  (MediaLibrary as never as { __setAssets(a: unknown[]): void }).__setAssets([
    { id: 'a1', filename: 'IMG_1.jpg', creationTime: 1000 },
    { id: 'a2', filename: 'IMG_2.jpg', creationTime: 2000 },
  ]);

  const task = (TaskManager as never as { __getTask(n: string): () => Promise<number> }).__getTask(PHOTO_SCAN_TASK);
  assert.ok(task, 'photo scan task must be registered at module scope');
  const result = await task();

  assert.equal(result, BackgroundFetch.BackgroundFetchResult.NewData);
  const stored = JSON.parse((await AsyncStorage.getItem('lifecache.signals.v1')) ?? '[]');
  assert.equal(
    stored.filter((s: { externalId?: string }) => s.externalId?.startsWith('photo:')).length,
    2,
    'headless scan must import the new assets',
  );
});
