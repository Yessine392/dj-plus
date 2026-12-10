/**
 * Stem separation: splits a track into vocals / drums / bass / instruments.
 *
 * The built-in separator is pure DSP (no model download, works offline on web,
 * iOS and Android). It combines three classic techniques on a short-time
 * Fourier transform:
 *  - harmonic / percussive separation by median filtering (Fitzgerald 2010):
 *    sustained partials are smooth across time, hits are smooth across frequency;
 *  - a low band split for the bass (harmonic content under ~150 Hz);
 *  - centre-channel extraction for the vocals (harmonic, mid-range, panned centre).
 * Every bin is shared between the four stems with soft masks that add up to 1,
 * so with all stems on the deck sounds exactly like the original track.
 *
 * It is a lot cheaper than a neural network but also less clean: centred synths
 * and keys leak into "vocals", reverb tails and wide vocals leak into "instruments".
 * The `StemSeparator` interface lets a neural backend (e.g. a Demucs ONNX model
 * on WebGPU) replace it without touching the deck.
 */
import { FFT } from './fft.ts';

export type StemName = 'vocals' | 'drums' | 'bass' | 'inst';
export const STEM_NAMES: StemName[] = ['vocals', 'drums', 'bass', 'inst'];
export const STEM_LABELS: Record<StemName, string> = { vocals: 'VOIX', drums: 'BATT.', bass: 'BASSE', inst: 'INSTR.' };

/**
 * Separated audio. Drums and bass are mono (they sit in the centre of almost every
 * mix), vocals and instruments are stereo. Same length / rate as the source.
 */
export interface StemSet {
  sampleRate: number;
  length: number;
  vocals: [Float32Array, Float32Array];
  drums: Float32Array;
  bass: Float32Array;
  inst: [Float32Array, Float32Array];
}

export interface SeparateOptions {
  /** 0..1 */
  onProgress?: (p: number) => void;
  /** Set `cancelled` to stop early (the promise then rejects). */
  signal?: { cancelled: boolean };
}

export interface StemSeparator {
  id: string;
  label: string;
  separate(channels: Float32Array[], sampleRate: number, opts?: SeparateOptions): Promise<StemSet>;
}

export class StemsCancelled extends Error {
  constructor() {
    super('Séparation annulée');
  }
}

/** Longest track we separate (memory: stems take 3x the decoded track). */
export const MAX_STEM_SECONDS = 15 * 60;

const MEDIAN_TIME = 17; // frames (~0.4 s at 44.1 kHz)
const MEDIAN_FREQ = 13; // bands

/** Smooth 0..1 step between a and b (cosine). */
function ramp(x: number, a: number, b: number) {
  if (x <= a) return 0;
  if (x >= b) return 1;
  return 0.5 - 0.5 * Math.cos(((x - a) / (b - a)) * Math.PI);
}

/** How much of the bin belongs to the bass band (harmonic part only). */
export function bassWeight(freq: number) {
  return 1 - ramp(freq, 110, 220);
}

/** Vocal range: fundamental + formants + some sibilance. */
export function vocalBandWeight(freq: number) {
  return ramp(freq, 140, 300) * (1 - ramp(freq, 7000, 12000));
}

/**
 * Soft masks for one time-frequency bin.
 * @param harm harmonic-enhanced magnitude (median across time)
 * @param perc percussive-enhanced magnitude (median across frequency)
 * @param center 0..1, 1 when left and right are identical (panned centre)
 * Returns the share of the bin given to drums / bass / vocals; instruments get the rest.
 */
export function binMasks(harm: number, perc: number, center: number, freq: number) {
  const h2 = harm * harm;
  const p2 = perc * perc;
  const tot = h2 + p2;
  const hm = tot > 1e-20 ? h2 / tot : 0.5;
  const drums = 1 - hm;
  const bw = bassWeight(freq);
  const bass = hm * bw;
  const c = center > 0 ? center * center * center * center : 0;
  const vocals = hm * (1 - bw) * vocalBandWeight(freq) * c;
  return { drums, bass, vocals };
}

/** Median of the first n values of a scratch array (sorts it). */
function medianOf(a: Float32Array, n: number) {
  for (let i = 1; i < n; i++) {
    const v = a[i];
    let j = i - 1;
    while (j >= 0 && a[j] > v) {
      a[j + 1] = a[j];
      j--;
    }
    a[j + 1] = v;
  }
  return a[n >> 1];
}

