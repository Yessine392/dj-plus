import { create } from 'zustand';
import { Deck, featuresOf, type DeckId, type TrackInfo } from './audio/Deck';
import { loadErrorMessage } from './audio/errors';
import { engine } from './audio/engine';
import { resolvePlayable } from './sources/registry';
import { stemTransitionLevels, type StemName } from './audio/stems';
import { forgetTrack, loadPersisted, persistTrack, saveIndex, type TrackAnalysis } from './sources/persist';

interface DeckUi {
  loading: boolean;
  error: string | null;
  /** Bumped whenever a deck changes outside of playback (load, cue, sync...). */
  version: number;
}

/** One line of the set history (tracklist). */
export interface HistoryEntry {
  id: string;
  title: string;
  artist?: string;
  bpm: number;
  key: string | null;
  deck: DeckId;
  /** epoch ms when the track started playing. */
  at: number;
}

interface AppState {
  /** Track ids queued for the Auto DJ (played first, before automatic picks). */
  queue: string[];
  autoDj: boolean;
  /** Separate every loaded track into stems automatically. */
  autoStems: boolean;
  /** AUTO crossfade also swaps stems (bass swap, vocal hand-off) when available. */
  stemFade: boolean;
  setAutoStems: (on: boolean) => void;
  setStemFade: (on: boolean) => void;
  enqueue: (id: string) => void;
  dequeue: (id: string) => void;
  setAutoDj: (on: boolean) => void;
  history: HistoryEntry[];
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  clearHistory: () => void;
  decks: Record<DeckId, DeckUi>;
  library: TrackInfo[];
  /** BPM / key per track id (persisted). */
  analysis: Record<string, TrackAnalysis>;
  /** Track ids loaded on a deck during this session. */
  played: Record<string, true>;
  /** Track id currently analysed in the background. */
  analysing: string | null;
  hydrated: boolean;
  libraryOpenFor: DeckId | null;
  crossfader: number;
  /** Crossfader animation in progress (AUTO button). */
  autoFade: boolean;
  hydrate: () => Promise<void>;
  addToLibrary: (tracks: TrackInfo[]) => void;
  removeFromLibrary: (id: string) => void;
  openLibrary: (deck: DeckId | null) => void;
  loadTrack: (deck: DeckId, track: TrackInfo) => Promise<void>;
  /** Saves a deck's (possibly corrected) BPM / grid / key to the cache. */
  saveDeckAnalysis: (deck: DeckId) => void;
  touch: (deck: DeckId) => void;
  setCrossfader: (x: number) => void;
  startAutoFade: () => void;
}

const blank: DeckUi = { loading: false, error: null, version: 0 };

let fadeRaf: ReturnType<typeof setTimeout> | null = null;
const FULL: Record<StemName, number> = { vocals: 1, drums: 1, bass: 1, inst: 1 };
/** Stem automation back to neutral on both decks (end or cancel of a stem transition). */
function resetStemLevels() {
  for (const id of ['A', 'B'] as DeckId[]) engine.deck(id).setStemLevels(FULL, 0.05);
}
let queueRunning = false;
/** Online tracks that can't be analysed this session (source not connected). */
const skipped = new Set<string>();
const markerSig: Partial<Record<DeckId, string>> = {};
const sigOf = (d: Deck) => `${d.track?.id}|${d.cuePoint.toFixed(3)}|${d.hotCues.join(',')}`;

