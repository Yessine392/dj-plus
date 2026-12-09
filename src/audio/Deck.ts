import type {
  AnalyserNode,
  AudioBuffer,
  AudioBufferSourceNode,
  AudioContext,
  AudioNode,
  BiquadFilterNode,
  ConvolverNode,
  DelayNode,
  GainNode,
} from 'react-native-audio-api';
import { computeWaveform, detectBpm, toMono } from './analysis';
import { detectKey, rateToSemitones, transpose } from './key';
import type { TrackAnalysis } from '../sources/persist';

export type DeckId = 'A' | 'B';

export interface TrackInfo {
  id: string;
  title: string;
  artist?: string;
  /** file://, content:// or https:// URI the decoder can read. */
  uri: string;
  source: 'local' | 'soundcloud';
  /** Extra headers needed to fetch the audio (e.g. SoundCloud OAuth). */
  headers?: Record<string, string>;
  artworkUrl?: string;
  /** epoch ms, when added to the library. */
  addedAt?: number;
}

export type EqBand = 'low' | 'mid' | 'high';

/** Gain range of an EQ knob in dB. -26 dB is close to a "kill". */
export const EQ_MIN_DB = -26;
export const EQ_MAX_DB = 6;

/**
 * One turntable: decoded buffer + signal chain
 *   source -> trim -> low shelf -> mid peak -> high shelf -> channel fader -> crossfader gain -> master
 * AudioBufferSourceNodes are single-use, so a new one is created on every play/seek.
 */
export class Deck {
  readonly id: DeckId;
  private ctx: AudioContext;
  private source: AudioBufferSourceNode | null = null;
  private trim: GainNode;
  private eq: Record<EqBand, BiquadFilterNode>;
  private fader: GainNode;
  private filter: BiquadFilterNode;
  private delay: DelayNode;
  private echoFeedback: GainNode;
  private echoWet: GainNode;
  private reverb: ConvolverNode;
  private reverbWet: GainNode;
  /** Post-fader tap used by the level meter. */
  readonly meter: AnalyserNode;
  /** Controlled by the mixer's crossfader. */
  readonly xfade: GainNode;

  buffer: AudioBuffer | null = null;
  track: TrackInfo | null = null;
  waveform: Float32Array = new Float32Array(0);
  /** High resolution peaks (DETAIL_RATE bins per second) for the zoomed waveform. */
  detail: Float32Array = new Float32Array(0);
  bpm = 0;
  firstBeat = 0;
  /** Camelot key of the original recording, null if unknown. */
  key: string | null = null;
  cuePoint = 0;
  rate = 1;
  keyLock = true;
  /** 4 hot cue slots (seconds), null = empty. */
  hotCues: (number | null)[] = [null, null, null, null];
  /** Active loop in track seconds, or null. */
  loop: { start: number; end: number; beats: number } | null = null;
  /** -1 (low-pass) .. 0 (off) .. 1 (high-pass). */
  filterAmount = 0;
  echoAmount = 0;
  /** Echo time as a fraction of a beat. */
  echoBeats = 0.5;
  reverbAmount = 0;

  private playing = false;
  /** Track position (s) at the moment `startedAt` was recorded. */
  private anchorPos = 0;
  /** ctx.currentTime when playback (re)started or the rate last changed. */
  private startedAt = 0;
  private loadToken = 0;
  /** Temporary pitch bend (nudge) multiplier on top of `rate`. */
  private bend = 1;
  private taps: number[] = [];

  constructor(id: DeckId, ctx: AudioContext, output: AudioNode) {
    this.id = id;
    this.ctx = ctx;
    this.trim = ctx.createGain();
    const low = ctx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.value = 250;
    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.value = 1000;
    mid.Q.value = 0.8;
    const high = ctx.createBiquadFilter();
    high.type = 'highshelf';
    high.frequency.value = 4000;
    this.eq = { low, mid, high };
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'allpass';
    this.filter.Q.value = 0.9;
    this.fader = ctx.createGain();
    this.xfade = ctx.createGain();

    // Beat-synced echo: send -> delay <-> feedback, delay -> wet.
    this.delay = ctx.createDelay(4);
    this.echoFeedback = ctx.createGain();
    this.echoFeedback.gain.value = 0;
    this.echoWet = ctx.createGain();
    this.echoWet.gain.value = 0;
    this.delay.connect(this.echoFeedback);
    this.echoFeedback.connect(this.delay);
    this.delay.connect(this.echoWet);

    // Reverb: convolution with a generated decaying-noise impulse.
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = makeImpulse(ctx, 2.6);
    this.reverbWet = ctx.createGain();
    this.reverbWet.gain.value = 0;
    this.reverb.connect(this.reverbWet);

    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 1024;

    this.trim.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(this.filter);
    this.filter.connect(this.fader);
    this.filter.connect(this.delay);
    this.filter.connect(this.reverb);
    this.echoWet.connect(this.fader);
    this.reverbWet.connect(this.fader);
    // The analyser sits in series (fader -> meter -> crossfader gain) so the browser keeps pulling it.
    this.fader.connect(this.meter);
    this.meter.connect(this.xfade);
    this.xfade.connect(output);
  }

