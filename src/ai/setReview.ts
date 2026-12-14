/**
 * Set review (pure, tested in Node): a score and concrete advice on the set played so far,
 * from the tracklist (tempo, key, energy of each track and when it started).
 */
import { harmony, type Harmony } from '../audio/key.ts';
import { tempoPct } from './suggest.ts';

export interface PlayedTrack {
  id: string;
  title: string;
  artist?: string;
  bpm: number;
  key: string | null;
  energy?: number;
  /** epoch ms when it started. */
  at: number;
}

export interface TransitionReview {
  from: string;
  to: string;
  harmony: Harmony | null;
  tempoPct: number | null;
  energyDelta: number | null;
  /** 0..100 */
  score: number;
}

export type ReviewTip =
  | 'tooShort'
  | 'keyClashes'
  | 'tempoJumps'
  | 'flatEnergy'
  | 'energyRollercoaster'
  | 'stuckInKey'
  | 'repeatArtist'
  | 'shortTracks'
  | 'greatHarmony'
  | 'goodFlow';

export interface SetReview {
  score: number;
  tracks: number;
  minutes: number;
  avgBpm: number;
  bpmRange: [number, number];
  keyChanges: number;
  energy: (number | null)[];
  transitions: TransitionReview[];
  tips: ReviewTip[];
}

const H_POINTS: Record<Harmony, number> = { perfect: 100, compatible: 95, energy: 75, clash: 25 };

export function reviewTransition(a: PlayedTrack, b: PlayedTrack): TransitionReview {
  const h = a.key && b.key ? harmony(a.key, b.key) : null;
  const t = a.bpm > 0 && b.bpm > 0 ? tempoPct(a.bpm, b.bpm) : null;
  const e = a.energy !== undefined && b.energy !== undefined ? Math.round((b.energy - a.energy) * 10) / 10 : null;
  let score = h ? H_POINTS[h] * 0.5 : 35;
  score += t === null ? 20 : Math.max(0, 30 - Math.max(0, Math.abs(t) - 2) * 4);
  score += e === null ? 15 : Math.max(0, 20 - Math.max(0, Math.abs(e) - 1) * 8);
  return { from: a.id, to: b.id, harmony: h, tempoPct: t, energyDelta: e, score: Math.round(score) };
}

export function reviewSet(played: PlayedTrack[], now = Date.now()): SetReview {
  const tracks = played.length;
  const bpms = played.map((p) => p.bpm).filter((b) => b > 0);
  const minutes = tracks ? Math.max(0, Math.round((now - played[0].at) / 60000)) : 0;
  const transitions = played.slice(1).map((p, i) => reviewTransition(played[i], p));
  const tips: ReviewTip[] = [];
  if (tracks < 3) {
    tips.push('tooShort');
    return {
      score: transitions.length ? transitions[0].score : 0,
      tracks,
      minutes,
      avgBpm: bpms.length ? Math.round(bpms.reduce((a, b) => a + b, 0) / bpms.length) : 0,
      bpmRange: bpms.length ? [Math.min(...bpms), Math.max(...bpms)] : [0, 0],
      keyChanges: 0,
      energy: played.map((p) => p.energy ?? null),
      transitions,
      tips,
    };
  }

  const clashes = transitions.filter((t) => t.harmony === 'clash').length;
  const jumps = transitions.filter((t) => t.tempoPct !== null && Math.abs(t.tempoPct) > 6).length;
  const energies = played.map((p) => p.energy).filter((e): e is number => e !== undefined);
  const deltas = transitions.map((t) => t.energyDelta).filter((d): d is number => d !== null);
  const keyChanges = transitions.filter((t) => t.harmony && t.harmony !== 'perfect').length;

  if (clashes / transitions.length > 0.25) tips.push('keyClashes');
  if (jumps / transitions.length > 0.25) tips.push('tempoJumps');
  if (energies.length >= 4 && Math.max(...energies) - Math.min(...energies) < 1) tips.push('flatEnergy');
  if (deltas.length >= 3 && deltas.filter((d) => Math.abs(d) >= 2.5).length / deltas.length > 0.4) tips.push('energyRollercoaster');
  let run = 1;
  for (let i = 1; i < played.length; i++) {
    run = played[i].key && played[i].key === played[i - 1].key ? run + 1 : 1;
    if (run >= 5) {
      tips.push('stuckInKey');
      break;
    }
  }
  for (let i = 1; i < played.length; i++) {
    const a = played[i - 1].artist?.trim().toLowerCase();
    if (a && a === played[i].artist?.trim().toLowerCase()) {
      tips.push('repeatArtist');
      break;
    }
  }
  const gaps = played.slice(1).map((p, i) => (p.at - played[i].at) / 1000);
  if (gaps.length >= 3 && gaps.filter((g) => g < 45).length / gaps.length > 0.5) tips.push('shortTracks');
  if (!clashes && transitions.length >= 3) tips.push('greatHarmony');
  const avg = transitions.reduce((a, t) => a + t.score, 0) / transitions.length;
  if (avg >= 80 && !tips.includes('energyRollercoaster')) tips.push('goodFlow');

  return {
    score: Math.round(avg),
    tracks,
    minutes,
    avgBpm: Math.round(bpms.reduce((a, b) => a + b, 0) / Math.max(1, bpms.length)),
    bpmRange: bpms.length ? [Math.min(...bpms), Math.max(...bpms)] : [0, 0],
    keyChanges,
    energy: played.map((p) => p.energy ?? null),
    transitions,
    tips,
  };
}
