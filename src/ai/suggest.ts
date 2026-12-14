/**
 * The companion's "what should I play next?" brain (pure, tested in Node).
 *
 * Every candidate gets a score out of 100 built from what a DJ weighs in a split second:
 *  - harmony (Camelot wheel), with a rescue: if a small key shift (TON ±1/±2) makes a
 *    clashing track compatible, it is offered with that shift,
 *  - tempo distance (half / double time allowed),
 *  - energy flow: the direction the set should take (build up, hold, cool down),
 *  - variety: the same artist twice in a row, or the same key for too long, costs points.
 * Each suggestion carries short reason codes the UI turns into words.
 */
import { harmony, transpose, type Harmony } from '../audio/key.ts';

export interface Candidate {
  id: string;
  title: string;
  artist?: string;
  bpm?: number;
  key?: string | null;
  energy?: number;
}

/** What is playing now (the track we mix out of). */
export interface Reference {
  bpm: number;
  key: string | null;
  energy?: number;
  artist?: string;
}

/** Direction the set should take. `auto` reads it from the set so far. */
export type EnergyMode = 'auto' | 'build' | 'keep' | 'cool';

export type Reason =
  | 'sameKey'
  | 'compatibleKey'
  | 'energyKey'
  | 'keyClash'
  | 'keyShift'
  | 'sameTempo'
  | 'closeTempo'
  | 'halfTime'
  | 'farTempo'
  | 'energyUp'
  | 'energyHold'
  | 'energyDown'
  | 'energyJump'
  | 'sameArtist'
  | 'unknown';

export interface Suggestion {
  id: string;
  /** 0..100, higher is better. */
  score: number;
  harmony: Harmony | null;
  /** Semitones to apply on the incoming deck (TON) for the key to fit, 0 if none needed. */
  keyShift: number;
  /** Tempo change needed, in percent (after half/double time). */
  tempoPct: number | null;
  energyDelta: number | null;
  reasons: Reason[];
}

export interface SuggestOptions {
  exclude?: Set<string>;
  mode?: EnergyMode;
  /** Energy of the last tracks played, oldest first (for `auto`, variety). */
  recentEnergy?: number[];
  /** Keys of the last tracks played, oldest first. */
  recentKeys?: (string | null)[];
  /** Minutes the set has been running (for `auto`). */
  setMinutes?: number;
  limit?: number;
}

const HARMONY_POINTS: Record<Harmony, number> = { perfect: 40, compatible: 38, energy: 28, clash: 0 };

/** Energy direction the set should take now, when the DJ leaves it on auto. */
export function autoDirection(recentEnergy: number[], setMinutes: number): Exclude<EnergyMode, 'auto'> {
  // Warm up during the first 20 minutes, then follow a wave: climb to a peak,
  // let the floor breathe after a long run at the top, climb again.
  if (setMinutes < 20) return 'build';
  const last = recentEnergy.slice(-4);
  if (last.length >= 3 && last.every((e) => e >= 7.5)) return 'cool';
  if (last.length && last[last.length - 1] <= 5) return 'build';
  return last.length >= 2 && last[last.length - 1] < last[last.length - 2] ? 'build' : 'keep';
}

/** Tempo change in % to play `bpm` at `target` (half/double time allowed). */
export function tempoPct(target: number, bpm: number): number {
  let best = Infinity;
  for (const f of [0.5, 1, 2]) {
    const pct = ((target / (bpm * f)) - 1) * 100;
    if (Math.abs(pct) < Math.abs(best)) best = pct;
  }
  return Math.round(best * 10) / 10;
}

/** Smallest key shift (in semitones, |s| ≤ 2) that makes `key` fit after `ref`, or 0. */
export function keyRescue(ref: string, key: string): { shift: number; harmony: Harmony } {
  const h = harmony(ref, key);
  if (h !== 'clash') return { shift: 0, harmony: h };
  for (const s of [1, -1, 2, -2]) {
    const hs = harmony(ref, transpose(key, s));
    if (hs === 'perfect' || hs === 'compatible') return { shift: s, harmony: hs };
  }
  return { shift: 0, harmony: 'clash' };
}

