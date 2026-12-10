/**
 * Pure signal-analysis helpers (no React Native imports, so they run in Node tests).
 */

/** Mixes all channels down to mono. */
export function toMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const len = channels[0].length;
  const out = new Float32Array(len);
  for (const ch of channels) {
    for (let i = 0; i < len; i++) out[i] += ch[i];
  }
  const n = channels.length;
  for (let i = 0; i < len; i++) out[i] /= n;
  return out;
}

/**
 * Peak envelope used to draw the waveform: one value in [0, 1] per bin,
 * normalised so the loudest bin reaches 1.
 */
export function computeWaveform(samples: Float32Array, bins: number): Float32Array {
  const out = new Float32Array(bins);
  if (samples.length === 0 || bins <= 0) return out;
  const step = samples.length / bins;
  let max = 0;
  for (let b = 0; b < bins; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(samples.length, Math.floor((b + 1) * step));
    let peak = 0;
    for (let i = start; i < end; i++) {
      const v = Math.abs(samples[i]);
      if (v > peak) peak = v;
    }
    out[b] = peak;
    if (peak > max) max = peak;
  }
  if (max > 0) for (let b = 0; b < bins; b++) out[b] /= max;
  return out;
}

export interface BpmResult {
  bpm: number;
  /** Time in seconds of the first detected beat, used as beat-grid anchor. */
  firstBeat: number;
  /** 0..1, how strongly the winning tempo stood out. */
  confidence: number;
}

/**
 * Tempo estimation: onset-strength envelope (positive energy flux) followed by
 * autocorrelation over the 70–180 BPM range, with octave folding into
 * [minBpm, maxBpm). Analyses at most `maxSeconds` from the middle of the track.
 */
export function detectBpm(
  samples: Float32Array,
  sampleRate: number,
  opts: { minBpm?: number; maxBpm?: number; maxSeconds?: number } = {},
): BpmResult {
  const minBpm = opts.minBpm ?? 70;
  const maxBpm = opts.maxBpm ?? 180;
  const maxSeconds = opts.maxSeconds ?? 60;

  const hop = 512;
  const win = 1024;
  const maxLen = Math.floor(maxSeconds * sampleRate);
  const offset = samples.length > maxLen ? Math.floor((samples.length - maxLen) / 2) : 0;
  const len = Math.min(samples.length, maxLen);
  const frames = Math.floor((len - win) / hop);
  if (frames < 16) return { bpm: 0, firstBeat: 0, confidence: 0 };

  // Energy per frame, then half-wave rectified difference = onset strength.
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    const s = offset + f * hop;
    for (let i = 0; i < win; i++) {
      const v = samples[s + i];
      e += v * v;
    }
    energy[f] = Math.log1p(e);
  }
  const onset = new Float32Array(frames);
  let mean = 0;
  for (let f = 1; f < frames; f++) {
    const d = energy[f] - energy[f - 1];
    onset[f] = d > 0 ? d : 0;
    mean += onset[f];
  }
  mean /= frames;
  for (let f = 0; f < frames; f++) onset[f] = Math.max(0, onset[f] - mean);

  const frameRate = sampleRate / hop;
  const minLag = Math.max(1, Math.floor((60 * frameRate) / (maxBpm * 2)));
  const maxLag = Math.ceil((60 * frameRate) / (minBpm / 2));

  let bestLag = 0;
  let bestScore = 0;
  let total = 0;
  let count = 0;
  const scores = new Float32Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag && lag < frames; lag++) {
    let sc = 0;
    for (let f = lag; f < frames; f++) sc += onset[f] * onset[f - lag];
    sc /= frames - lag;
    scores[lag] = sc;
    total += sc;
    count++;
  }
  // Weight towards musically common tempos (gaussian around 120 BPM in log2 space).
  for (let lag = minLag; lag <= maxLag && lag < frames; lag++) {
    const bpm = (60 * frameRate) / lag;
    const w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 1.0, 2));
    const sc = scores[lag] * w;
    if (sc > bestScore) {
      bestScore = sc;
      bestLag = lag;
    }
  }
  if (bestLag === 0 || total === 0) return { bpm: 0, firstBeat: 0, confidence: 0 };

  // Parabolic interpolation for sub-frame lag precision.
  let lag = bestLag;
  const a = scores[bestLag - 1] ?? 0;
  const b = scores[bestLag];
  const c = scores[bestLag + 1] ?? 0;
  const denom = a - 2 * b + c;
  if (denom !== 0) lag = bestLag + (0.5 * (a - c)) / denom;

  let bpm = (60 * frameRate) / lag;
  while (bpm < minBpm) bpm *= 2;
  while (bpm >= maxBpm) bpm /= 2;
  bpm = refineBpm(onset, frameRate, bpm);

  // Beat phase: the offset within one beat period that collects the most onset energy.
  const period = (60 * frameRate) / bpm;
  const steps = Math.max(1, Math.round(period));
  let bestPhase = 0;
  let bestPhaseScore = -1;
  for (let p = 0; p < steps; p++) {
    let s = 0;
    for (let t = p; t < frames; t += period) s += onset[Math.round(t)] ?? 0;
    if (s > bestPhaseScore) {
      bestPhaseScore = s;
      bestPhase = p;
    }
  }
  const analysedStart = offset / sampleRate;
  const beatSec = 60 / bpm;
  let firstBeat = analysedStart + (bestPhase * hop) / sampleRate;
  firstBeat = firstBeat % beatSec;

  const confidence = Math.min(1, bestScore / ((total / count) * 4));
  return { bpm, firstBeat, confidence };
}

