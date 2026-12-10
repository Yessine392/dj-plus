import { Platform } from 'react-native';
import { AudioContext } from 'react-native-audio-api';
import type { GainNode } from 'react-native-audio-api';
import { crossfadeGains } from './analysis';
import { Deck, DeckId } from './Deck';
import { Sampler } from './sampler';

/** Owns the audio context, both decks and the master section. */
class MixerEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private decks: Partial<Record<DeckId, Deck>> = {};
  private crossfader = 0;
  private _sampler: Sampler | null = null;
  masterVolume = 1;

  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.decks.A = new Deck('A', this.ctx, this.master);
      this.decks.B = new Deck('B', this.ctx, this.master);
      this._sampler = new Sampler(this.ctx, this.master);
      this.master.gain.value = this.masterVolume;
      this.setCrossfader(this.crossfader);
    }
    return this.ctx;
  }

  /** True once the audio context exists (first user gesture), without creating it. */
  get started() {
    return this.ctx !== null;
  }

  deck(id: DeckId): Deck {
    this.ensure();
    return this.decks[id]!;
  }

  get sampler(): Sampler {
    this.ensure();
    return this._sampler!;
  }

  /** Decodes a file without loading it on a deck (background library analysis). */
  async decode(uri: string, headers?: Record<string, string>) {
    const ctx = this.ensure();
    return ctx.decodeAudioData(uri, headers ? { headers } : undefined);
  }

  other(id: DeckId): Deck {
    return this.deck(id === 'A' ? 'B' : 'A');
  }

  async resume() {
    const ctx = this.ensure();
    if (ctx.state !== 'running') await ctx.resume();
  }

  setCrossfader(x: number) {
    this.crossfader = x;
    if (!this.ctx) return;
    const { a, b } = crossfadeGains(x);
    this.decks.A!.xfade.gain.value = a;
    this.decks.B!.xfade.gain.value = b;
  }

  /** Mix recording: web only (MediaRecorder on the browser's own audio graph). */
  get canRecord(): boolean {
    return Platform.OS === 'web' && typeof (globalThis as { MediaRecorder?: unknown }).MediaRecorder !== 'undefined';
  }

  private recorder: { rec: MediaRecorder; chunks: Blob[]; started: number } | null = null;

  get isRecording() {
    return this.recorder !== null;
  }

  get recordingSeconds() {
    return this.recorder ? (Date.now() - this.recorder.started) / 1000 : 0;
  }

  startRecording() {
    if (!this.canRecord || this.recorder) return;
    this.ensure();
    // The web build wraps the browser's AudioContext/GainNode: reach the native objects.
    const nativeCtx = (this.ctx as unknown as { context: globalThis.AudioContext }).context;
    const nativeMaster = (this.master as unknown as { node: globalThis.AudioNode }).node;
    const dest = nativeCtx.createMediaStreamDestination();
    nativeMaster.connect(dest);
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(dest.stream, type ? { mimeType: type, audioBitsPerSecond: 256000 } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.start(1000);
    this.recorder = { rec, chunks, started: Date.now() };
  }

  /** Stops and downloads the recording. */
  stopRecording() {
    const r = this.recorder;
    if (!r) return;
    this.recorder = null;
    r.rec.onstop = () => {
      const type = r.rec.mimeType || 'audio/webm';
      const blob = new Blob(r.chunks, { type });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      a.href = url;
      a.download = `mix-djplus-${stamp}.${type.includes('mp4') ? 'm4a' : 'webm'}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
    r.rec.stop();
  }

  setMasterVolume(v: number) {
    this.masterVolume = v;
    this.ensure();
    this.master!.gain.value = v * v;
  }
}

export const engine = new MixerEngine();