export const useApp = create<AppState>((set, get) => {
  const persist = () => {
    const s = get();
    saveIndex({ tracks: s.library, analysis: s.analysis });
  };
  const setAnalysis = (id: string, a: TrackAnalysis) => {
    set((s) => ({ analysis: { ...s.analysis, [id]: a } }));
    persist();
  };

  /** Analyses library tracks that have no BPM/key yet, one at a time. */
  const runQueue = async () => {
    if (queueRunning) return;
    queueRunning = true;
    try {
      for (;;) {
        const s = get();
        // Online tracks are analysed too (so the AUTO DJ can pick them), except
        // SoundCloud ones whose source isn't connected right now.
        const next = s.library.find((t) => !s.analysis[t.id] && !skipped.has(t.id));
        if (!next) break;
        set({ analysing: next.id });
        try {
          const playable = await resolvePlayable(next).catch(() => null);
          if (!playable) {
            skipped.add(next.id);
            continue;
          }
          const buf = await engine.decode(playable.uri, playable.headers);
          // Tempo and key are computed in a worker (web) or in small slices (native).
          const f = await featuresOf(buf, 1, true);
          setAnalysis(next.id, { ...f.beat!, duration: buf.duration });
        } catch {
          // Unreadable file: remember it so the queue doesn't loop on it.
          setAnalysis(next.id, { bpm: 0, firstBeat: 0, key: null });
        }
        await new Promise((r) => setTimeout(r, 30));
      }
    } finally {
      queueRunning = false;
      set({ analysing: null });
    }
  };

  Deck.onStemsChange = (d) => {
    set((s) => ({ decks: { ...s.decks, [d.id]: { ...s.decks[d.id], version: s.decks[d.id].version + 1 } } }));
  };

  Deck.onFirstPlay = (d) => {
    const t = d.track;
    if (!t) return;
    set((s) => ({
      history: [...s.history, { id: t.id, title: t.title, artist: t.artist, bpm: Math.round(d.currentBpm * 10) / 10, key: d.currentKey, deck: d.id, at: Date.now() }],
    }));
  };

  return {
    queue: [],
    autoDj: false,
    autoStems: false,
    stemFade: true,
    setAutoStems: (on) => {
      set({ autoStems: on });
      if (on) for (const id of ['A', 'B'] as DeckId[]) void engine.deck(id).enableStems();
    },
    setStemFade: (on) => set({ stemFade: on }),
    enqueue: (id) => set((s) => (s.queue.includes(id) ? s : { queue: [...s.queue, id] })),
    dequeue: (id) => set((s) => ({ queue: s.queue.filter((q) => q !== id) })),
    setAutoDj: (on) => set({ autoDj: on }),
    history: [],
    historyOpen: false,
    setHistoryOpen: (open) => set({ historyOpen: open }),
    clearHistory: () => set({ history: [] }),
    decks: { A: blank, B: blank },
    library: [],
    analysis: {},
    played: {},
    analysing: null,
    hydrated: false,
    libraryOpenFor: null,
    crossfader: 0,
    autoFade: false,
    hydrate: async () => {
      const p = await loadPersisted();
      set((s) => {
        const known = new Set(p.tracks.map((t) => t.id));
        return {
          hydrated: true,
          library: [...p.tracks, ...s.library.filter((t) => !known.has(t.id))],
          analysis: { ...p.analysis, ...s.analysis },
        };
      });
      void runQueue();
    },
    addToLibrary: (tracks) => {
      const known = new Set(get().library.map((t) => t.id));
      const fresh = tracks.filter((t) => !known.has(t.id)).map((t, i) => ({ ...t, addedAt: t.addedAt ?? Date.now() + i }));
      if (!fresh.length) return;
      set((s) => ({ library: [...s.library, ...fresh] }));
      void (async () => {
        for (const t of fresh) {
          const kept = await persistTrack(t);
          if (kept.uri !== t.uri) set((s) => ({ library: s.library.map((x) => (x.id === t.id ? kept : x)) }));
        }
        persist();
        void runQueue();
      })();
    },
    removeFromLibrary: (id) => {
      const t = get().library.find((x) => x.id === id);
      if (!t) return;
      set((s) => ({ library: s.library.filter((x) => x.id !== id) }));
      void forgetTrack(t);
      persist();
    },
    openLibrary: (deck) => set({ libraryOpenFor: deck }),
    touch: (id) => {
      set((s) => ({ decks: { ...s.decks, [id]: { ...s.decks[id], version: s.decks[id].version + 1 } } }));
      // Remember cue / hot cues as soon as they change.
      const d = engine.deck(id);
      if (!d.track) return;
      const sig = sigOf(d);
      if (markerSig[id] !== sig) {
        markerSig[id] = sig;
        setAnalysis(d.track.id, d.analysis);
      }
    },
    loadTrack: async (id, track) => {
      const patch = (p: Partial<DeckUi>) =>
        set((s) => ({ decks: { ...s.decks, [id]: { ...s.decks[id], ...p, version: s.decks[id].version + 1 } } }));
      patch({ loading: true, error: null });
      try {
        await engine.resume();
        const cached = get().analysis[track.id];
        const playable = await resolvePlayable(track);
        await engine.deck(id).load(playable, cached && cached.bpm > 0 ? cached : null);
        const deck = engine.deck(id);
        if (deck.track?.id === track.id) {
          markerSig[id] = sigOf(deck);
          setAnalysis(track.id, deck.analysis);
          set((s) => ({ played: { ...s.played, [track.id]: true } }));
        }
        patch({ loading: false });
        if (get().autoStems && deck.track?.id === track.id) void deck.enableStems();
      } catch (e) {
        patch({ loading: false, error: loadErrorMessage(e) });
      }
    },
    saveDeckAnalysis: (id) => {
      const deck = engine.deck(id);
      if (deck.track) setAnalysis(deck.track.id, deck.analysis);
    },
    setCrossfader: (x) => {
      engine.setCrossfader(x);
      set({ crossfader: x });
    },
    startAutoFade: () => {
      if (fadeRaf) {
        clearTimeout(fadeRaf);
        fadeRaf = null;
        resetStemLevels();
        set({ autoFade: false });
        return;
      }
      const from = get().crossfader;
      const to = from <= 0 ? 1 : -1;
      // Fade over 16 beats of the deck we are leaving (8 s if no tempo).
      const leaving = engine.deck(to > 0 ? 'A' : 'B');
      const bpm = leaving.isPlaying && leaving.currentBpm > 0 ? leaving.currentBpm : 0;
      const ms = bpm ? (16 * 60000) / bpm : 8000;
      const incoming = engine.deck(to > 0 ? 'B' : 'A');
      // Stem transition: only with stems ready on at least one side.
      const stemMix = get().stemFade && (leaving.stemsReady || incoming.stemsReady);
      const t0 = Date.now();
      set({ autoFade: true });
      const step = () => {
        const k = Math.min(1, (Date.now() - t0) / ms);
        // Ease in-out so the start and end of the blend are gentle.
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        get().setCrossfader(from + (to - from) * e);
        if (stemMix) {
          const lv = stemTransitionLevels(k);
          // On top of the crossfader: bass swap at half-way, vocals never overlap.
          if (leaving.stemsReady) leaving.setStemLevels(lv.out);
          if (incoming.stemsReady) incoming.setStemLevels(lv.in);
        }
        if (k < 1) fadeRaf = setTimeout(step, 33);
        else {
          fadeRaf = null;
          resetStemLevels();
          set({ autoFade: false });
        }
      };
      step();
    },
  };
});

