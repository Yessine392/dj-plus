import { Platform } from 'react-native';
import type { AudioBuffer, AudioBufferSourceNode, AudioContext, AudioNode, GainNode } from 'react-native-audio-api';

/**
 * Playback "voices" of a deck. A voice plays the decoded buffer from a position at a rate,
 * always fading in and out over a few milliseconds so that play, pause, seeks, hot cues
 * and loop changes never click.
 *
 * - BufferVoice: a single-use AudioBufferSourceNode (optionally with the library's
 *   pitch correction). Cheap to create; a seek creates a new one and crossfades.
 * - WebStretchVoice (web only): one persistent Signalsmith Stretch worklet per deck that
 *   keeps the decoded track in memory. Seeks, hot cues and loops are a message to the
 *   worklet instead of a new worklet + a copy of the whole track every time.
 */

/** Fade length (s) used to de-click starts, stops and jumps. */
export const FADE = 0.006;

export interface Loop {
  start: number;
  end: number;
}

export interface Voice {
  readonly kind: 'plain' | 'stretch';
  /** Starts playing `offset` (track seconds). Returns the context time the offset is heard. */
  start(offset: number, rate: number, loop: Loop | null, semitones: number): number;
  /** Fades out. Single-use voices are released, persistent ones just go quiet. */
  stop(): void;
  setRate(rate: number): void;
  setLoop(loop: Loop | null): void;
  setSemitones(semitones: number): void;
  /** In-place jump (persistent voices only). Returns the context time the new position is heard. */
  seek?(offset: number): number;
  /** Fired when a non-looping voice reaches the end of the buffer. */
  onEnded: (() => void) | null;
}

/** Click-free gain envelope helpers. */
function fadeIn(g: GainNode, at: number) {
  const p = g.gain;
  p.cancelScheduledValues(at);
  p.setValueAtTime(0, at);
  p.linearRampToValueAtTime(1, at + FADE);
}

function fadeOut(g: GainNode, now: number, at = now) {
  const p = g.gain;
  p.cancelScheduledValues(now);
  p.setValueAtTime(p.value, now);
  if (at > now) p.setValueAtTime(p.value, at);
  p.linearRampToValueAtTime(0, at + FADE);
}

export class BufferVoice implements Voice {
  readonly kind: 'plain' | 'stretch';
  onEnded: (() => void) | null = null;
  private src: AudioBufferSourceNode;
  private gain: GainNode;
  private stopped = false;

  constructor(
    private ctx: AudioContext,
    buffer: AudioBuffer,
    out: AudioNode,
    private pitchCorrection: boolean,
  ) {
    this.kind = pitchCorrection ? 'stretch' : 'plain';
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(out);
    this.src = ctx.createBufferSource({ pitchCorrection });
    this.src.buffer = buffer;
    this.src.connect(this.gain);
    this.src.onended = () => {
      if (!this.stopped) this.onEnded?.();
    };
  }

  /** The raw source, for effects that automate the rate (brake, spinback). */
  get node() {
    return this.src;
  }

  /** `at`: context time to start (default now), so several voices can start on the same sample. */
  start(offset: number, rate: number, loop: Loop | null, semitones: number, at?: number): number {
    const t = Math.max(this.ctx.currentTime, at ?? 0);
    this.src.playbackRate.value = rate;
    if (this.pitchCorrection && semitones) this.src.detune.value = semitones * 100;
    if (loop) this.setLoop(loop);
    this.src.start(t, Math.max(0, offset));
    fadeIn(this.gain, t);
    return t;
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.src.onended = null;
    const t = this.ctx.currentTime;
    fadeOut(this.gain, t);
    try {
      this.src.stop(t + FADE + 0.01);
    } catch {
      // not started or already stopped
    }
    const src = this.src;
    const gain = this.gain;
    setTimeout(() => {
      src.disconnect();
      gain.disconnect();
    }, 100);
  }

  setRate(rate: number) {
    if (Number.isFinite(rate) && rate > 0) this.src.playbackRate.value = rate;
  }

  setSemitones(semitones: number) {
    if (this.pitchCorrection) this.src.detune.value = semitones * 100;
  }

