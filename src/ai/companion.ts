/**
 * The AI companion inside the app: glue between the pure brain (suggest, transition,
 * coach, setReview, intents) and the decks, library and Claude proxy.
 *
 * Two layers, so it always works:
 *  1. a built-in brain that runs on the phone, offline, instantly (suggestions, transition
 *     plans, live coaching, set review, simple FR/EN commands);
 *  2. Claude (through our own server, api/ai.js) for free conversation: it receives the same
 *     context and the built-in suggestions, answers, and can trigger the same safe actions.
 */
import { Platform } from 'react-native';
import { create } from 'zustand';
import type { DeckId } from '../audio/Deck';
import { engine } from '../audio/engine';
import { translate, type StringKey } from '../i18n/strings';
import { useSettings } from '../settings';
import { useApp } from '../store';
import { sanitizeActions, type AiAction } from './actions';
import { coachTips, type CoachSnap, type CoachTip, type TipAction } from './coach';
import { parseIntent } from './intents';
import { reviewSet, type PlayedTrack, type SetReview } from './setReview';
import { suggestNext, type Candidate, type EnergyMode, type Reference, type Suggestion } from './suggest';
import { planTransition, type TransitionPlan } from './transition';

export type CompanionTab = 'next' | 'chat' | 'set';

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  /** Answered by the built-in brain (offline) rather than Claude. */
  local?: boolean;
  actions?: AiAction[];
}

interface CompanionState {
  open: boolean;
  tab: CompanionTab;
  mode: EnergyMode;
  messages: ChatMessage[];
  thinking: boolean;
  /** null = not tried yet; false = the proxy isn't set up / reachable (offline brain only). */
  cloud: boolean | null;
  speak: boolean;
  /** Coach tips the DJ closed (by id), until the situation changes. */
  dismissed: Record<string, true>;
  setOpen: (open: boolean, tab?: CompanionTab) => void;
  setTab: (tab: CompanionTab) => void;
  setMode: (mode: EnergyMode) => void;
  setSpeak: (on: boolean) => void;
  dismiss: (key: string) => void;
  ask: (text: string) => Promise<void>;
  clearChat: () => void;
}

const t = (key: StringKey, params?: Record<string, string | number>) => translate(useSettings.getState().lang, key, params);
let msgId = 1;
let offlineUntil = 0;

/** Where the proxy lives: same site on the web, the deployed site from the phone apps. */
export const AI_URL = process.env.EXPO_PUBLIC_AI_URL || (Platform.OS === 'web' ? '/api/ai' : 'https://dj-plus.vercel.app/api/ai');

// ---------- what the brain sees ----------

/** Deck the crossfader favours (the one the crowd hears). */
export function liveDeck(): DeckId {
  const s = useApp.getState();
  const a = engine.deck('A');
  const b = engine.deck('B');
  if (a.isPlaying && !b.isPlaying) return 'A';
  if (b.isPlaying && !a.isPlaying) return 'B';
  return s.crossfader <= 0 ? 'A' : 'B';
}
export const otherDeck = (d: DeckId): DeckId => (d === 'A' ? 'B' : 'A');

/** A deck whose track already ran counts as free for the next one. */
export function deckUsed(id: DeckId): boolean {
  const d = engine.deck(id);
  return !!d.track && !d.isPlaying && d.position > Math.max(d.cuePoint, d.firstBeat) + 1;
}

export function candidates(): Candidate[] {
  const s = useApp.getState();
  return s.library.map((x) => {
    const a = s.analysis[x.id];
    return { id: x.id, title: x.title, artist: x.artist, bpm: a?.bpm || undefined, key: a?.key ?? null, energy: a?.energy };
  });
}

function referenceOf(id: DeckId): Reference | null {
  const d = engine.deck(id);
  if (!d.track) return null;
  return { bpm: d.currentBpm, key: d.currentKey, energy: d.energyInfo.energy, artist: d.track.artist };
}

export function playedTracks(): PlayedTrack[] {
  const s = useApp.getState();
  return s.history.map((h) => ({ id: h.id, title: h.title, artist: h.artist, bpm: h.bpm, key: h.key, energy: s.analysis[h.id]?.energy, at: h.at }));
}

