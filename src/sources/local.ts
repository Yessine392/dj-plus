import * as DocumentPicker from 'expo-document-picker';
import type { TrackInfo } from '../audio/Deck';

/** Lets the user pick one or more audio files from the device. */
export async function pickLocalTracks(): Promise<TrackInfo[]> {
  const res = await DocumentPicker.getDocumentAsync({
    type: 'audio/*',
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (res.canceled) return [];
  return res.assets.map((a) => {
    const base = a.name.replace(/\.[^.]+$/, '');
    // "Artist - Title.mp3" is the most common naming convention.
    const [artist, ...rest] = base.split(' - ');
    const hasArtist = rest.length > 0;
    return {
      id: `local:${a.uri}`,
      title: hasArtist ? rest.join(' - ') : base,
      artist: hasArtist ? artist : undefined,
      uri: a.uri,
      source: 'local' as const,
    };
  });
}
