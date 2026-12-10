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

  /**
   * The browser's own AudioContext and master node (web build only): the recorder and
   * the microphone plug into them. Null on phones.
   */
  webGraph(): { ctx: globalThis.AudioContext; master: globalThis.AudioNode } | null {
    if (Platform.OS !== 'web') return null;
    this.ensure();
    // The web build wraps the browser's AudioContext/GainNode: reach the native objects.
    const ctx = (this.ctx as unknown as { context?: globalThis.AudioContext }).context;
    const master = (this.master as unknown as { node?: globalThis.AudioNode }).node;
    return ctx && master ? { ctx, master } : null;
  }

  /** Talkover: lowers the music while the DJ speaks (1 = no ducking). */
  private duck = 1;
  setDuck(level: number) {
    this.duck = level;
    this.applyMaster(0.12);
  }

  private applyMaster(ramp = 0) {
    this.ensure();
    const target = this.masterVolume * this.masterVolume * this.duck;
    const native = (this.master as unknown as { node?: globalThis.GainNode }).node;
    if (ramp && native?.gain && this.ctx) {
      const t = (this.ctx as unknown as { context: globalThis.AudioContext }).context.currentTime;
      native.gain.cancelScheduledValues(t);
      native.gain.setTargetAtTime(target, t, ramp / 3);
    } else this.master!.gain.value = target;
  }

  setMasterVolume(v: number) {
    this.masterVolume = v;
    this.applyMaster();
  }
}

export const engine = new MixerEngine();