/** Suggestions for the next track, to load on `deck` (default: the idle deck). */
export function currentSuggestions(limit = 8): { deck: DeckId; list: Suggestion[] } {
  const s = useApp.getState();
  const live = liveDeck();
  const deck = otherDeck(live);
  const onDecks = (['A', 'B'] as DeckId[]).map((d) => engine.deck(d).track?.id).filter(Boolean) as string[];
  const played = playedTracks();
  const list = suggestNext(candidates(), engine.deck(live).track ? referenceOf(live) : null, {
    exclude: new Set([...Object.keys(s.played), ...onDecks]),
    mode: useCompanion.getState().mode,
    recentEnergy: played.map((p) => p.energy).filter((e): e is number => e !== undefined),
    recentKeys: played.map((p) => p.key),
    setMinutes: played.length ? (Date.now() - played[0].at) / 60000 : 0,
    limit,
  });
  return { deck, list };
}

/** Plan for going from the live deck to the other one (when both have a track). */
export function currentPlan(): { from: DeckId; to: DeckId; plan: TransitionPlan } | null {
  const from = liveDeck();
  const to = otherDeck(from);
  const a = engine.deck(from);
  const b = engine.deck(to);
  if (!a.track || !b.track) return null;
  const plan = planTransition(
    { bpm: a.currentBpm, key: a.currentKey, energy: a.energyInfo.energy, duration: a.duration, outroStart: a.energyInfo.outroStart },
    // The incoming track as it will sound once synced (key lock keeps its key), without our own TON.
    { bpm: b.bpm, key: b.keyShift ? b.key : b.currentKey, energy: b.energyInfo.energy, introEnd: b.energyInfo.introEnd },
    { stems: a.stemsReady || b.stemsReady },
  );
  // The DJ already set a key shift on the incoming deck: keep theirs.
  if (b.keyShift) plan.keyShift = 0;
  return { from, to, plan };
}

export function coachSnapshot(): CoachSnap {
  const s = useApp.getState();
  const deck = (id: DeckId) => {
    const d = engine.deck(id);
    return { loaded: !!d.track, playing: d.isPlaying, bpm: d.currentBpm, key: d.currentKey, remaining: d.remaining, low: d.eqDb.low, used: deckUsed(id) };
  };
  return { A: deck('A'), B: deck('B'), crossfader: s.crossfader, autoDj: s.autoDj, autoFade: s.autoFade, libraryCount: s.library.length };
}

export function currentTips(): CoachTip[] {
  const dismissed = useCompanion.getState().dismissed;
  return coachTips(coachSnapshot()).filter((tip) => !dismissed[tipKey(tip)]);
}
export const tipKey = (tip: CoachTip) => `${tip.id}:${tip.params?.deck ?? ''}:${engine.deck((tip.params?.deck as DeckId) ?? 'A').track?.id ?? ''}`;

export function currentReview(): SetReview {
  return reviewSet(playedTracks());
}

// ---------- doing things ----------

/** Loads a track on a deck, with the key shift the suggestion asks for. */
export async function loadOnDeck(deck: DeckId, trackId: string, keyShift = 0) {
  const s = useApp.getState();
  const track = s.library.find((x) => x.id === trackId);
  if (!track) return;
  if (engine.deck(deck).isPlaying) deck = otherDeck(deck);
  if (engine.deck(deck).isPlaying) return; // both decks busy: never cut what's playing
  await s.loadTrack(deck, track);
  const d = engine.deck(deck);
  if (d.track?.id === trackId) {
    d.setKeyShift(keyShift);
    s.touch(deck);
  }
}

/** Starts the waiting deck in sync and runs the planned transition. */
export async function startPlannedTransition() {
  const s = useApp.getState();
  const p = currentPlan();
  if (!p || s.autoFade) return;
  const from = engine.deck(p.from);
  const to = engine.deck(p.to);
  if (to.isPlaying || !from.isPlaying) {
    // Nothing to mix out of: just start it.
    if (!to.isPlaying && !from.isPlaying) {
      await engine.resume();
      to.play();
      s.touch(p.to);
    }
    return;
  }
  if (p.plan.keyShift) to.setKeyShift(p.plan.keyShift);
  to.syncTo(from);
  to.seek(to.cuePoint);
  to.play();
  to.syncTo(from);
  s.touch(p.to);
  s.startAutoFade({ beats: p.plan.beats, style: p.plan.style });
}

