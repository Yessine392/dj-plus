import { create } from 'zustand';
import { crossfadeGains } from '../audio/analysis';
import { engine } from '../audio/engine';
import { useApp } from '../store';
import { fileSlug, mixTracklist, PeakAccumulator, toInt16Interleaved, wavHeader, type MixTrack, type PlayedTrack } from './format';
import * as db from './store';
import type { MixMeta } from './store';

/**
 * Lossless recording of the master output (+ microphone) on the web build.
 *
 * The master is tapped by an AudioWorklet (ScriptProcessor as a fallback) that hands
 * 16-bit PCM to the main thread. Every few seconds the PCM gathered so far is written
 * to IndexedDB, so a 2-hour set never sits in memory and survives a crash or a closed
 * tab: it is rebuilt as a "récupéré" mix on the next launch.
 */

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.size = 4096; this.l = new Float32Array(this.size); this.r = new Float32Array(this.size); this.n = 0; }
  process(inputs) {
    const inp = inputs[0];
    if (inp && inp.length) {
      const l = inp[0], r = inp[1] || inp[0];
      for (let i = 0; i < l.length; i++) {
        this.l[this.n] = l[i]; this.r[this.n] = r[i];
        if (++this.n === this.size) {
          this.port.postMessage([this.l, this.r], [this.l.buffer, this.r.buffer]);
          this.l = new Float32Array(this.size); this.r = new Float32Array(this.size); this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('djplus-tap', Tap);
`;

const CHUNK_SECONDS = 2;
const workletLoaded = new WeakSet<BaseAudioContext>();

interface Session {
  id: string;
  startedAt: number;
  sampleRate: number;
  frames: number;
  pending: Int16Array[];
  pendingFrames: number;
  chunkNo: number;
  writes: Promise<unknown>;
  peaks: PeakAccumulator;
  audibleAtStart: PlayedTrack[];
  /** Nodes to disconnect on stop. */
  nodes: AudioNode[];
  bus: GainNode;
}

interface Mic {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  gain: GainNode;
  monitor: GainNode;
  analyser: AnalyserNode;
}

interface MixesState {
  supported: boolean;
  mixes: MixMeta[];
  loaded: boolean;
  open: boolean;
  /** id of the mix just saved (highlighted in the list). */
  justSaved: string | null;
  recording: { startedAt: number; frames: number; sampleRate: number } | null;
  saving: boolean;
  error: string | null;
  /** Microphone */
  micOn: boolean;
  micLevel: number;
  /** Mic also played through the speakers (off by default: feedback on phones). */
  micMonitor: boolean;
  /** Music lowered while the mic is on. */
  talkover: boolean;
  micSupported: boolean;
  setOpen: (open: boolean) => void;
  load: () => Promise<void>;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  toggleMic: () => Promise<void>;
  setMicLevel: (v: number) => void;
  setMicMonitor: (on: boolean) => void;
  setTalkover: (on: boolean) => void;
  /** 0..1 input level of the microphone (for the meter). */
  micPeak: () => number;
}

let session: Session | null = null;
let mic: Mic | null = null;
const TALKOVER_LEVEL = 0.35; // about -9 dB

const hasWeb = () => typeof window !== 'undefined' && typeof indexedDB !== 'undefined';

export function defaultMixName(at: number) {
  const d = new Date(at);
  const day = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return `Mix du ${day} · ${time}`;
}

export const mixFileName = (m: MixMeta, ext: string) => `${fileSlug(m.name)}.${ext}`;

/** Tracks heard when the recording starts: playing decks the crossfader lets through. */
function audibleNow(): PlayedTrack[] {
  const { a, b } = crossfadeGains(useApp.getState().crossfader);
  const out: PlayedTrack[] = [];
  for (const [id, g] of [['A', a], ['B', b]] as const) {
    const d = engine.deck(id);
    if (d.track && d.isPlaying && g > 0.05) {
      out.push({ id: d.track.id, title: d.track.title, artist: d.track.artist, bpm: Math.round(d.currentBpm * 10) / 10, key: d.currentKey, at: Date.now() });
    }
  }
  return out;
}

function flush(s: Session, force = false) {
  if (!s.pendingFrames || (!force && s.pendingFrames < s.sampleRate * CHUNK_SECONDS)) return;
  const blob = new Blob(s.pending as BlobPart[], { type: 'application/octet-stream' });
  s.pending = [];
  s.pendingFrames = 0;
  const n = s.chunkNo++;
  s.writes = s.writes.then(() => db.saveChunk(s.id, n, blob));
}

function onPcm(left: Float32Array, right: Float32Array) {
  const s = session;
  if (!s) return;
  const pcm = toInt16Interleaved(left, right);
  s.pending.push(pcm);
  s.pendingFrames += left.length;
  s.frames += left.length;
  s.peaks.push(pcm);
  flush(s);
}

/** Builds the WAV + list entry from PCM chunks and stores it. */
async function finalize(id: string, startedAt: number, sampleRate: number, chunks: Blob[], tracks: MixTrack[], peaks: number[], recovered = false): Promise<MixMeta | null> {
  const dataBytes = chunks.reduce((n, c) => n + c.size, 0);
  if (dataBytes < sampleRate * 4) return null; // < 1 s: nothing worth keeping
  const wav = new Blob([wavHeader(sampleRate, 2, dataBytes) as BlobPart, ...chunks], { type: 'audio/wav' });
  const meta: MixMeta = {
    id,
    name: defaultMixName(startedAt) + (recovered ? ' (récupéré)' : ''),
    createdAt: startedAt,
    duration: dataBytes / 4 / sampleRate,
    sampleRate,
    channels: 2,
    bytes: wav.size,
    peaks,
    tracks,
    recovered: recovered || undefined,
  };
  await db.saveMix(meta, wav);
  return meta;
}

/** Peaks of a recovered recording (read back from the stored PCM). */
async function peaksOf(chunks: Blob[]): Promise<number[]> {
  const acc = new PeakAccumulator();
  for (const c of chunks) acc.push(new Int16Array(await c.arrayBuffer()));
  return acc.result();
}

export const useMixes = create<MixesState>((set, get) => ({
  supported: false,
  mixes: [],
  loaded: false,
  open: false,
  justSaved: null,
  recording: null,
  saving: false,
  error: null,
  micOn: false,
  micLevel: 0.8,
  micMonitor: false,
  talkover: true,
  micSupported: false,
  setOpen: (open) => set({ open, ...(open ? {} : { justSaved: null }) }),

  load: async () => {
    const graph = hasWeb() ? engine.webGraph() : null;
    set({
      supported: !!graph,
      micSupported: !!graph && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia,
    });
    if (!graph) return set({ loaded: true });
    // Rebuild recordings interrupted by a crash or a closed tab.
    for (const live of await db.pendingLive()) {
      if (session?.id === live.id) continue;
      const chunks = await db.liveChunks(live.id);
      try {
        const peaks = await peaksOf(chunks);
        const bytes = chunks.reduce((n, c) => n + c.size, 0);
        const end = live.startedAt + (bytes / 4 / live.sampleRate) * 1000;
        const tracks = mixTracklist(useApp.getState().history, live.startedAt, end, []);
        await finalize(live.id, live.startedAt, live.sampleRate, chunks, live.audibleAtStart.length ? [...live.audibleAtStart, ...tracks.filter((t) => t.offset > 0)] : tracks, peaks, true);
      } finally {
        await db.endLive(live.id);
      }
    }
    set({ mixes: await db.listMixes(), loaded: true });
  },

  start: async () => {
    if (session || get().saving) return;
    await engine.resume();
    const graph = engine.webGraph();
    if (!graph) return set({ error: "L'enregistrement n'est disponible que dans la version web pour l'instant." });
    const { ctx, master } = graph;
    const bus = ctx.createGain();
    master.connect(bus);
    if (mic) mic.gain.connect(bus);
    const sink = ctx.createGain();
    sink.gain.value = 0; // keeps the tap pulled by the graph without being heard
    sink.connect(ctx.destination);
    const nodes: AudioNode[] = [sink];
    try {
      if (!ctx.audioWorklet) throw new Error('no worklet');
      if (!workletLoaded.has(ctx)) {
        const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
        await ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        workletLoaded.add(ctx);
      }
      const tap = new AudioWorkletNode(ctx, 'djplus-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
      tap.port.onmessage = (e: MessageEvent<[Float32Array, Float32Array]>) => onPcm(e.data[0], e.data[1]);
      bus.connect(tap);
      tap.connect(sink);
      nodes.push(tap);
    } catch {
      // Older browsers: ScriptProcessor (main thread, still lossless).
      const sp = ctx.createScriptProcessor(4096, 2, 2);
      sp.onaudioprocess = (e) => {
        const ib = e.inputBuffer;
        onPcm(new Float32Array(ib.getChannelData(0)), new Float32Array(ib.getChannelData(ib.numberOfChannels > 1 ? 1 : 0)));
      };
      bus.connect(sp);
      sp.connect(sink);
      nodes.push(sp);
    }
    const startedAt = Date.now();
    const id = `mix-${startedAt}`;
    const audibleAtStart = audibleNow();
    session = {
      id,
      startedAt,
      sampleRate: ctx.sampleRate,
      frames: 0,
      pending: [],
      pendingFrames: 0,
      chunkNo: 0,
      writes: Promise.resolve(),
      peaks: new PeakAccumulator(),
      audibleAtStart,
      nodes,
      bus,
    };
    void db.beginLive({ id, startedAt, sampleRate: ctx.sampleRate, audibleAtStart: audibleAtStart.map((t) => ({ title: t.title, artist: t.artist, bpm: t.bpm, key: t.key, offset: 0 })) });
    set({ recording: { startedAt, frames: 0, sampleRate: ctx.sampleRate }, error: null });
  },

  stop: async () => {
    const s = session;
    if (!s) return;
    session = null;
    set({ recording: null, saving: true });
    try {
      for (const n of s.nodes) n.disconnect();
      s.bus.disconnect();
      engine.webGraph()?.master.disconnect(s.bus);
    } catch {
      // already disconnected
    }
    flush(s, true);
    await s.writes;
    try {
      const chunks = await db.liveChunks(s.id);
      const endedAt = s.startedAt + (s.frames / s.sampleRate) * 1000;
      const tracks = mixTracklist(useApp.getState().history, s.startedAt, endedAt, s.audibleAtStart);
      const meta = await finalize(s.id, s.startedAt, s.sampleRate, chunks, tracks, s.peaks.result());
      await db.endLive(s.id);
      set({ mixes: await db.listMixes(), saving: false, justSaved: meta?.id ?? null, open: !!meta });
    } catch (e) {
      set({ saving: false, error: `Enregistrement non sauvegardé : ${e instanceof Error ? e.message : String(e)}` });
    }
  },

  rename: async (id, name) => {
    const m = get().mixes.find((x) => x.id === id);
    const clean = name.trim();
    if (!m || !clean || clean === m.name) return;
    const next = { ...m, name: clean };
    set((st) => ({ mixes: st.mixes.map((x) => (x.id === id ? next : x)) }));
    await db.updateMixMeta(next);
  },

  remove: async (id) => {
    set((st) => ({ mixes: st.mixes.filter((x) => x.id !== id) }));
    await db.deleteMix(id);
  },

  toggleMic: async () => {
    if (mic) {
      mic.stream.getTracks().forEach((t) => t.stop());
      mic.source.disconnect();
      mic.gain.disconnect();
      mic.monitor.disconnect();
      mic = null;
      engine.setDuck(1);
      return set({ micOn: false });
    }
    const graph = engine.webGraph();
    if (!graph || !navigator.mediaDevices?.getUserMedia) return;
    try {
      await engine.resume();
      // Echo cancellation stops the speakers from looping back into the mic.
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const { ctx } = graph;
      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      gain.gain.value = get().micLevel * 1.5;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      const monitor = ctx.createGain();
      monitor.gain.value = get().micMonitor ? 1 : 0;
      source.connect(gain);
      gain.connect(analyser);
      // Into the speakers bypassing the master (so talkover doesn't duck the voice).
      gain.connect(monitor);
      monitor.connect(ctx.destination);
      if (session) gain.connect(session.bus);
      mic = { stream, source, gain, monitor, analyser };
      if (get().talkover) engine.setDuck(TALKOVER_LEVEL);
      set({ micOn: true, error: null });
    } catch {
      set({ error: "Micro refusé : autorise l'accès au micro dans le navigateur." });
    }
  },

  setMicLevel: (v) => {
    set({ micLevel: v });
    if (mic) mic.gain.gain.value = v * 1.5;
  },
  setMicMonitor: (on) => {
    set({ micMonitor: on });
    if (mic) mic.monitor.gain.value = on ? 1 : 0;
  },
  setTalkover: (on) => {
    set({ talkover: on });
    if (mic) engine.setDuck(on ? TALKOVER_LEVEL : 1);
  },
  micPeak: () => {
    if (!mic) return 0;
    const buf = new Float32Array(mic.analyser.fftSize);
    mic.analyser.getFloatTimeDomainData(buf);
    let p = 0;
    for (const x of buf) p = Math.max(p, Math.abs(x));
    return Math.min(1, p);
  },
}));

/** Live duration of the recording in progress (seconds). */
export function recordingSeconds(): number {
  return session ? session.frames / session.sampleRate : 0;
}