  get isPlaying() {
    return this.playing;
  }

  get duration() {
    return this.buffer?.duration ?? 0;
  }

  /** Current position in track seconds. */
  get position(): number {
    if (!this.playing) return this.anchorPos;
    let pos = this.anchorPos + (this.ctx.currentTime - this.startedAt) * this.rate * this.bend;
    const l = this.loop;
    if (l && this.anchorPos < l.end + 0.01 && pos >= l.end) {
      pos = l.start + ((pos - l.start) % (l.end - l.start));
    }
    return Math.min(pos, this.duration);
  }

  /** Effective tempo after the pitch fader. */
  get currentBpm() {
    return this.bpm * this.rate;
  }

  /** Key as heard: without key lock, changing the tempo also transposes. */
  get currentKey(): string | null {
    if (!this.key) return null;
    return this.keyLock ? this.key : transpose(this.key, rateToSemitones(this.rate));
  }

  /** Seconds left before the end of the track. */
  get remaining() {
    return Math.max(0, this.duration - this.position);
  }

  /** Analysis results, for the library cache. */
  get analysis(): TrackAnalysis {
    return { bpm: this.bpm, firstBeat: this.firstBeat, key: this.key, duration: this.duration };
  }

  async load(track: TrackInfo, cached?: TrackAnalysis | null): Promise<void> {
    const token = ++this.loadToken;
    this.stopSource();
    this.playing = false;
    this.anchorPos = 0;
    this.loop = null;
    this.hotCues = [null, null, null, null];
    const buffer = await this.ctx.decodeAudioData(
      track.uri,
      track.headers ? { headers: track.headers } : undefined,
    );
    if (token !== this.loadToken) return; // a newer load won

    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    const mono = toMono(channels);
    this.waveform = computeWaveform(mono, 800);
    this.detail = computeWaveform(mono, Math.max(1, Math.round(buffer.duration * DETAIL_RATE)));
    const a = cached ?? analyseSamples(mono, buffer.sampleRate);

    this.buffer = buffer;
    this.track = track;
    this.bpm = a.bpm;
    this.firstBeat = a.firstBeat;
    this.key = a.key;
    this.taps = [];
    const firstBeat = a.firstBeat;
    this.cuePoint = firstBeat;
    this.anchorPos = firstBeat;
    this.updateEchoTime();
  }

  play() {
    if (!this.buffer || this.playing) return;
    if (this.anchorPos >= this.duration) this.anchorPos = 0;
    const src = this.ctx.createBufferSource({ pitchCorrection: this.keyLock });
    src.buffer = this.buffer;
    src.playbackRate.value = this.rate * this.bend;
    if (this.loop) {
      src.loop = true;
      src.loopStart = this.loop.start;
      src.loopEnd = this.loop.end;
    }
    src.connect(this.trim);
    src.onended = () => {
      if (this.source === src && this.playing && this.position >= this.duration - 0.05) {
        this.playing = false;
        this.anchorPos = this.duration;
        this.source = null;
      }
    };
    src.start(0, this.anchorPos);
    this.source = src;
    this.startedAt = this.ctx.currentTime;
    this.playing = true;
  }

