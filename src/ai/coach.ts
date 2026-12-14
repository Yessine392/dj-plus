/**
 * Live coach (pure, tested in Node): watches the decks a few times per second and
 * says what a DJ friend standing next to you would whisper, with a one-tap fix.
 */
import { harmony } from '../audio/key.ts';
import { keyRescue, tempoPct } from './suggest.ts';

export type DeckKey = 'A' | 'B';

export interface DeckSnap {
  loaded: boolean;
  playing: boolean;
  /** Tempo heard right now. */
  bpm: number;
  /** Key heard right now (after pitch / TON). */
  key: string | null;
  remaining: number;
  /** Low EQ in dB (0 = flat). */
  low: number;
  /** The track already played (a used track on the idle deck counts as "needs a new one"). */
  used: boolean;
}

export interface CoachSnap {
  A: DeckSnap;
  B: DeckSnap;
  /** -1 (A) .. 1 (B) */
  crossfader: number;
  autoDj: boolean;
  autoFade: boolean;
  libraryCount: number;
}

export type TipId = 'emptyLibrary' | 'loadNext' | 'startNext' | 'tempoDrift' | 'keyClash' | 'bassClash' | 'firstTrack';

export type TipAction =
  | { type: 'loadSuggestion'; deck: DeckKey }
  | { type: 'openLibrary'; deck: DeckKey }
  | { type: 'sync'; deck: DeckKey }
  | { type: 'keyShift'; deck: DeckKey; semitones: number }
  | { type: 'killLow'; deck: DeckKey }
  | { type: 'transition' };

export interface CoachTip {
  id: TipId;
  level: 'info' | 'warn';
  params?: Record<string, string | number>;
  action?: TipAction;
}

const other = (d: DeckKey): DeckKey => (d === 'A' ? 'B' : 'A');

/** Gain of each deck through the crossfader, roughly (both audible near the middle). */
const audible = (snap: CoachSnap, d: DeckKey) => (d === 'A' ? snap.crossfader < 0.85 : snap.crossfader > -0.85);

export function coachTips(snap: CoachSnap): CoachTip[] {
  const tips: CoachTip[] = [];
  if (snap.libraryCount < 2) {
    tips.push({ id: 'emptyLibrary', level: 'info', action: { type: 'openLibrary', deck: 'A' } });
    return tips;
  }
  const playing = (['A', 'B'] as DeckKey[]).filter((d) => snap[d].playing);
  if (!playing.length) {
    if (!snap.A.loaded && !snap.B.loaded) tips.push({ id: 'firstTrack', level: 'info', action: { type: 'loadSuggestion', deck: 'A' } });
    return tips;
  }

  if (playing.length === 1) {
    if (snap.autoDj) return tips;
    const live = playing[0];
    const idle = other(live);
    const L = snap[live];
    const I = snap[idle];
    if ((!I.loaded || I.used) && L.remaining < 45) {
      tips.push({ id: 'loadNext', level: L.remaining < 30 ? 'warn' : 'info', params: { deck: idle, s: Math.ceil(L.remaining) }, action: { type: 'loadSuggestion', deck: idle } });
    } else if (I.loaded && !I.used && L.remaining < 40 && !snap.autoFade) {
      tips.push({ id: 'startNext', level: L.remaining < 20 ? 'warn' : 'info', params: { deck: idle, s: Math.ceil(L.remaining) }, action: { type: 'transition' } });
    }
    // Prepare: the waiting track's key against what's playing.
    if (I.loaded && !I.used && L.key && I.key && harmony(L.key, I.key) === 'clash') {
      const r = keyRescue(L.key, I.key);
      if (r.shift) tips.push({ id: 'keyClash', level: 'info', params: { deck: idle, n: r.shift > 0 ? `+${r.shift}` : r.shift }, action: { type: 'keyShift', deck: idle, semitones: r.shift } });
    }
    return tips;
  }

  // Both decks running: the blend itself.
  const both = audible(snap, 'A') && audible(snap, 'B');
  if (!both || snap.autoFade) return tips;
  // The deck the crossfader favours less is the one coming in.
  const incoming: DeckKey = snap.crossfader <= 0 ? 'B' : 'A';
  const A = snap.A;
  const B = snap.B;
  if (A.bpm > 0 && B.bpm > 0) {
    const pct = Math.abs(tempoPct(snap[other(incoming)].bpm, snap[incoming].bpm));
    if (pct > 0.4) tips.push({ id: 'tempoDrift', level: 'warn', params: { deck: incoming, pct: pct.toFixed(1) }, action: { type: 'sync', deck: incoming } });
  }
  if (A.key && B.key && harmony(A.key, B.key) === 'clash') {
    const r = keyRescue(snap[other(incoming)].key!, snap[incoming].key!);
    tips.push({
      id: 'keyClash',
      level: 'warn',
      params: { deck: incoming, n: r.shift > 0 ? `+${r.shift}` : r.shift },
      action: r.shift ? { type: 'keyShift', deck: incoming, semitones: r.shift } : undefined,
    });
  }
  if (Math.abs(snap.crossfader) < 0.6 && A.low > -6 && B.low > -6) {
    tips.push({ id: 'bassClash', level: 'info', params: { deck: incoming }, action: { type: 'killLow', deck: incoming } });
  }
  return tips;
}
