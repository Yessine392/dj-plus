/**
 * Transition planner (pure, tested in Node): how to go from the playing track to the
 * next one, the way a DJ would decide it.
 *
 *  blend     long, smooth crossfade: keys and tempos fit, energy close
 *  bassSwap  blend where the basses are swapped half-way (needs stems)
 *  filter    the outgoing track is high-passed away: a gentle way down in energy
 *  echoOut   the outgoing track is thrown into an echo and cut: keys or tempos don't fit
 *  cut       quick swap on the beat: a big energy jump (the drop of the next track)
 */
import { keyRescue, tempoPct } from './suggest.ts';

export type TransitionStyle = 'blend' | 'bassSwap' | 'filter' | 'echoOut' | 'cut';

export interface TrackSide {
  bpm: number;
  key: string | null;
  energy?: number;
  duration?: number;
  /** Start of the outro of the outgoing track (s). */
  outroStart?: number;
  /** End of the intro of the incoming track (s). */
  introEnd?: number;
}

export type PlanNote = 'keyShift' | 'keyClash' | 'tempoFar' | 'energyJump' | 'energyDrop' | 'outro' | 'smooth';

export interface TransitionPlan {
  style: TransitionStyle;
  /** Length of the transition in beats of the outgoing track. */
  beats: number;
  /** Semitones to set on the incoming deck (TON) before starting it. */
  keyShift: number;
  /** When to start, in seconds into the outgoing track (null: the usual "16 beats before the end"). */
  startAt: number | null;
  notes: PlanNote[];
}

export function planTransition(out: TrackSide, inc: TrackSide, opts: { stems?: boolean } = {}): TransitionPlan {
  const notes: PlanNote[] = [];
  let keyShift = 0;
  let clash = false;
  if (out.key && inc.key) {
    const r = keyRescue(out.key, inc.key);
    keyShift = r.shift;
    clash = r.harmony === 'clash';
    if (keyShift) notes.push('keyShift');
    if (clash) notes.push('keyClash');
  }
  const tPct = out.bpm > 0 && inc.bpm > 0 ? Math.abs(tempoPct(out.bpm, inc.bpm)) : 0;
  const tempoFar = tPct > 6;
  if (tempoFar) notes.push('tempoFar');
  const eDelta = out.energy !== undefined && inc.energy !== undefined ? inc.energy - out.energy : 0;

  let style: TransitionStyle;
  let beats: number;
  if (clash || tempoFar) {
    style = 'echoOut';
    beats = 8;
  } else if (eDelta >= 2.5) {
    style = 'cut';
    beats = 8;
    notes.push('energyJump');
  } else if (eDelta <= -2) {
    style = 'filter';
    beats = 16;
    notes.push('energyDrop');
  } else {
    style = opts.stems ? 'bassSwap' : 'blend';
    beats = tPct <= 2 ? 32 : 16;
    notes.push('smooth');
  }

  // Start where the outgoing track winds down, when its outro is long enough for the blend.
  let startAt: number | null = null;
  const beat = out.bpm > 0 ? 60 / out.bpm : 0.5;
  if (out.duration && out.outroStart !== undefined && out.outroStart < out.duration) {
    const latest = out.duration - beats * beat - 0.5;
    const earliest = out.duration - 64 * beat;
    if (out.outroStart <= latest) {
      startAt = Math.max(earliest, out.outroStart);
      notes.push('outro');
    }
  }
  return { style, beats, keyShift, startAt, notes };
}

/**
 * Crossfader / effect automation of a transition at progress k (0..1).
 * `x` is the crossfader position from the outgoing side (0) to the incoming side (1).
 */
export function transitionCurve(style: TransitionStyle, k: number): { x: number; echo: number; filter: number; stopOut: boolean } {
  const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const c = Math.max(0, Math.min(1, k));
  switch (style) {
    case 'echoOut':
      // Echo builds on the outgoing track while the new one comes in; at 3/4 the outgoing
      // track stops dead and only its echo tail rings out, fading with the crossfader.
      return { x: c < 0.75 ? 0.5 * ease(c / 0.75) : 0.5 + 0.5 * ease((c - 0.75) / 0.25), echo: c < 0.75 ? 0.75 * (c / 0.75) : 0.75, filter: 0, stopOut: c >= 0.75 };
    case 'cut':
      // Incoming track creeps in, then the swap lands on the last beats.
      return { x: c < 0.85 ? 0.25 * (c / 0.85) : 0.25 + 0.75 * ((c - 0.85) / 0.15), echo: 0, filter: 0, stopOut: false };
    case 'filter':
      return { x: ease(c), echo: 0, filter: 0.8 * ease(Math.min(1, c * 1.2)), stopOut: false };
    default:
      return { x: ease(c), echo: 0, filter: 0, stopOut: false };
  }
}
