import test from 'node:test';
import assert from 'node:assert/strict';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import { LOCATION_TASK } from '../../capture/locationCapture';

// Simulates an OS-launched headless process (app killed / boot restart):
// the JS bundle evaluated, TaskManager task registered at module scope, but
// no React component ever mounted, so neither loadCaptureState() nor
// store.load() has run. Persisted consent and records exist on disk only.
test('headless location delivery: persisted consent is honored and EVERY fix in the batch is saved', async () => {
  const prior = [
    {
      id: 'sig-prior',
      type: 'photo',
      timestamp: 5,
      title: 'old record',
      source: 'sensor',
      confidence: 0.9,
      createdAt: 5,
      updatedAt: 5,
    },
  ];
  await AsyncStorage.setItem('lifecache.signals.v1', JSON.stringify(prior));
  await AsyncStorage.setItem('lifecache.seeded.v1', '1');
  await AsyncStorage.setItem(
    'lifecache.capture.v1',
    JSON.stringify({
      consentAsked: true,
      consentGiven: true,
      pauseAll: false,
      sources: { location: true, photos: false, calendar: false },
      lastPhotoScan: 0,
      lastCalendarScan: 0,
    }),
  );

  const task = (TaskManager as never as { __getTask(n: string): (e: unknown) => Promise<void> }).__getTask(LOCATION_TASK);
  assert.ok(task, 'location task must be registered at module scope');

  const mk = (t: number, lat: number, lon: number) => ({
    timestamp: t,
    coords: { latitude: lat, longitude: lon, accuracy: 10 },
  });
  // Android batches fixes in one delivery; both are far apart in time and space.
  await task({
    data: { locations: [mk(1_000_000, 28.6139, 77.209), mk(1_000_000 + 10 * 60000, 28.7041, 77.1025)] },
    error: null,
  });

  const stored = JSON.parse((await AsyncStorage.getItem('lifecache.signals.v1')) ?? '[]');
  assert.equal(
    stored.filter((s: { type: string }) => s.type === 'location').length,
    2,
    'every fix in the delivered batch must be saved, not only the first',
  );
  assert.ok(
    stored.some((s: { id: string }) => s.id === 'sig-prior'),
    'pre-existing records must survive a headless capture write',
  );
});
