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
  bpm = Math.round(bpm * 10) / 10;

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
