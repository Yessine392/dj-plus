/**
 * Everything computed from a decoded track: waveforms, loudness and (optionally) tempo + key.
 * Pure code with no imports outside analysis.ts / key.ts: it is also bundled as a Web Worker
 * (scripts/build-analysis-worker.mjs) so that the heavy maths runs off the UI thread.
 */
import { autoGainDb, computeBands, computeWaveform, detectBpm, poolBands, type Bands } from './analysis.ts';
import { detectKey } from './key.ts';
import { energyProfile } from './energy.ts';

export interface TrackFeatures {
  waveform: Float32Array;
  detail: Float32Array;
  bands: Bands;
  overviewBands: Bands;
  autoGainDb: number;
  /** Present when tempo/key were requested. */
  beat?: { bpm: number; firstBeat: number; key: string | null; energy: number; introEnd: number; outroStart: number; curve: number[] };
}

export const OVERVIEW_BINS = 800;

/**
 * The analysis as a sequence of steps: the caller can yield to the UI between steps
 * (each step is one pass over the track) when no worker is available.
 */
export function* analyseTrackSteps(
  mono: Float32Array,
  sampleRate: number,
  detailRate: number,
  withBeatKey: boolean,
): Generator<void, TrackFeatures, void> {
  const duration = mono.length / sampleRate;
  const waveform = computeWaveform(mono, OVERVIEW_BINS);
  yield;
  const detail = computeWaveform(mono, Math.max(1, Math.round(duration * detailRate)));
  yield;
  const bands = computeBands(mono, sampleRate, detailRate);
  const overviewBands = poolBands(bands, OVERVIEW_BINS);
  yield;
  const gain = autoGainDb(mono, sampleRate);
  const out: TrackFeatures = { waveform, detail, bands, overviewBands, autoGainDb: gain };
  if (withBeatKey) {
    yield;
    const { bpm, firstBeat } = detectBpm(mono, sampleRate);
    yield;
    const { key } = detectKey(mono, sampleRate);
    yield;
    const e = energyProfile(mono, sampleRate, bpm);
    out.beat = { bpm, firstBeat, key, energy: e.energy, introEnd: e.introEnd, outroStart: e.outroStart, curve: e.curve };
  }
  return out;
}

/** Runs all the steps at once. */
export function analyseTrack(mono: Float32Array, sampleRate: number, detailRate: number, withBeatKey: boolean): TrackFeatures {
  const it = analyseTrackSteps(mono, sampleRate, detailRate, withBeatKey);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}
