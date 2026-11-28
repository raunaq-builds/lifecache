import test from 'node:test';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import * as MediaLibrary from 'expo-media-library/legacy';
import * as BackgroundTask from 'expo-background-task';
import { PHOTO_SCAN_TASK, startPhotoBackgroundScan, stopPhotoBackgroundScan, getBackgroundScanStatus } from '../../capture/photoScan';

// Same headless scenario as the location test: background fetch fires while
// no UI has ever mounted, with persisted consent for photo scan.
test('headless background photo scan: persisted consent is honored and assets newer than the watermark import', async () => {
  await AsyncStorage.setItem('lifecache.seeded.v1', '1');
  await AsyncStorage.setItem('lifecache.signals.v1', '[]');
  await AsyncStorage.setItem(
    'lifecache.capture.v1',
    JSON.stringify({
      consentAsked: true,
      consentGiven: true,
      pauseAll: false,
      sources: { location: false, photos: true, calendar: false },
      lastPhotoScan: 500,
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

  assert.equal(result, BackgroundTask.BackgroundTaskResult.Success);
  const stored = JSON.parse((await AsyncStorage.getItem('lifecache.signals.v1')) ?? '[]');
  assert.equal(
    stored.filter((s: { externalId?: string }) => s.externalId?.startsWith('photo:')).length,
    2,
    'headless scan must import the new assets',
  );
});

test('background registration status reports what Android actually holds, and a registration failure with its reason', async () => {
  const bt = createRequire(import.meta.url)('expo-background-task') as { __failRegister: string | null };
  await stopPhotoBackgroundScan();
  assert.equal((await getBackgroundScanStatus()).registered, false);
  await startPhotoBackgroundScan();
  const ok = await getBackgroundScanStatus();
  assert.equal(ok.registered, true);
  assert.match(ok.detail, /not while the app is force-stopped/);
  await stopPhotoBackgroundScan();
  bt.__failRegister = 'WorkManager unavailable';
  await startPhotoBackgroundScan();
  const bad = await getBackgroundScanStatus();
  bt.__failRegister = null;
  assert.equal(bad.registered, false);
  assert.match(bad.detail, /WorkManager unavailable/);
});