  pause() {
    if (!this.playing) return;
    this.anchorPos = this.position;
    this.playing = false;
    this.stopSource();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(seconds: number) {
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.anchorPos = Math.max(0, Math.min(seconds, this.duration));
    if (wasPlaying) this.play();
  }

  /**
   * CDJ-style cue: when paused, sets the cue point here (snapped to the beat grid);
   * when playing, jumps back to the cue point and stops.
   */
  cue() {
    if (!this.buffer) return;
    if (this.playing) {
      this.pause();
      this.anchorPos = this.cuePoint;
    } else if (Math.abs(this.anchorPos - this.cuePoint) < 0.01) {
      // already sitting on the cue: nothing to do
    } else {
      this.cuePoint = this.snapToBeat(this.anchorPos);
      this.anchorPos = this.cuePoint;
    }
  }

  snapToBeat(t: number): number {
    if (this.bpm <= 0) return t;
    const beat = 60 / this.bpm;
    return Math.max(0, this.firstBeat + Math.round((t - this.firstBeat) / beat) * beat);
  }

  setRate(rate: number) {
    // Re-anchor so the position stays continuous across the rate change.
    this.anchorPos = this.position;
    this.startedAt = this.ctx.currentTime;
    this.rate = rate;
    if (this.source) this.source.playbackRate.value = rate * this.bend;
    this.updateEchoTime();
  }

  /**
   * Pitch bend while a nudge button is held: -1 slows down, +1 speeds up, 0 releases.
   * Used to fix the phase by ear without touching the tempo fader.
   */
  nudge(dir: -1 | 0 | 1) {
    this.anchorPos = this.position;
    this.startedAt = this.ctx.currentTime;
    this.bend = 1 + dir * 0.04;
    if (this.source) this.source.playbackRate.value = this.rate * this.bend;
  }

  /** Corrects the detected tempo (e.g. x2 / ÷2 when detection picked the wrong octave). */
  setBpm(bpm: number) {
    if (!this.buffer || bpm <= 0) return;
    this.bpm = Math.round(bpm * 10) / 10;
    this.firstBeat = this.firstBeat % (60 / this.bpm);
    this.updateEchoTime();
  }

  /**
   * Tap tempo: tap on the beat 4+ times. Sets the BPM from the average interval
   * and anchors the beat grid on the last tap.
   */
  tap(): boolean {
    if (!this.buffer) return false;
    const now = Date.now();
    if (this.taps.length && now - this.taps[this.taps.length - 1] > 2000) this.taps = [];
    this.taps.push(now);
    if (this.taps.length > 8) this.taps.shift();
    if (this.taps.length < 4) return false;
    const intervals = this.taps.slice(1).map((t, i) => t - this.taps[i]);
    const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    const heardBpm = 60000 / avg;
    this.bpm = Math.round((heardBpm / this.rate) * 10) / 10;
    const beat = 60 / this.bpm;
    this.firstBeat = ((this.position % beat) + beat) % beat;
    this.updateEchoTime();
    return true;
  }

  /** Echo wet/feedback amount, 0..1. */
  setEcho(amount: number) {
    this.echoAmount = amount;
    this.echoWet.gain.value = amount * 0.7;
    this.echoFeedback.gain.value = amount > 0.01 ? 0.3 + amount * 0.35 : 0;
  }

  setEchoBeats(beats: number) {
    this.echoBeats = beats;
    this.updateEchoTime();
  }

  setReverb(amount: number) {
    this.reverbAmount = amount;
    this.reverbWet.gain.value = amount * 0.9;
  }

  private updateEchoTime() {
    const bpm = this.currentBpm > 0 ? this.currentBpm : 120;
    this.delay.delayTime.value = Math.min(3.9, (60 / bpm) * this.echoBeats);
  }

  /** Peak level 0..1 after the channel fader, for the meter. */
  private meterBuf = new Float32Array(1024);
  level(): number {
    this.meter.getFloatTimeDomainData(this.meterBuf);
    let peak = 0;
    for (let i = 0; i < this.meterBuf.length; i++) {
      const v = Math.abs(this.meterBuf[i]);
      if (v > peak) peak = v;
    }
    // Fast attack, slow release, like a hardware meter.
    this.meterHold = Math.max(peak, this.meterHold * 0.85);
    return Math.min(1, this.meterHold);
  }
  private meterHold = 0;

  /** Beat-matches this deck to `master`: tempo, then phase. */
  syncTo(master: Deck) {
    if (this.bpm <= 0 || master.bpm <= 0) return;
    let target = master.currentBpm;
    // Allow half/double-time matching (e.g. 87 vs 174).
    while (target / this.bpm > 1.5) target /= 2;
    while (target / this.bpm < 0.67) target *= 2;
    this.setRate(target / this.bpm);
    if (this.playing && master.isPlaying) {
      const mPhase = master.beatPhase();
      const myPhase = this.beatPhase();
      let diff = mPhase - myPhase;
      if (diff > 0.5) diff -= 1;
      if (diff < -0.5) diff += 1;
      this.seek(this.position + diff * (60 / this.bpm));
    }
  }

  /** Position inside the current beat, 0..1. */
  beatPhase(): number {
    if (this.bpm <= 0) return 0;
    const beat = 60 / this.bpm;
    const p = ((this.position - this.firstBeat) / beat) % 1;
    return p < 0 ? p + 1 : p;
  }

  /** Hot cue: sets the slot if empty, otherwise jumps there (and keeps playing). */
  hotCue(slot: number) {
    if (!this.buffer) return;
    const at = this.hotCues[slot];
    if (at === null) {
      this.hotCues[slot] = this.playing ? this.position : this.snapToBeat(this.position);
    } else {
      this.exitLoop();
      this.seek(at);
    }
  }

  clearHotCue(slot: number) {
    this.hotCues[slot] = null;
  }

  /** Beat-synced loop of `beats` beats starting at the nearest beat. Same length again = exit. */
  toggleLoop(beats: number) {
    if (!this.buffer || this.bpm <= 0) return;
    if (this.loop && this.loop.beats === beats) {
      this.exitLoop();
      return;
    }
    const beat = 60 / this.bpm;
    const pos = this.position;
    const start = this.loop ? this.loop.start : this.firstBeat + Math.floor((pos - this.firstBeat) / beat + 0.001) * beat;
    const end = Math.min(this.duration, start + beats * beat);
    this.loop = { start: Math.max(0, start), end, beats };
    if (this.source) {
      // Re-anchor at the current (possibly wrapped) position before changing the loop.
      this.anchorPos = this.position;
      this.startedAt = this.ctx.currentTime;
      if (this.anchorPos >= end) {
        this.seek(this.loop.start);
        return;
      }
      this.source.loop = true;
      this.source.loopStart = this.loop.start;
      this.source.loopEnd = end;
    }
  }

  exitLoop() {
    if (!this.loop) return;
    this.anchorPos = this.position;
    this.startedAt = this.ctx.currentTime;
    this.loop = null;
    if (this.source) this.source.loop = false;
  }

  /** One-knob DJ filter: left = low-pass, right = high-pass, centre = off. */
  setFilter(x: number) {
    this.filterAmount = x;
    const f = this.filter;
    if (Math.abs(x) < 0.03) {
      f.type = 'allpass';
      return;
    }
    if (x < 0) {
      f.type = 'lowpass';
      f.frequency.value = 20000 * Math.pow(100 / 20000, -x);
    } else {
      f.type = 'highpass';
      f.frequency.value = 20 * Math.pow(8000 / 20, x);
    }
  }

  setEq(band: EqBand, db: number) {
    this.eq[band].gain.value = Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, db));
  }

  setTrim(gain: number) {
    this.trim.gain.value = gain;
  }

  setVolume(v: number) {
    // Squared for a more natural fader feel.
    this.fader.gain.value = v * v;
  }

  setKeyLock(on: boolean) {
    this.keyLock = on;
    if (this.playing) {
      // pitchCorrection is fixed at creation, so rebuild the source.
      this.pause();
      this.play();
    }
  }

  private stopSource() {
    if (this.source) {
      this.source.onended = null;
      try {
        this.source.stop();
      } catch {
        // already stopped
      }
      this.source.disconnect();
      this.source = null;
    }
  }
}

export const DETAIL_RATE = 100;

/** BPM, beat grid and key of a decoded track. */
export function analyseSamples(mono: Float32Array, sampleRate: number): TrackAnalysis {
  const { bpm, firstBeat } = detectBpm(mono, sampleRate);
  const { key } = detectKey(mono, sampleRate);
  return { bpm, firstBeat, key, duration: mono.length / sampleRate };
}

function makeImpulse(ctx: AudioContext, seconds: number) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  let seed = 12345;
  for (let c = 0; c < 2; c++) {
    // Filled separately then copied: native buffers may hand out copies of channel data.
    const d = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      seed = (seed * 16807) % 2147483647;
      const noise = (seed / 2147483647) * 2 - 1;
      d[i] = noise * Math.pow(1 - i / len, 3);
    }
    buf.copyToChannel(d, c);
  }
  return buf;
}
