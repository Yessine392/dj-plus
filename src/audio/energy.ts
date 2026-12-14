/**
 * Track "energy" (how intense a track feels, 1 to 10, like the energy levels DJs tag
 * their crates with) and its energy curve, from the decoded mono samples.
 * Pure code with no imports: it is also bundled into the analysis Web Worker.
 *
 * Ingredients, each brought to 0..1:
 *  - loudness of the loud part of the track (70th percentile of 0.5 s RMS blocks),
 *  - rhythmic density (onsets per second, from short-frame energy jumps),
 *  - brightness (share of the signal in the highs: hats, claps, synths),
 *  - tempo (a 128 BPM track pushes more than a 90 BPM one).
 * The curve also gives where the track really starts (end of the intro) and where
 * it winds down (start of the outro): the best moments to mix in and out.
 */

export interface EnergyProfile {
  /** 1 (ambient) to 10 (peak time), one decimal. */
  energy: number;
  /** Relative intensity of consecutive segments, 0..1 (max = 1). */
  curve: number[];
  /** Length of one curve segment in seconds. */
  segment: number;
  /** End of the intro (s): the first moment the track is at full intensity. */
  introEnd: number;
  /** Start of the outro (s): after this point the track only winds down. */
  outroStart: number;
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Number of curve points at most (keeps the cached analysis small). */
export const MAX_CURVE_POINTS = 48;

export function energyProfile(mono: Float32Array, sampleRate: number, bpm = 0): EnergyProfile {
  const duration = mono.length / sampleRate;
  const frame = Math.max(64, Math.round(sampleRate * 0.023));
  const frames = Math.floor(mono.length / frame);
  const empty: EnergyProfile = { energy: 1, curve: [], segment: 0, introEnd: 0, outroStart: duration };
  if (frames < 8) return empty;

  // Per-frame energy and high-frequency energy (first difference ≈ +6 dB/octave tilt).
  const e = new Float32Array(frames);
  const hi = new Float32Array(frames);
  let prev = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    let h = 0;
    const base = f * frame;
    for (let i = 0; i < frame; i++) {
      const x = mono[base + i];
      const d = x - prev;
      prev = x;
      s += x * x;
      h += d * d;
    }
    e[f] = s / frame;
    hi[f] = h / frame;
  }

  // Onsets: frame energy jumps well above the recent average.
  const onset = new Uint8Array(frames);
  let avg = e[0];
  let peak = 0;
  for (let f = 0; f < frames; f++) if (e[f] > peak) peak = e[f];
  const floor = peak * 1e-3;
  let lastOnset = -10;
  for (let f = 1; f < frames; f++) {
    if (e[f] > floor && e[f] > avg * 1.8 && e[f] > e[f - 1] && f - lastOnset >= 4) {
      onset[f] = 1;
      lastOnset = f;
    }
    avg += 0.25 * (e[f] - avg);
  }

  // Segments for the curve.
  const segment = Math.max(8, duration / MAX_CURVE_POINTS);
  const perSeg = Math.max(1, Math.round((segment * sampleRate) / frame));
  const segs = Math.max(1, Math.ceil(frames / perSeg));
  const rawRms: number[] = [];
  const rawOn: number[] = [];
  for (let s = 0; s < segs; s++) {
    let sum = 0;
    let on = 0;
    const end = Math.min(frames, (s + 1) * perSeg);
    for (let f = s * perSeg; f < end; f++) {
      sum += e[f];
      on += onset[f];
    }
    const n = Math.max(1, end - s * perSeg);
    rawRms.push(Math.sqrt(sum / n));
    rawOn.push(on / ((n * frame) / sampleRate));
  }

  // Global ingredients.
  const blocks: number[] = [];
  const perBlock = Math.max(1, Math.round((0.5 * sampleRate) / frame));
  for (let b = 0; b + perBlock <= frames; b += perBlock) {
    let s = 0;
    for (let f = b; f < b + perBlock; f++) s += e[f];
    blocks.push(Math.sqrt(s / perBlock));
  }
  blocks.sort((a, b) => a - b);
  const loud = blocks.length ? blocks[Math.floor(blocks.length * 0.7)] : 0;
  const loudDb = loud > 1e-6 ? 20 * Math.log10(loud) : -90;
  const L = clamp01((loudDb + 32) / 24); // -32 dBFS → 0, -8 dBFS → 1
  let onsets = 0;
  for (let f = 0; f < frames; f++) onsets += onset[f];
  const D = clamp01(onsets / duration / 6); // 6 onsets/s (16ths at 90 BPM) → 1
  let te = 0;
  let th = 0;
  for (let f = 0; f < frames; f++) {
    te += e[f];
    th += hi[f];
  }
  const B = te > 0 ? clamp01(th / te / 0.5) : 0;
  const T = bpm > 0 ? clamp01((bpm - 80) / 60) : 0.5;
  const energy = Math.round((1 + 9 * clamp01(0.35 * L + 0.3 * D + 0.2 * B + 0.15 * T)) * 10) / 10;

  // Curve: loudness (dB, relative) mixed with local density, scaled to max 1.
  const maxRms = Math.max(...rawRms, 1e-9);
  const maxOn = Math.max(...rawOn, 1e-9);
  const curveRaw = rawRms.map((r, i) => {
    const db = r > 1e-9 ? 20 * Math.log10(r / maxRms) : -60;
    return 0.7 * clamp01((db + 18) / 18) + 0.3 * (rawOn[i] / maxOn);
  });
  const cmax = Math.max(...curveRaw, 1e-9);
  const curve = curveRaw.map((c) => Math.round((c / cmax) * 100) / 100);

  // Intro / outro: first and last segment at (near) full intensity.
  const full = 0.75;
  const first = curve.findIndex((c) => c >= full);
  let last = -1;
  for (let i = curve.length - 1; i >= 0; i--) {
    if (curve[i] >= full) {
      last = i;
      break;
    }
  }
  const introEnd = first > 0 ? Math.min(duration, first * segment) : 0;
  const outroStart = last >= 0 ? Math.min(duration, (last + 1) * segment) : duration;
  return { energy, curve, segment, introEnd, outroStart: Math.max(introEnd, outroStart) };
}
