/**
 * Musical key detection and harmonic-mixing helpers (pure, runs in Node tests).
 *
 * Keys are expressed in Camelot notation ("8A" = A minor, "8B" = C major), the
 * wheel DJs use: neighbours on the wheel mix without clashing.
 */

export type Camelot = string;

// Spellings DJs usually see on the Camelot wheel.
const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

// Krumhansl–Kessler probe-tone profiles (tonic first).
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Camelot code of a key given its tonic pitch class (0 = C) and mode. */
export function camelotOf(tonic: number, minor: boolean): Camelot {
  const major = minor ? (tonic + 3) % 12 : tonic; // a minor key sits with its relative major
  const num = ((major * 7 + 7) % 12) + 1;
  return `${num}${minor ? 'A' : 'B'}`;
}

function parse(code: Camelot): { num: number; letter: 'A' | 'B' } | null {
  const m = /^(\d{1,2})([AB])$/.exec(code);
  if (!m) return null;
  const num = Number(m[1]);
  if (num < 1 || num > 12) return null;
  return { num, letter: m[2] as 'A' | 'B' };
}

/** Classic notation, e.g. "8A" -> "Am", "3B" -> "Db". */
export function keyName(code: Camelot): string {
  const p = parse(code);
  if (!p) return '';
  const majorPc = (((7 * (p.num - 8)) % 12) + 12) % 12; // inverse of num = 7*pc + 8 (7*7 = 1 mod 12)
  if (p.letter === 'B') return MAJOR_NAMES[majorPc];
  return `${MINOR_NAMES[(majorPc + 9) % 12]}m`;
}

/** Key after transposing by `semitones` (playing a track faster without key lock raises its key). */
export function transpose(code: Camelot, semitones: number): Camelot {
  const p = parse(code);
  if (!p) return code;
  const s = Math.round(semitones);
  const num = ((((p.num - 1 + 7 * s) % 12) + 12) % 12) + 1;
  return `${num}${p.letter}`;
}

/** Semitones of pitch shift produced by a playback rate. */
export function rateToSemitones(rate: number): number {
  return rate > 0 ? 12 * Math.log2(rate) : 0;
}

export type Harmony = 'perfect' | 'compatible' | 'energy' | 'clash';

/**
 * How well two keys mix:
 *  perfect    same key
 *  compatible ±1 on the wheel, or relative major/minor
 *  energy     +2 / -2 or diagonal (+1 and letter change): works with intent
 *  clash      everything else
 */
export function harmony(a: Camelot, b: Camelot): Harmony {
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 'clash';
  const d = (((pb.num - pa.num) % 12) + 12) % 12;
  const dist = Math.min(d, 12 - d);
  if (pa.letter === pb.letter) {
    if (dist === 0) return 'perfect';
    if (dist === 1) return 'compatible';
    if (dist === 2) return 'energy';
    return 'clash';
  }
  if (dist === 0) return 'compatible';
  if (dist === 1) return 'energy';
  return 'clash';
}

export const HARMONY_LABEL: Record<Harmony, string> = {
  perfect: 'Même tonalité',
  compatible: 'Compatible',
  energy: 'Montée d’énergie',
  clash: 'Dissonant',
};

/** Tempos compatible within `tolerance` (fraction), allowing half/double time. */
export function bpmCompatible(a: number, b: number, tolerance = 0.06): boolean {
  if (a <= 0 || b <= 0) return false;
  for (const f of [0.5, 1, 2]) {
    if (Math.abs((b * f) / a - 1) <= tolerance) return true;
  }
  return false;
}

