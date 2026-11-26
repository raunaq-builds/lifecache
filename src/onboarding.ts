import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'lifecache.introSeen.v1';

export async function hasSeenIntro(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) === '1';
  } catch {
    return false;
  }
}

export async function markIntroSeen(): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, '1');
  } catch {
    // non-fatal: intro shows again next launch
  }
}
