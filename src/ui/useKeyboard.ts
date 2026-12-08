import { useEffect } from 'react';
import { Platform } from 'react-native';
import type { DeckId } from '../audio/Deck';
import { engine } from '../audio/engine';
import { useApp } from '../store';

/**
 * Keyboard shortcuts for the web build (computer).
 *   Deck A: Q play · W cue · A sync · 1-4 hot cues
 *   Deck B: P play · O cue · L sync · 7-0 hot cues
 *   ← / → crossfader, ↓ centre
 */
const MAP: Record<string, [DeckId, 'play' | 'cue' | 'sync' | number]> = {
  q: ['A', 'play'], w: ['A', 'cue'], a: ['A', 'sync'], '1': ['A', 0], '2': ['A', 1], '3': ['A', 2], '4': ['A', 3],
  p: ['B', 'play'], o: ['B', 'cue'], l: ['B', 'sync'], '7': ['B', 0], '8': ['B', 1], '9': ['B', 2], '0': ['B', 3],
};

export function useKeyboard() {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.repeat || e.metaKey || e.ctrlKey || t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA') return;
      const s = useApp.getState();
      if (s.libraryOpenFor) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        const x = e.key === 'ArrowDown' ? 0 : Math.max(-1, Math.min(1, s.crossfader + (e.key === 'ArrowLeft' ? -0.1 : 0.1)));
        s.setCrossfader(x);
        return;
      }
      const hit = MAP[e.key.toLowerCase()];
      if (!hit) return;
      e.preventDefault();
      const [id, action] = hit;
      const deck = engine.deck(id);
      void engine.resume();
      if (action === 'play') deck.toggle();
      else if (action === 'cue') deck.cue();
      else if (action === 'sync') deck.syncTo(engine.other(id));
      else deck.hotCue(action);
      s.touch(id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