/** In-place iterative radix-2 FFT. `re`/`im` length must be a power of two. */
function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** 12-bin pitch-class profile (chromagram summed over time). */
export function chroma(samples: Float32Array, sampleRate: number, maxSeconds = 90): Float32Array {
  // Decimate to ~11 kHz: plenty for notes up to ~2 kHz and 4x cheaper.
  const factor = Math.max(1, Math.floor(sampleRate / 11025));
  const sr = sampleRate / factor;
  const maxLen = Math.floor(maxSeconds * sampleRate);
  const offset = samples.length > maxLen ? Math.floor((samples.length - maxLen) / 2) : 0;
  const len = Math.floor(Math.min(samples.length, maxLen) / factor);
  const x = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    let s = 0;
    const base = offset + i * factor;
    for (let k = 0; k < factor; k++) s += samples[base + k];
    x[i] = s / factor;
  }

  const N = 8192;
  const hop = N; // no overlap: half the work, same key estimate on full tracks
  const out = new Float32Array(12);
  if (len < N) return out;
  // Map each FFT bin between ~A1 and ~C7 to a pitch class.
  const lo = Math.ceil((55 * N) / sr);
  const hi = Math.min(N / 2 - 1, Math.floor((2100 * N) / sr));
  const pcOf = new Int8Array(hi + 1);
  for (let k = lo; k <= hi; k++) {
    const f = (k * sr) / N;
    const midi = 69 + 12 * Math.log2(f / 440);
    const near = Math.round(midi);
    // Ignore bins halfway between semitones: they blur neighbouring classes.
    pcOf[k] = Math.abs(midi - near) > 0.35 ? -1 : ((near % 12) + 12) % 12;
  }
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const frame = new Float32Array(12);
  for (let start = 0; start + N <= len; start += hop) {
    for (let i = 0; i < N; i++) {
      re[i] = x[start + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    frame.fill(0);
    let total = 0;
    for (let k = lo; k <= hi; k++) {
      const pc = pcOf[k];
      if (pc < 0) continue;
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      frame[pc] += mag;
      total += mag;
    }
    if (total <= 1e-6) continue;
    // Per-frame normalisation so loud passages don't dominate.
    for (let p = 0; p < 12; p++) out[p] += frame[p] / total;
  }
  return out;
}

function correlate(x: Float32Array, profile: number[], shift: number): number {
  let mx = 0;
  let mp = 0;
  for (let i = 0; i < 12; i++) {
    mx += x[i];
    mp += profile[i];
  }
  mx /= 12;
  mp /= 12;
  let num = 0;
  let dx = 0;
  let dp = 0;
  for (let i = 0; i < 12; i++) {
    const a = x[(i + shift) % 12] - mx;
    const b = profile[i] - mp;
    num += a * b;
    dx += a * a;
    dp += b * b;
  }
  return dx > 0 && dp > 0 ? num / Math.sqrt(dx * dp) : 0;
}

export interface KeyResult {
  key: Camelot | null;
  /** Correlation of the winning key, roughly 0..1. */
  confidence: number;
}

/** Estimates the key of a mono signal (Krumhansl–Schmuckler on a chromagram). */
export function detectKey(samples: Float32Array, sampleRate: number): KeyResult {
  const c = chroma(samples, sampleRate);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += c[i];
  if (sum <= 0) return { key: null, confidence: 0 };
  let best = -2;
  let key: Camelot | null = null;
  for (let t = 0; t < 12; t++) {
    const maj = correlate(c, MAJOR, t);
    if (maj > best) {
      best = maj;
      key = camelotOf(t, false);
    }
    const min = correlate(c, MINOR, t);
    if (min > best) {
      best = min;
      key = camelotOf(t, true);
    }
  }
  return { key: best > 0.2 ? key : null, confidence: Math.max(0, best) };
}

const LETTER_PC: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/**
 * Camelot code from a written key name, as streaming services give it:
 * "B minor", "A flat minor", "F sharp major", "C#m", "Ebmaj", "8A" (already Camelot).
 * Returns null when it can't be read.
 */
export function parseKeyName(name: string | null | undefined): Camelot | null {
  if (!name) return null;
  const s = name.trim().toLowerCase().replace(/♯/g, '#').replace(/♭/g, 'b');
  const cam = /^(\d{1,2})([ab])$/.exec(s);
  if (cam) return parse(`${Number(cam[1])}${cam[2].toUpperCase()}`) ? `${Number(cam[1])}${cam[2].toUpperCase()}` : null;
  const m = /^([a-g])\s*(#|b(?![a-z])|sharp|flat|-sharp|-flat)?\s*(major|maj|minor|min|m)?$/.exec(s.replace(/\s+/g, ' '));
  if (!m) return null;
  let pc = LETTER_PC[m[1]];
  if (m[2] === '#' || m[2]?.includes('sharp')) pc += 1;
  if (m[2] === 'b' || m[2]?.includes('flat')) pc -= 1;
  const minor = m[3] === 'minor' || m[3] === 'min' || m[3] === 'm';
  return camelotOf(((pc % 12) + 12) % 12, minor);
}