export function scoreCandidate(c: Candidate, ref: Reference | null, dir: Exclude<EnergyMode, 'auto'>, opts: SuggestOptions = {}): Suggestion {
  const reasons: Reason[] = [];
  let score = 0;
  let h: Harmony | null = null;
  let shift = 0;
  let tPct: number | null = null;
  let eDelta: number | null = null;

  // Harmony: 40 points.
  if (ref?.key && c.key) {
    const r = keyRescue(ref.key, c.key);
    h = r.harmony;
    shift = r.shift;
    score += HARMONY_POINTS[h] - (shift ? 6 + 2 * Math.abs(shift) : 0);
    if (shift) reasons.push('keyShift');
    else reasons.push(h === 'perfect' ? 'sameKey' : h === 'compatible' ? 'compatibleKey' : h === 'energy' ? 'energyKey' : 'keyClash');
  } else {
    score += 18;
    if (!c.key) reasons.push('unknown');
  }

  // Tempo: 30 points, full within 2 %, nothing past 10 %.
  if (ref && ref.bpm > 0 && c.bpm && c.bpm > 0) {
    tPct = tempoPct(ref.bpm, c.bpm);
    const a = Math.abs(tPct);
    score += a <= 2 ? 30 : a >= 10 ? 0 : 30 * (1 - (a - 2) / 8);
    const half = Math.abs(c.bpm / ref.bpm - 1) > 0.3;
    if (a < 0.6) reasons.push('sameTempo');
    else if (a <= 6) reasons.push(half ? 'halfTime' : 'closeTempo');
    else reasons.push('farTempo');
  } else score += 14;

  // Energy: 25 points for going the right way by a comfortable step.
  if (ref?.energy !== undefined && c.energy !== undefined) {
    eDelta = Math.round((c.energy - ref.energy) * 10) / 10;
    const want = dir === 'build' ? 1 : dir === 'cool' ? -1 : 0;
    const miss = Math.abs(eDelta - want);
    score += Math.max(0, 25 - miss * 12);
    if (Math.abs(eDelta) >= 2.5) reasons.push('energyJump');
    else if (eDelta >= 0.4) reasons.push('energyUp');
    else if (eDelta <= -0.4) reasons.push('energyDown');
    else reasons.push('energyHold');
  } else score += 12;

  // Variety: 5 points, minus repeats.
  score += 5;
  if (ref?.artist && c.artist && ref.artist.trim().toLowerCase() === c.artist.trim().toLowerCase()) {
    score -= 8;
    reasons.push('sameArtist');
  }
  const keys = (opts.recentKeys ?? []).slice(-3);
  if (c.key && keys.length === 3 && keys.every((k) => k === c.key)) score -= 5;

  return { id: c.id, score: Math.max(0, Math.min(100, Math.round(score))), harmony: h, keyShift: shift, tempoPct: tPct, energyDelta: eDelta, reasons };
}

/** Best next tracks after `ref`, best first. */
export function suggestNext(items: Candidate[], ref: Reference | null, opts: SuggestOptions = {}): Suggestion[] {
  const exclude = opts.exclude ?? new Set<string>();
  const mode = opts.mode ?? 'auto';
  const dir = mode === 'auto' ? autoDirection(opts.recentEnergy ?? [], opts.setMinutes ?? 0) : mode;
  const pool = items.filter((t) => !exclude.has(t.id));
  // Nothing playing yet: open with something warm, not the biggest tune of the crate.
  const scored = pool.map((c) => {
    if (ref) return scoreCandidate(c, ref, dir, opts);
    const s = scoreCandidate(c, null, dir, opts);
    if (c.energy !== undefined) s.score = Math.max(0, Math.min(100, Math.round(s.score + 10 - Math.abs(c.energy - 5) * 4)));
    return s;
  });
  return scored.sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 8);
}