  setLoop(loop: Loop | null) {
    if (loop && loop.end > loop.start) {
      this.src.loop = true;
      this.src.loopStart = loop.start;
      this.src.loopEnd = loop.end;
    } else {
      this.src.loop = false;
    }
  }
}

/** One buffer and where it plays into (the trim, or a stem's gain). */
export interface Layer {
  buffer: AudioBuffer;
  input: AudioNode;
}

/**
 * Several buffers played in lockstep (stems: instruments, drums+bass, vocals). Every
 * layer is a BufferVoice started on the same context time, `lookahead` seconds ahead so
 * the asynchronously-built web key-lock nodes are all ready in time.
 */
export class LayeredVoice implements Voice {
  readonly kind: 'plain' | 'stretch';
  onEnded: (() => void) | null = null;
  readonly voices: BufferVoice[];

  constructor(
    private ctx: AudioContext,
    layers: Layer[],
    pitchCorrection: boolean,
    readonly lookahead: number,
  ) {
    this.kind = pitchCorrection ? 'stretch' : 'plain';
    this.voices = layers.map((l) => new BufferVoice(ctx, l.buffer, l.input, pitchCorrection));
    if (this.voices[0]) this.voices[0].onEnded = () => this.onEnded?.();
  }

  /** The raw sources, for effects that automate the rate (brake, spinback). */
  get nodes() {
    return this.voices.map((v) => v.node);
  }

  start(offset: number, rate: number, loop: Loop | null, semitones: number): number {
    const at = this.ctx.currentTime + this.lookahead;
    for (const v of this.voices) v.start(offset, rate, loop, semitones, at);
    return at;
  }

  stop() {
    for (const v of this.voices) v.stop();
  }

  setRate(rate: number) {
    for (const v of this.voices) v.setRate(rate);
  }

  setSemitones(semitones: number) {
    for (const v of this.voices) v.setSemitones(semitones);
  }

  setLoop(loop: Loop | null) {
    for (const v of this.voices) v.setLoop(loop);
  }
}

/* ------------------------------------------------------------------ */
/* Web: persistent Signalsmith Stretch worklet                          */
/* ------------------------------------------------------------------ */

interface StretchNode extends globalThis.AudioNode {
  schedule(o: Record<string, number | boolean>): Promise<unknown>;
  addBuffers(channels: Float32Array[], transfer?: Transferable[]): Promise<number>;
  dropBuffers(): Promise<unknown>;
  configure(c: Record<string, number>): Promise<unknown>;
}
type StretchFactory = (ctx: globalThis.BaseAudioContext, options?: AudioWorkletNodeOptions) => Promise<StretchNode>;

/**
 * Block length of the stretcher. Signalsmith's default (120 ms) sounds a little smoother on
 * pads, 80 ms keeps the delay between a key-locked deck and the ears low enough for jumps.
 */
const STRETCH_BLOCK_MS = 80;
/**
 * How far ahead of "now" key-locked changes are scheduled. The worklet's time map is in
 * "heard" time and it re-seeks its input window every block, so a jump lands exactly when
 * scheduled as long as the message reaches the audio thread first (measured in Chromium:
 * on time with 10 ms of lead). 20 ms leaves room for a busy main thread.
 */
export const STRETCH_LOOKAHEAD = 0.02;

let factoryPromise: Promise<StretchFactory | null> | null = null;

/** Loads the Signalsmith Stretch module that `setup:web-audio` copies into public/. */
export function loadStretchFactory(): Promise<StretchFactory | null> {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof AudioWorkletNode === 'undefined') {
    return Promise.resolve(null);
  }
  factoryPromise ??= (async () => {
    try {
      // Built at runtime so that the bundler leaves this import alone.
      const dynImport = new Function('u', 'return import(u)') as (u: string) => Promise<{ default: StretchFactory }>;
      const mod = await dynImport(new URL('/react-native-audio-api/signalsmithStretch.mjs', window.location.href).href);
      return typeof mod.default === 'function' ? mod.default : null;
    } catch (e) {
      console.warn('[DJ+] time-stretch persistant indisponible, repli sur le mode standard', e);
      return null;
    }
  })();
  return factoryPromise;
}

