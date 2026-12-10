import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { AudioManager, PlaybackNotificationManager } from 'react-native-audio-api';
import type { DeckId } from '../audio/Deck';
import { engine } from '../audio/engine';

/**
 * Native-only glue so a set keeps going like on a real controller:
 * - iOS: "playback" audio session, so sound continues with the silent switch on,
 *   screen locked or app in background (UIBackgroundModes=audio is set by the plugin).
 * - Android: the playback notification starts the library's foreground service
 *   (mediaPlayback), which keeps the process and audio alive in background.
 * - Both: the screen never sleeps while a deck plays, and the lock-screen /
 *   notification play-pause buttons pause and resume the decks.
 */
const KEEP_AWAKE_TAG = 'djplus-playing';
const DECKS: DeckId[] = ['A', 'B'];

let configured = false;
let notifPermissionAsked = false;
let wasPlaying = false;
let lastSig = '';
/** Decks paused from the notification, resumed by its play button. */
let pausedFromNotification: DeckId[] = [];

function configureSession() {
  if (configured) return;
  configured = true;
  try {
    AudioManager.setSystemOptions({
      ios: { category: 'playback', mode: 'default', options: ['allowBluetoothA2DP', 'allowAirPlay'] },
    });
    AudioManager.observeAudioInterruptions(true);
  } catch (e) {
    console.warn('[DJ +] audio session', e);
  }
  PlaybackNotificationManager.addEventListener('playbackNotificationPause', () => {
    pausedFromNotification = DECKS.filter((id) => engine.deck(id).isPlaying);
    pausedFromNotification.forEach((id) => engine.deck(id).pause());
  });
  PlaybackNotificationManager.addEventListener('playbackNotificationPlay', () => {
    void engine.resume();
    const ids = pausedFromNotification.length ? pausedFromNotification : DECKS.filter((id) => engine.deck(id).track);
    ids.slice(0, pausedFromNotification.length ? 2 : 1).forEach((id) => engine.deck(id).play());
    pausedFromNotification = [];
  });
}

async function onPlayingChange(playing: boolean, changed: boolean) {
  if (changed && playing) {
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => undefined);
    if (Platform.OS === 'android' && !notifPermissionAsked) {
      notifPermissionAsked = true;
      // Android 13+: without it the foreground-service notification is hidden (audio still runs).
      await AudioManager.requestNotificationPermissions().catch(() => undefined);
    }
  } else if (changed) {
    void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => undefined);
  }
  const deck = DECKS.map((id) => engine.deck(id)).find((d) => d.isPlaying) ?? DECKS.map((id) => engine.deck(id)).find((d) => d.track);
  await PlaybackNotificationManager.show({
    title: deck?.track?.title ?? 'DJ +',
    artist: deck?.track?.artist ?? 'DJ +',
    state: playing ? 'playing' : 'paused',
  }).catch((e: unknown) => console.warn('[DJ +] notification', e));
}

/** Mount once at the app root. No-op on the web build. */
export function useBackgroundAudio() {
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const timer = setInterval(() => {
      if (!engine.started) return;
      configureSession();
      const playing = DECKS.some((id) => engine.deck(id).isPlaying);
      // The notification follows the track that plays (Auto DJ changes it mid-set).
      const sig = `${playing}|${DECKS.map((id) => (engine.deck(id).isPlaying ? engine.deck(id).track?.id : '')).join('|')}`;
      if (sig !== lastSig) {
        lastSig = sig;
        const changed = playing !== wasPlaying;
        wasPlaying = playing;
        void onPlayingChange(playing, changed);
      }
    }, 500);
    return () => clearInterval(timer);
  }, []);
}
