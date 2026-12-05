import { Platform, Alert } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { AudioModule, RecordingPresets, createAudioPlayer, requestRecordingPermissionsAsync, setAudioModeAsync } from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { classifyOpenError } from './openErrors';
import { buildContentRead, isReadableTextFile, MAX_READ_CHARS, ContentRead } from './engine/textRead';

export interface Attachment {
  uri: string;
  name: string;
  mime: string;
}

const DIR = `${FileSystem.documentDirectory}attachments/`;

async function ensureDir() {
  const info = await FileSystem.getInfoAsync(DIR);
  if (!info.exists) await FileSystem.makeDirectoryAsync(DIR, { intermediates: true });
}

/** Copy a temp picker/recording file into the app's private storage so it survives. */
async function keepFile(tempUri: string, name: string, mime: string): Promise<Attachment> {
  await ensureDir();
  const safe = `${Date.now()}-${name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-60)}`;
  const dest = DIR + safe;
  await FileSystem.copyAsync({ from: tempUri, to: dest });
  return { uri: dest, name, mime };
}

function explain(title: string, body: string) {
  Alert.alert(title, body);
}

/** User-selected photo from the library. Permission is requested in context. */
export async function pickPhoto(): Promise<Attachment | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    explain(
      'Photo access needed',
      'LifeCache only reads the photo you pick. Nothing is scanned or uploaded. You can also skip this and keep a text record.',
    );
    return null;
  }
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.85,
  });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const name = a.fileName ?? `photo-${Date.now()}.jpg`;
  return keepFile(a.uri, name, a.mimeType ?? 'image/jpeg');
}

/** User-selected document (PDF, bill, ticket...). */
export async function pickDocument(): Promise<Attachment | null> {
  const res = await DocumentPicker.getDocumentAsync({
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  return keepFile(a.uri, a.name ?? `document-${Date.now()}`, a.mimeType ?? 'application/octet-stream');
}

/** Import one user-selected audio file into private storage. */
export async function pickVoiceFile(): Promise<Attachment | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  if (a.size != null && a.size > 100 * 1024 * 1024) throw new Error('Audio file is too large');
  const mime = a.mimeType?.startsWith('audio/') ? a.mimeType : 'audio/*';
  return keepFile(a.uri, a.name ?? `voice-${Date.now()}`, mime);
}

let activeRecording: InstanceType<typeof AudioModule.AudioRecorder> | null = null;

export async function startVoiceRecording(): Promise<boolean> {
  if (Platform.OS === 'web') {
    explain(
      'Recording needs the Android app',
      'Voice capture uses the microphone, which this browser preview does not have. It works in the installed app.',
    );
    return false;
  }
  const perm = await requestRecordingPermissionsAsync();
  if (!perm.granted) {
    explain(
      'Microphone access needed',
      'The mic runs only while you record a voice note. Nothing is recorded in the background, ever.',
    );
    return false;
  }
  await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
  // Expo exposes AudioRecorder through its native module namespace at runtime.
  // eslint-disable-next-line import/namespace
  const rec = new AudioModule.AudioRecorder(RecordingPresets.HIGH_QUALITY);
  await rec.prepareToRecordAsync();
  rec.record();
  activeRecording = rec;
  return true;
}

export async function stopVoiceRecording(): Promise<Attachment | null> {
  const rec = activeRecording;
  activeRecording = null;
  if (!rec) return null;
  try {
    await rec.stop();
    const uri = rec.uri;
    if (!uri) return null;
    await setAudioModeAsync({ allowsRecording: false });
    return await keepFile(uri, `voice-${Date.now()}.m4a`, 'audio/m4a');
  } catch {
    return null;
  }
}

/** Reads the local, user-chosen attachment (plain text only) and returns the stored read result. Never throws. */
export async function readAttachmentContent(a: Attachment): Promise<ContentRead> {
  if (!isReadableTextFile(a.name, a.mime)) return buildContentRead(a.name, a.mime, null);
  try {
    const text = await FileSystem.readAsStringAsync(a.uri, { encoding: FileSystem.EncodingType.UTF8, length: MAX_READ_CHARS + 1 });
    const truncated = text.length > MAX_READ_CHARS;
    return buildContentRead(a.name, a.mime, truncated ? text.slice(0, MAX_READ_CHARS) : text, truncated);
  } catch {
    return buildContentRead(a.name, a.mime, null);
  }
}

export function isRecording(): boolean {
  return activeRecording != null;
}

/** Play an attached voice note. onDone fires when playback finishes. */
export async function playAttachment(uri: string, onDone?: () => void): Promise<void> {
  const player = createAudioPlayer({ uri });
  player.addListener('playbackStatusUpdate', (st: { didJustFinish?: boolean }) => {
    if (st.didJustFinish) {
      player.release();
      onDone?.();
    }
  });
  player.play();
}

/** Open an attached document with whatever viewer the device has. */
export async function openAttachment(uri: string, mime: string): Promise<boolean> {
  if (Platform.OS !== 'android') {
    explain(
      'Opening needs the Android app',
      'Attachments open with a device viewer in the installed app.',
    );
    return false;
  }
  let contentUri: string;
  try {
    contentUri = await FileSystem.getContentUriAsync(uri);
  } catch {
    explain(
      'File not ready',
      'The stored file could not be prepared for opening. It is still safe inside LifeCache on this device.',
    );
    return false;
  }
  try {
    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
      type: mime || 'application/octet-stream',
    });
    return true;
  } catch (e) {
    const kind = classifyOpenError(e instanceof Error ? e.message : String(e));
    if (kind === 'no-viewer') {
      explain(
        'No viewer on this device',
        'Nothing here can open this file type. The file itself is stored safely inside LifeCache and stays on this device.',
      );
    } else {
      explain(
        'Could not open the file',
        'Something went wrong handing the file to another app. The file itself is still stored safely inside LifeCache.',
      );
    }
    return false;
  }
}
