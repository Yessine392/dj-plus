import { Platform } from 'react-native';
import { analyseTrackSteps, type TrackFeatures } from './trackAnalysis';

/**
 * Runs track analysis off the UI thread when possible:
 * - web: in a Web Worker (public/analysis-worker.js, built by scripts/build-analysis-worker.mjs);
 * - otherwise (native, or the worker failed): on the JS thread, one pass at a time,
 *   yielding between passes so the decks, knobs and waveforms keep moving.
 */

type Pending = { resolve: (r: TrackFeatures) => void; reject: (e: Error) => void };

let worker: Worker | null | undefined;
let nextId = 1;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  if (Platform.OS !== 'web' || typeof Worker === 'undefined') return null;
  try {
    const w = new Worker('/analysis-worker.js');
    w.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: TrackFeatures; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.ok && e.data.result) p.resolve(e.data.result);
      else p.reject(new Error(e.data.error ?? 'analyse impossible'));
    };
    w.onerror = () => {
      // Missing script (dev server without the build step) or crash: fall back for good.
      worker = null;
      for (const [id, p] of pending) {
        pending.delete(id);
        p.reject(new Error('worker'));
      }
    };
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

async function analyseSliced(mono: Float32Array, sampleRate: number, detailRate: number, withBeatKey: boolean) {
  const it = analyseTrackSteps(mono, sampleRate, detailRate, withBeatKey);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    await yieldToUi();
  }
}

/**
 * Analyses a mono signal. `mono` may be transferred to the worker: don't use it afterwards
 * (pass a copy if it is shared, e.g. a mono AudioBuffer's own channel data).
 */
export async function analyseInBackground(
  mono: Float32Array,
  sampleRate: number,
  detailRate: number,
  withBeatKey: boolean,
): Promise<TrackFeatures> {
  const w = getWorker();
  if (w) {
    try {
      return await new Promise<TrackFeatures>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        w.postMessage({ id, mono, sampleRate, detailRate, withBeatKey }, [mono.buffer as ArrayBuffer]);
      });
    } catch (e) {
      if (mono.byteLength === 0) throw e; // transferred and lost: caller retries
    }
  }
  return analyseSliced(mono, sampleRate, detailRate, withBeatKey);
}
