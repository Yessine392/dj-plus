import { AudioContext } from 'react-native-audio-api';
import type { GainNode } from 'react-native-audio-api';
import { crossfadeGains } from './analysis';
import { Deck, DeckId } from './Deck';

/** Owns the audio context, both decks and the master section. */
class MixerEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private decks: Partial<Record<DeckId, Deck>> = {};
  private crossfader = 0;

  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      this.decks.A = new Deck('A', this.ctx, this.master);
      this.decks.B = new Deck('B', this.ctx, this.master);
      this.setCrossfader(this.crossfader);
    }
    return this.ctx;
  }

  deck(id: DeckId): Deck {
    this.ensure();
    return this.decks[id]!;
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

  setMasterVolume(v: number) {
    this.ensure();
    this.master!.gain.value = v;
  }
}

export const engine = new MixerEngine();