export async function runTipAction(a: TipAction) {
  const s = useApp.getState();
  switch (a.type) {
    case 'loadSuggestion': {
      const sug = currentSuggestions(1).list[0];
      if (sug) await loadOnDeck(a.deck, sug.id, sug.keyShift);
      else s.openLibrary(a.deck);
      return;
    }
    case 'openLibrary':
      s.openLibrary(a.deck);
      return;
    case 'sync':
      engine.deck(a.deck).syncTo(engine.deck(otherDeck(a.deck)));
      s.touch(a.deck);
      return;
    case 'keyShift':
      engine.deck(a.deck).setKeyShift(engine.deck(a.deck).keyShift + a.semitones);
      s.touch(a.deck);
      return;
    case 'killLow':
      engine.deck(a.deck).setEq('low', -26);
      s.touch(a.deck);
      return;
    case 'transition':
      await startPlannedTransition();
  }
}

export async function runAction(a: AiAction) {
  const s = useApp.getState();
  const c = useCompanion.getState();
  switch (a.type) {
    case 'suggest':
      // From the chat, the reply already names the tracks: stay in the conversation.
      if (!c.open) c.setOpen(true, 'next');
      return;
    case 'review':
      c.setOpen(true, 'set');
      return;
    case 'load': {
      const sug = currentSuggestions(50).list.find((x) => x.id === a.trackId);
      await loadOnDeck(a.deck ?? otherDeck(liveDeck()), a.trackId, sug?.keyShift ?? 0);
      return;
    }
    case 'queue':
      s.enqueue(a.trackId);
      return;
    case 'autoDj':
      await engine.resume();
      s.setAutoDj(a.on);
      return;
    case 'energyMode':
      c.setMode(a.mode);
      return;
    case 'transition':
      await startPlannedTransition();
      return;
    case 'sync': {
      const deck = a.deck ?? otherDeck(liveDeck());
      engine.deck(deck).syncTo(engine.deck(otherDeck(deck)));
      s.touch(deck);
      return;
    }
    case 'keyShift': {
      const deck = a.deck ?? otherDeck(liveDeck());
      engine.deck(deck).setKeyShift(a.semitones);
      s.touch(deck);
    }
  }
}

// ---------- talking ----------

/** Compact snapshot sent to Claude with each question. */
export function chatContext() {
  const s = useApp.getState();
  const deck = (id: DeckId) => {
    const d = engine.deck(id);
    if (!d.track) return null;
    return {
      title: d.track.title,
      artist: d.track.artist,
      bpm: Math.round(d.currentBpm * 10) / 10,
      key: d.currentKey,
      energy: d.energyInfo.energy,
      playing: d.isPlaying,
      remainingSec: Math.round(d.remaining),
      keyShift: d.keyShift,
    };
  };
  const lib = candidates().slice(0, 400);
  const sug = currentSuggestions(8);
  const plan = currentPlan();
  return {
    decks: { A: deck('A'), B: deck('B') },
    live: liveDeck(),
    crossfader: Math.round(s.crossfader * 100) / 100,
    autoDj: s.autoDj,
    energyMode: useCompanion.getState().mode,
    history: playedTracks().slice(-15).map((p) => ({ title: p.title, artist: p.artist, bpm: p.bpm, key: p.key, energy: p.energy })),
    library: lib.map((x) => ({ id: x.id, t: x.title, a: x.artist, bpm: x.bpm ? Math.round(x.bpm) : undefined, key: x.key ?? undefined, e: x.energy })),
    libraryTotal: s.library.length,
    suggestions: sug.list.map((x) => ({ id: x.id, score: x.score, keyShift: x.keyShift || undefined, why: x.reasons })),
    plannedTransition: plan ? { from: plan.from, to: plan.to, ...plan.plan } : null,
  };
}

