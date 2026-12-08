import { useEffect } from 'react';
import { Platform } from 'react-native';
import type { DeckId, TrackInfo } from '../audio/Deck';
import { engine } from '../audio/engine';
import { useApp } from '../store';

/** Web: drop audio files on the page. Left half loads deck A, right half deck B. */
export function useFileDrop() {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|flac|ogg|aiff?)$/i.test(f.name));
      if (!files.length) return;
      e.preventDefault();
      const tracks: TrackInfo[] = files.map((f) => {
        const base = f.name.replace(/\.[^.]+$/, '');
        const [artist, ...rest] = base.split(' - ');
        return {
          id: `drop:${f.name}:${f.size}:${f.lastModified}`,
          title: rest.length ? rest.join(' - ') : base,
          artist: rest.length ? artist : undefined,
          uri: URL.createObjectURL(f),
          source: 'local',
        };
      });
      const s = useApp.getState();
      s.addToLibrary(tracks);
      let target: DeckId = e.clientX > window.innerWidth / 2 ? 'B' : 'A';
      // On a narrow (stacked) layout, prefer an empty deck.
      if (window.innerWidth < 900) target = !engine.deck('A').track ? 'A' : !engine.deck('B').track ? 'B' : 'A';
      void s.loadTrack(target, tracks[0]);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);
}