/** The browser objects behind the react-native-audio-api web wrappers. */
export function nativeContext(ctx: AudioContext): globalThis.AudioContext {
  return (ctx as unknown as { context: globalThis.AudioContext }).context;
}
export function nativeNode(node: AudioNode): globalThis.AudioNode {
  return (node as unknown as { node: globalThis.AudioNode }).node;
}

export class WebStretchVoice implements Voice {
  readonly kind = 'stretch' as const;
  onEnded: (() => void) | null = null;
  private gain: GainNode;
  private stopAt = 0;
  private loaded: AudioBuffer | null = null;

  private constructor(
    private ctx: AudioContext,
    private node: StretchNode,
    out: AudioNode,
  ) {
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(out);
    node.connect(nativeNode(this.gain));
  }

  /** Creates the worklet, or null when it is not available (the deck then falls back). */
  static async create(ctx: AudioContext, out: AudioNode): Promise<WebStretchVoice | null> {
    const factory = await loadStretchFactory();
    if (!factory) return null;
    try {
      const node = await factory(nativeContext(ctx), { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      await node.configure({ blockMs: STRETCH_BLOCK_MS, intervalMs: STRETCH_BLOCK_MS / 4 });
      await node.schedule({ active: false });
      return new WebStretchVoice(ctx, node, out);
    } catch (e) {
      console.warn('[DJ+] worklet de time-stretch refusé', e);
      return null;
    }
  }

  /** Hands the decoded track to the worklet (once per load, transferred, not copied each time). */
  async setBuffer(buffer: AudioBuffer) {
    if (this.loaded === buffer) return;
    this.stopNow();
    await this.node.dropBuffers();
    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c).slice());
    await this.node.addBuffers(channels, channels.map((c) => c.buffer as ArrayBuffer));
    this.loaded = buffer;
  }

  hasBuffer(buffer: AudioBuffer | null) {
    return buffer !== null && this.loaded === buffer;
  }

  private stopNow() {
    const t = this.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setValueAtTime(0, t);
    void this.node.schedule({ active: false, output: t });
  }

  start(offset: number, rate: number, loop: Loop | null, semitones: number): number {
    const at = Math.max(this.ctx.currentTime + STRETCH_LOOKAHEAD, this.stopAt + 0.001);
    void this.node.schedule({
      active: true,
      input: Math.max(0, offset),
      output: at,
      rate,
      semitones,
      loopStart: loop?.start ?? 0,
      loopEnd: loop?.end ?? 0,
    });
    fadeIn(this.gain, at);
    return at;
  }

  stop() {
    const now = this.ctx.currentTime;
    // Changes reach the ears STRETCH_LOOKAHEAD later: fade where the change is heard.
    fadeOut(this.gain, now);
    this.stopAt = now + STRETCH_LOOKAHEAD + FADE;
    void this.node.schedule({ active: false, output: this.stopAt });
  }

  seek(offset: number): number {
    const now = this.ctx.currentTime;
    const at = now + STRETCH_LOOKAHEAD;
    // Dip the gain around the jump so the splice is inaudible.
    const p = this.gain.gain;
    p.cancelScheduledValues(now);
    p.setValueAtTime(p.value, now);
    p.setValueAtTime(p.value, at - FADE);
    p.linearRampToValueAtTime(0, at);
    p.linearRampToValueAtTime(1, at + FADE);
    void this.node.schedule({ input: Math.max(0, offset), output: at });
    return at;
  }

  setRate(rate: number) {
    if (!Number.isFinite(rate) || rate <= 0) return;
    void this.node.schedule({ rate, output: this.ctx.currentTime + STRETCH_LOOKAHEAD });
  }

  setSemitones(semitones: number) {
    void this.node.schedule({ semitones, output: this.ctx.currentTime + STRETCH_LOOKAHEAD });
  }

  setLoop(loop: Loop | null) {
    const on = loop && loop.end > loop.start;
    void this.node.schedule({
      loopStart: on ? loop.start : 0,
      loopEnd: on ? loop.end : 0,
      output: this.ctx.currentTime + STRETCH_LOOKAHEAD,
    });
  }
}