/** Median of a[off .. off+n) (sorts that slice in place). */
function medianAt(a: Float32Array, off: number, n: number) {
  const end = off + n;
  for (let i = off + 1; i < end; i++) {
    const v = a[i];
    let j = i - 1;
    while (j >= off && a[j] > v) {
      a[j + 1] = a[j];
      j--;
    }
    a[j + 1] = v;
  }
  return a[off + (n >> 1)];
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** Built-in DSP separator (HPSS + bass band + centre extraction). */
export const dspSeparator: StemSeparator = {
  id: 'dsp',
  label: 'DSP intégré (HPSS)',
  async separate(channels, sampleRate, opts = {}) {
    const L = channels[0];
    const R = channels[1] ?? channels[0];
    const len = L.length;
    const N = sampleRate > 60000 ? 4096 : 2048;
    const hop = N / 2;
    const bins = N / 2 + 1;
    // Median filtering runs on a coarser, roughly logarithmic grid of bands (full
    // resolution in the lows, 8 bins wide in the highs): ~3.5x fewer medians.
    const bandOf = new Uint16Array(bins);
    let nb = 0;
    for (let k = 0; k < bins; ) {
      const hz = (k * sampleRate) / N;
      const w = hz < 1400 ? 1 : hz < 5500 ? 2 : hz < 11000 ? 4 : 8;
      for (let j = 0; j < w && k < bins; j++, k++) bandOf[k] = nb;
      nb++;
    }
    const bandSize = new Float32Array(nb);
    for (let k = 0; k < bins; k++) bandSize[bandOf[k]]++;
    const fft = new FFT(N);
    // sqrt(periodic Hann) for analysis and synthesis: overlap-add at 50 % sums to 1.
    const win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    // Frame f covers samples [f*hop - hop, f*hop - hop + N).
    const frames = Math.ceil(len / hop) + 1;
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    const report = (p: number) => opts.onProgress?.(Math.min(1, p));
    const check = () => {
      if (opts.signal?.cancelled) throw new StemsCancelled();
    };

    /** FFT of L + iR for frame f (two real transforms in one). */
    const analyse = (f: number) => {
      const off = f * hop - hop;
      for (let i = 0; i < N; i++) {
        const s = off + i;
        const inside = s >= 0 && s < len;
        re[i] = inside ? L[s] * win[i] : 0;
        im[i] = inside ? R[s] * win[i] : 0;
      }
      fft.transform(re, im);
    };

    // Pass 1: magnitude of the mid (L+R)/2 spectrum for every frame.
    const mag = new Float32Array(frames * nb);
    for (let f = 0; f < frames; f++) {
      analyse(f);
      const base = f * nb;
      for (let k = 0; k < bins; k++) {
        const nk = (N - k) % N;
        // L_k = (Z_k + conj Z_{N-k}) / 2, R_k = (Z_k - conj Z_{N-k}) / 2i  =>  M_k = (L_k + R_k) / 2
        const lr = (re[k] + re[nk]) / 2;
        const li = (im[k] - im[nk]) / 2;
        const rr = (im[k] + im[nk]) / 2;
        const ri = (re[nk] - re[k]) / 2;
        const xr = (lr + rr) / 2;
        const xi = (li + ri) / 2;
        mag[base + bandOf[k]] += Math.sqrt(xr * xr + xi * xi) / bandSize[bandOf[k]];
      }
      if ((f & 255) === 255) {
        check();
        report((f / frames) * 0.3);
        await tick();
      }
    }

    const out = {
      vocals: [new Float32Array(len), new Float32Array(len)] as [Float32Array, Float32Array],
      drums: new Float32Array(len),
      bass: new Float32Array(len),
      inst: [new Float32Array(len), new Float32Array(len)] as [Float32Array, Float32Array],
    };
    const scratch = new Float32Array(Math.max(MEDIAN_TIME, MEDIAN_FREQ));
    const cols = new Float32Array(nb * MEDIAN_TIME);
    const harm = new Float32Array(nb);
    const perc = new Float32Array(nb);
    const binHz = sampleRate / N;
    // Per-bin band weights (constant for the whole track).
    const bw = new Float32Array(bins);
    const vw = new Float32Array(bins);
    for (let k = 0; k < bins; k++) {
      bw[k] = bassWeight(k * binHz);
      vw[k] = (1 - bw[k]) * vocalBandWeight(k * binHz);
    }
    // Spectra: (drums + i bass) and (vocals L + i vocals R) are built as one complex
    // spectrum each, so a single inverse FFT gives both real signals.
    const aRe = new Float64Array(N);
    const aIm = new Float64Array(N);
    const bRe = new Float64Array(N);
    const bIm = new Float64Array(N);
    const ht = MEDIAN_TIME >> 1;
    const hf = MEDIAN_FREQ >> 1;

    // Pass 2: masks, resynthesis by overlap-add.
    for (let f = 0; f < frames; f++) {
      // Gather the neighbouring frames row by row (sequential reads), then take
      // the median of each bin's column.
      const g0 = Math.max(0, f - ht);
      const g1 = Math.min(frames - 1, f + ht);
      const n = g1 - g0 + 1;
      for (let g = g0; g <= g1; g++) {
        const row = g - g0;
        const src = g * nb;
        for (let k = 0; k < nb; k++) cols[k * MEDIAN_TIME + row] = mag[src + k];
      }
      for (let k = 0; k < nb; k++) harm[k] = medianAt(cols, k * MEDIAN_TIME, n);
      const base = f * nb;
      for (let k = 0; k < nb; k++) {
        let n = 0;
        for (let j = -hf; j <= hf; j++) {
          const q = k + j;
          if (q >= 0 && q < nb) scratch[n++] = mag[base + q];
        }
        perc[k] = medianOf(scratch, n);
      }

      analyse(f);
      for (let k = 0; k < bins; k++) {
        const nk = (N - k) % N;
        const lr = (re[k] + re[nk]) / 2;
        const li = (im[k] - im[nk]) / 2;
        const rr = (im[k] + im[nk]) / 2;
        const ri = (re[nk] - re[k]) / 2;
        const el = lr * lr + li * li;
        const er = rr * rr + ri * ri;
        // Inter-channel coherence including phase: 1 only when L == R.
        const center = el + er > 1e-20 ? (2 * (lr * rr + li * ri)) / (el + er) : 1;
        // Same maths as binMasks(), inlined (this loop runs millions of times).
        const h = harm[bandOf[k]];
        const p = perc[bandOf[k]];
        const h2 = h * h;
        const p2 = p * p;
        const hm = h2 + p2 > 1e-20 ? h2 / (h2 + p2) : 0.5;
        const c2 = center > 0 ? center * center : 0;
        const md = 1 - hm;
        const mb = hm * bw[k];
        const mv = hm * vw[k] * c2 * c2;
        const mr = (lr + rr) / 2;
        const mi = (li + ri) / 2;
        // Spectrum of the real signal x is X_k (and conj X_k at N-k); packing x + i y:
        // Z_k = X_k + i Y_k, Z_{N-k} = conj(X_k) + i conj(Y_k).
        const dR = mr * md, dI = mi * md;
        const bR = mr * mb, bI = mi * mb;
        aRe[k] = dR - bI;
        aIm[k] = dI + bR;
        const vlR = lr * mv, vlI = li * mv;
        const vrR = rr * mv, vrI = ri * mv;
        bRe[k] = vlR - vrI;
        bIm[k] = vlI + vrR;
        if (k > 0 && k < N / 2) {
          aRe[N - k] = dR + bI;
          aIm[N - k] = -dI + bR;
          bRe[N - k] = vlR + vrI;
          bIm[N - k] = -vlI + vrR;
        }
      }
      fft.transform(aRe, aIm, true);
      fft.transform(bRe, bIm, true);
      const off = f * hop - hop;
      const scale = 1 / N;
      for (let i = 0; i < N; i++) {
        const s = off + i;
        if (s < 0 || s >= len) continue;
        const w = win[i] * scale;
        out.drums[s] += aRe[i] * w;
        out.bass[s] += aIm[i] * w;
        out.vocals[0][s] += bRe[i] * w;
        out.vocals[1][s] += bIm[i] * w;
      }
      if ((f & 127) === 127) {
        check();
        report(0.3 + (f / frames) * 0.7);
        await tick();
      }
    }

    // Instruments = everything else, in the time domain: the four stems add up to the
    // original exactly, whatever the masks did.
    const [iL, iR] = out.inst;
    for (let s = 0; s < len; s++) {
      const db = out.drums[s] + out.bass[s];
      iL[s] = L[s] - db - out.vocals[0][s];
      iR[s] = R[s] - db - out.vocals[1][s];
    }
    report(1);
    return { sampleRate, length: len, ...out };
  },
};

let separator: StemSeparator = dspSeparator;

/** Separator used by the decks (swap in a neural backend here). */
export function getStemSeparator() {
  return separator;
}

export function setStemSeparator(s: StemSeparator) {
  separator = s;
}

/** Effective gain of each stem from its level, mute flags and solo. */
export function stemGains(
  level: Record<StemName, number>,
  muted: Record<StemName, boolean>,
  solo: StemName | null,
): Record<StemName, number> {
  const g = {} as Record<StemName, number>;
  for (const s of STEM_NAMES) {
    const audible = solo ? s === solo : !muted[s];
    g[s] = audible ? level[s] : 0;
  }
  return g;
}

/**
 * Stem transition ("stem swap"), as a function of the fade progress k (0..1).
 * Runs on top of the normal crossfade:
 *  - the outgoing vocals leave during the first quarter, the incoming vocals only
 *    come in after 70 %, so two voices never sing over each other;
 *  - the basses are swapped in one go at the middle (never two bass lines at once);
 *  - the incoming drums come in first so the groove carries the blend.
 */
export function stemTransitionLevels(k: number): { out: Record<StemName, number>; in: Record<StemName, number> } {
  const x = Math.min(1, Math.max(0, k));
  return {
    out: {
      vocals: 1 - ramp(x, 0, 0.25),
      drums: 1 - ramp(x, 0.6, 1),
      bass: x < 0.5 ? 1 : 0,
      inst: 1 - ramp(x, 0.45, 0.95),
    },
    in: {
      vocals: ramp(x, 0.7, 0.95),
      drums: ramp(x, 0, 0.3),
      bass: x < 0.5 ? 0 : 1,
      inst: ramp(x, 0.1, 0.55),
    },
  };
}