/**
 * Fine tempo search around the autocorrelation estimate: tries tempos ±1.5 BPM in
 * 0.05 steps and keeps the one whose beat comb (best phase) collects the most onset
 * energy over the whole analysed window. Long windows make this precise to ~0.05 BPM,
 * which matters for SYNC: 0.3 BPM of error drifts a full beat in a few minutes.
 * Results within 0.12 of an integer are snapped to it (most dance music is).
 */
function refineBpm(onset: Float32Array, frameRate: number, bpm: number): number {
  const n = onset.length;
  // Light blur so a beat landing between two frames still counts.
  const sm = new Float32Array(n);
  for (let i = 0; i < n; i++) sm[i] = onset[i] + 0.5 * ((onset[i - 1] ?? 0) + (onset[i + 1] ?? 0));
  let best = bpm;
  let bestScore = -1;
  for (let cand = bpm - 1.5; cand <= bpm + 1.5; cand += 0.05) {
    const period = (60 * frameRate) / cand;
    const phases = Math.ceil(period);
    let candBest = 0;
    for (let p = 0; p < phases; p += 1) {
      let sc = 0;
      let beats = 0;
      for (let t = p; t < n; t += period) {
        sc += sm[Math.round(t)] ?? 0;
        beats++;
      }
      sc /= beats || 1;
      if (sc > candBest) candBest = sc;
    }
    // Tiny preference for the original estimate on ties.
    const score = candBest * (1 - Math.abs(cand - bpm) * 0.002);
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  const rounded = Math.round(best);
  if (Math.abs(best - rounded) <= 0.12) return rounded;
  return Math.round(best * 10) / 10;
}

/** Constant-power crossfader curve. x in [-1, 1] (-1 = full A). */
export function crossfadeGains(x: number): { a: number; b: number } {
  const t = (Math.min(1, Math.max(-1, x)) + 1) / 2;
  return { a: Math.cos((t * Math.PI) / 2), b: Math.sin((t * Math.PI) / 2) };
}

/** Playback rate that makes a track at `bpm` play at `targetBpm`. */
export function syncRate(bpm: number, targetBpm: number): number {
  if (bpm <= 0 || targetBpm <= 0) return 1;
  return targetBpm / bpm;
}

/** Formats seconds as m:ss.t */
export function formatTime(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

export interface Bands {
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
}

/**
 * 3-band waveform (like the "RGB" waveforms of club software): per bin, the peak
 * of the lows (< ~200 Hz), mids and highs (> ~2.5 kHz), split with one-pole filters.
 * All three are scaled by the same factor so the loudest bin of any band reaches 1.
 */
export function computeBands(samples: Float32Array, sampleRate: number, binsPerSecond: number): Bands {
  const bins = Math.max(1, Math.round((samples.length / sampleRate) * binsPerSecond));
  const low = new Float32Array(bins);
  const mid = new Float32Array(bins);
  const high = new Float32Array(bins);
  if (!samples.length) return { low, mid, high };
  const aLow = 1 - Math.exp((-2 * Math.PI * 200) / sampleRate);
  const aHigh = 1 - Math.exp((-2 * Math.PI * 2500) / sampleRate);
  let lp = 0;
  let lp2 = 0;
  const per = samples.length / bins;
  let max = 0;
  for (let b = 0; b < bins; b++) {
    const end = Math.min(samples.length, Math.floor((b + 1) * per));
    let pl = 0;
    let pm = 0;
    let ph = 0;
    for (let i = Math.floor(b * per); i < end; i++) {
      const x = samples[i];
      lp += aLow * (x - lp);
      lp2 += aHigh * (x - lp2);
      const l = Math.abs(lp);
      const h = Math.abs(x - lp2);
      const m = Math.abs(lp2 - lp);
      if (l > pl) pl = l;
      if (m > pm) pm = m;
      if (h > ph) ph = h;
    }
    low[b] = pl;
    mid[b] = pm;
    high[b] = ph;
    max = Math.max(max, pl, pm, ph);
  }
  if (max > 0) {
    for (let b = 0; b < bins; b++) {
      low[b] /= max;
      mid[b] /= max;
      high[b] /= max;
    }
  }
  return { low, mid, high };
}

/** Max-pools bands down to `bins` columns (overview waveform). */
export function poolBands(src: Bands, bins: number): Bands {
  const pool = (a: Float32Array) => {
    const out = new Float32Array(bins);
    const per = a.length / bins;
    for (let b = 0; b < bins; b++) {
      let m = 0;
      const end = Math.min(a.length, Math.floor((b + 1) * per));
      for (let i = Math.floor(b * per); i < end; i++) if (a[i] > m) m = a[i];
      out[b] = m;
    }
    return out;
  };
  return { low: pool(src.low), mid: pool(src.mid), high: pool(src.high) };
}

/**
 * Loudness-matching gain in dB: brings the RMS of the loud part of the track
 * (the 70th percentile of 400 ms blocks, so breakdowns don't count) to `targetDb`.
 * Clamped to ±12 dB.
 */
export function autoGainDb(samples: Float32Array, sampleRate: number, targetDb = -14): number {
  const block = Math.floor(sampleRate * 0.4);
  const rms: number[] = [];
  for (let s = 0; s + block <= samples.length; s += block) {
    let e = 0;
    for (let i = s; i < s + block; i++) e += samples[i] * samples[i];
    rms.push(Math.sqrt(e / block));
  }
  if (!rms.length) return 0;
  rms.sort((a, b) => a - b);
  const loud = rms[Math.floor(rms.length * 0.7)];
  if (loud <= 1e-5) return 0;
  const db = 20 * Math.log10(loud);
  return Math.max(-12, Math.min(12, targetDb - db));
}
