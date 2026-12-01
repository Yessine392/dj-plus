import { create } from 'zustand';
import type { DeckId, TrackInfo } from './audio/Deck';
import { engine } from './audio/engine';

interface DeckUi {
  loading: boolean;
  error: string | null;
  /** Bumped whenever a deck changes outside of playback (load, cue, sync...). */
  version: number;
}

interface AppState {
  decks: Record<DeckId, DeckUi>;
  library: TrackInfo[];
  libraryOpenFor: DeckId | null;
  crossfader: number;
  addToLibrary: (tracks: TrackInfo[]) => void;
  openLibrary: (deck: DeckId | null) => void;
  loadTrack: (deck: DeckId, track: TrackInfo) => Promise<void>;
  touch: (deck: DeckId) => void;
  setCrossfader: (x: number) => void;
}

const blank: DeckUi = { loading: false, error: null, version: 0 };

export const useApp = create<AppState>((set, get) => ({
  decks: { A: blank, B: blank },
  library: [],
  libraryOpenFor: null,
  crossfader: 0,
  addToLibrary: (tracks) =>
    set((s) => {
      const known = new Set(s.library.map((t) => t.id));
      return { library: [...s.library, ...tracks.filter((t) => !known.has(t.id))] };
    }),
  openLibrary: (deck) => set({ libraryOpenFor: deck }),
  touch: (id) =>
    set((s) => ({ decks: { ...s.decks, [id]: { ...s.decks[id], version: s.decks[id].version + 1 } } })),
  loadTrack: async (id, track) => {
    const patch = (p: Partial<DeckUi>) =>
      set((s) => ({ decks: { ...s.decks, [id]: { ...s.decks[id], ...p, version: s.decks[id].version + 1 } } }));
    patch({ loading: true, error: null });
    try {
      await engine.resume();
      await engine.deck(id).load(track);
      patch({ loading: false });
    } catch (e) {
      patch({ loading: false, error: e instanceof Error ? e.message : String(e) });
    }
    void get;
  },
  setCrossfader: (x) => {
    engine.setCrossfader(x);
    set({ crossfader: x });
  },
}));