/** Offline answer from the built-in brain. */
function localAnswer(text: string): { text: string; actions: AiAction[] } {
  const lib = useApp.getState().library;
  const intent = parseIntent(text, lib);
  switch (intent.id) {
    case 'suggest':
    case 'build':
    case 'keep':
    case 'cool': {
      if (intent.id !== 'suggest') useCompanion.getState().setMode(intent.id);
      const { list } = currentSuggestions(3);
      const names = list.map((x) => lib.find((l) => l.id === x.id)?.title).filter(Boolean);
      const head = intent.id === 'suggest' ? '' : `${t(`ai.mode.${intent.id}.said` as StringKey)} `;
      return { text: head + (names.length ? t('ai.local.suggest', { list: names.join(' · ') }) : t('ai.local.noSuggest')), actions: intent.actions };
    }
    case 'play':
      return { text: t('ai.local.play', { title: intent.title ?? '' }), actions: intent.actions };
    case 'notFound':
      return { text: t('ai.local.notFound', { q: intent.query ?? '' }), actions: [] };
    case 'unknown':
      return { text: t('ai.local.unknown'), actions: [] };
    default:
      return { text: t(`ai.local.${intent.id}` as StringKey), actions: intent.actions };
  }
}

async function askCloud(messages: ChatMessage[]): Promise<{ text: string; actions: AiAction[] } | null> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), 35000);
  try {
    const r = await fetch(AI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lang: useSettings.getState().lang,
        messages: messages.slice(-12).map((m) => ({ role: m.role, text: m.text })),
        context: chatContext(),
      }),
      signal: ctrl?.signal,
    });
    const json = (r.headers.get('content-type') ?? '').includes('json');
    // No proxy here (static hosting, dev server) or no key on it: built-in brain for this session.
    if (r.status === 503 || r.status === 404 || r.status === 405 || !json) {
      useCompanion.setState({ cloud: false });
      return null;
    }
    const data = (await r.json().catch(() => null)) as { reply?: string; actions?: unknown; error?: string } | null;
    if (!r.ok || !data || data.error) return { text: t(r.status === 429 ? 'ai.err.busy' : 'ai.err.failed'), actions: [] };
    useCompanion.setState({ cloud: true });
    const known = new Set(useApp.getState().library.map((x) => x.id));
    return { text: data.reply ?? '', actions: sanitizeActions(data.actions, known) };
  } catch {
    // Offline or timed out: answer locally and don't retry for a minute.
    offlineUntil = Date.now() + 60_000;
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Reads a reply aloud (web speech synthesis) when the DJ turned the voice on. */
export function say(text: string) {
  if (!useCompanion.getState().speak || Platform.OS !== 'web' || typeof speechSynthesis === 'undefined') return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = useSettings.getState().lang === 'fr' ? 'fr-FR' : 'en-US';
    u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch {
    // no voice available
  }
}

export const useCompanion = create<CompanionState>((set, get) => ({
  open: false,
  tab: 'next',
  mode: 'auto',
  messages: [],
  thinking: false,
  cloud: null,
  speak: false,
  dismissed: {},
  setOpen: (open, tab) => set(tab ? { open, tab } : { open }),
  setTab: (tab) => set({ tab }),
  setMode: (mode) => set({ mode }),
  setSpeak: (on) => set({ speak: on }),
  dismiss: (key) => set((s) => ({ dismissed: { ...s.dismissed, [key]: true } })),
  clearChat: () => set({ messages: [] }),
  ask: async (text) => {
    const q = text.trim();
    if (!q || get().thinking) return;
    const user: ChatMessage = { id: msgId++, role: 'user', text: q };
    const history = [...get().messages, user];
    set({ messages: history, thinking: true });
    // Clear one-shot commands are run locally right away; everything else goes to Claude first.
    const intent = parseIntent(q, useApp.getState().library);
    const instant = ['autoOn', 'autoOff', 'transition', 'sync', 'play'].includes(intent.id) && q.split(/\s+/).length <= 6;
    let answer = instant || get().cloud === false || Date.now() < offlineUntil ? null : await askCloud(history);
    const local = !answer;
    if (!answer) answer = localAnswer(q);
    const reply: ChatMessage = { id: msgId++, role: 'assistant', text: answer.text, actions: answer.actions, local };
    set((s) => ({ messages: [...s.messages, reply], thinking: false }));
    say(answer.text);
    for (const a of answer.actions) await runAction(a).catch(() => undefined);
  },
}));
