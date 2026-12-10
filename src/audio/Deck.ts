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
  OscillatorNode,
} from 'react-native-audio-api';
import { autoGainDb, computeBands, computeWaveform, detectBpm, poolBands, toMono, type Bands } from './analysis';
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
  /** Trans (beat gate): gain modulated by a square LFO locked to the beat. */
  private gate: GainNode;
  private gateDepth: GainNode;
  private gateOsc: OscillatorNode | null = null;
  /** Flanger: short modulated delay with feedback. */
  private flangerDelay: DelayNode;
  private flangerFb: GainNode;
  private flangerWet: GainNode;
  private flangerLfoDepth: GainNode;
  private flangerOsc: OscillatorNode | null = null;
  /** Post-fader tap used by the level meter. */
  readonly meter: AnalyserNode;
  /** Controlled by the mixer's crossfader. */
  readonly xfade: GainNode;

  buffer: AudioBuffer | null = null;
  track: TrackInfo | null = null;
  waveform: Float32Array = new Float32Array(0);
  /** High resolution peaks (DETAIL_RATE bins per second) for the zoomed waveform. */
  detail: Float32Array = new Float32Array(0);
  /** 3-band peaks for the coloured waveforms (detail at DETAIL_RATE, overview 800 bins). */
  bands: Bands | null = null;
  overviewBands: Bands | null = null;
  /** Loudness-matching gain computed at load (dB). */
  autoGainDb = 0;
  autoGain = true;
  /** User trim on top of auto-gain (dB). */
  trimDb = 0;
  /** Hot cue jumps and loops land in phase with the beat grid. */
  quantize = true;
  /** True while the vinyl brake winds the deck down. */
  braking = false;
  bpm = 0;
  firstBeat = 0;
  /** Camelot key of the original recording, null if unknown. */
  key: string | null = null;
  cuePoint = 0;
  rate = 1;
  keyLock = true;
  /** 4 hot cue slots (seconds), null = empty. */
  hotCues: (number | null)[] = Array(HOT_CUES).fill(null);
  /** Active loop in track seconds, or null. */
  loop: { start: number; end: number; beats: number } | null = null;
  /** -1 (low-pass) .. 0 (off) .. 1 (high-pass). */
  filterAmount = 0;
  echoAmount = 0;
  /** Echo time as a fraction of a beat. */
  echoBeats = 0.5;
  reverbAmount = 0;
  flangerAmount = 0;
  transAmount = 0;
  /** Momentary loop roll in progress (the track keeps running underneath). */
  rolling: number | null = null;
  private slip: { pos: number; t: number; rate: number } | null = null;

  private playing = false;
  /** Track position (s) at the moment `startedAt` was recorded. */
  private anchorPos = 0;
  /** ctx.currentTime when playback (re)started or the rate last changed. */
  private startedAt = 0;
  private loadToken = 0;
  /** Temporary pitch bend (nudge) multiplier on top of `rate`. */
  private bend = 1;
  private taps: number[] = [];
  private startedOnce = false;
  /** Brake / spinback in progress: position follows a linear rate ramp (dir -1 = backwards). */
  private brakeState: { t0: number; p0: number; r0: number; T: number; dir: 1 | -1 } | null = null;
  private brakeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Called the first time a freshly loaded track starts playing (set history). */
  static onFirstPlay: ((deck: Deck) => void) | null = null;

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

    this.gate = ctx.createGain();
    this.gateDepth = ctx.createGain();
    this.gateDepth.gain.value = 0;
    this.gateDepth.connect(this.gate.gain);

    this.flangerDelay = ctx.createDelay(0.05);
    this.flangerDelay.delayTime.value = 0.004;
    this.flangerFb = ctx.createGain();
    this.flangerFb.gain.value = 0;
    this.flangerWet = ctx.createGain();
    this.flangerWet.gain.value = 0;
    this.flangerLfoDepth = ctx.createGain();
    this.flangerLfoDepth.gain.value = 0.003;
    this.flangerLfoDepth.connect(this.flangerDelay.delayTime);
    this.flangerDelay.connect(this.flangerFb);
    this.flangerFb.connect(this.flangerDelay);
    this.flangerDelay.connect(this.flangerWet);

    this.meter = ctx.createAnalyser();
    this.meter.fftSize = 1024;

    this.trim.connect(low);
    low.connect(mid);
    mid.connect(high);
    high.connect(this.filter);
    this.filter.connect(this.gate);
    this.gate.connect(this.fader);
    this.gate.connect(this.delay);
    this.gate.connect(this.reverb);
    this.gate.connect(this.flangerDelay);
    this.flangerWet.connect(this.fader);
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
    const b = this.brakeState;
    if (b) {
      const dt = Math.min(b.T, this.ctx.currentTime - b.t0);
      return Math.max(0, Math.min(this.duration, b.p0 + b.dir * b.r0 * (dt - (dt * dt) / (2 * b.T))));
    }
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
    return {
      bpm: this.bpm,
      firstBeat: this.firstBeat,
      key: this.key,
      duration: this.duration,
      cuePoint: this.cuePoint,
      hotCues: this.hotCues.some((c) => c !== null) ? [...this.hotCues] : undefined,
    };
  }

  async load(track: TrackInfo, cached?: TrackAnalysis | null): Promise<void> {
    const token = ++this.loadToken;
    this.cancelBrake();
    if (this.playing) this.anchorPos = this.position;
    this.stopSource();
    this.playing = false;
    const buffer = await this.ctx.decodeAudioData(
      track.uri,
      track.headers ? { headers: track.headers } : undefined,
    );
    if (token !== this.loadToken) return; // a newer load won
    // Only now: if the file can't be read, the current track keeps its
    // position, loop and hot cues (which would otherwise be saved as erased).
    this.anchorPos = 0;
    this.loop = null;
    this.hotCues = Array(HOT_CUES).fill(null);

    const channels: Float32Array[] = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
    const mono = toMono(channels);
    this.waveform = computeWaveform(mono, 800);
    this.detail = computeWaveform(mono, Math.max(1, Math.round(buffer.duration * DETAIL_RATE)));
    const bands = computeBands(mono, buffer.sampleRate, DETAIL_RATE);
    const gain = autoGainDb(mono, buffer.sampleRate);
    const a = cached ?? analyseSamples(mono, buffer.sampleRate);

    this.buffer = buffer;
    this.track = track;
    this.bpm = a.bpm;
    this.firstBeat = a.firstBeat;
    this.key = a.key;
    this.taps = [];
    this.startedOnce = false;
    this.bands = bands;
    this.overviewBands = poolBands(bands, 800);
    this.autoGainDb = gain;
    this.applyGain();
    const firstBeat = a.firstBeat;
    // Markers saved from a previous set come back with the track.
    this.cuePoint = a.cuePoint ?? firstBeat;
    this.anchorPos = this.cuePoint;
    if (a.hotCues) this.hotCues = Array.from({ length: HOT_CUES }, (_, i) => a.hotCues?.[i] ?? null);
    this.updateEchoTime();
  }

  play() {
    if (this.brakeState) this.finishBrake();
    if (!this.buffer || this.playing) return;
    if (!this.startedOnce) {
      this.startedOnce = true;
      Deck.onFirstPlay?.(this);
    }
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
    if (this.transAmount > 0.01) this.restartGate();
  }

  pause() {
    if (this.brakeState) {
      this.finishBrake();
      return;
    }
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
    if (this.brakeState) this.finishBrake();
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
    this.restartGate();
  }

  setReverb(amount: number) {
    this.reverbAmount = amount;
    this.reverbWet.gain.value = amount * 0.9;
  }

  private updateEchoTime() {
    const bpm = this.currentBpm > 0 ? this.currentBpm : 120;
    this.delay.delayTime.value = Math.min(3.9, (60 / bpm) * this.echoBeats);
    // Beat FX follow the tempo too.
    if (this.gateOsc) this.gateOsc.frequency.value = bpm / 60 / this.echoBeats;
    if (this.flangerOsc) this.flangerOsc.frequency.value = bpm / 60 / 8; // one sweep every 2 bars
  }

  /** Flanger amount 0..1 (jet sweep over 2 bars). */
  setFlanger(amount: number) {
    this.flangerAmount = amount;
    if (amount > 0.01 && !this.flangerOsc) {
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.connect(this.flangerLfoDepth);
      o.start();
      this.flangerOsc = o;
      this.updateEchoTime();
    }
    this.flangerWet.gain.value = amount * 0.8;
    this.flangerFb.gain.value = amount * 0.7;
  }

  /**
   * Trans (beat gate) amount 0..1: chops the sound on and off every `echoBeats`
   * beats, phase-locked to the beat grid (open on the beat).
   */
  setTrans(amount: number) {
    const was = this.transAmount > 0.01;
    this.transAmount = amount;
    this.gateDepth.gain.value = amount / 2;
    this.gate.gain.value = 1 - amount / 2;
    if (amount > 0.01 && !was) this.restartGate();
    if (amount <= 0.01) {
      this.stopGate();
      this.gate.gain.value = 1;
    }
  }

  private stopGate() {
    if (!this.gateOsc) return;
    try {
      this.gateOsc.stop();
    } catch {
      // not started
    }
    this.gateOsc.disconnect();
    this.gateOsc = null;
  }

  /** (Re)starts the gate LFO on the next beat so the chops land on the grid. */
  private restartGate() {
    this.stopGate();
    if (this.transAmount <= 0.01) return;
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.connect(this.gateDepth);
    const bpm = this.currentBpm > 0 ? this.currentBpm : 120;
    o.frequency.value = bpm / 60 / this.echoBeats;
    let when = this.ctx.currentTime;
    if (this.playing && this.bpm > 0) {
      const toNext = (1 - this.beatPhase()) * (60 / this.bpm) / (this.rate * this.bend);
      when += toNext % (60 / bpm);
    }
    o.start(when);
    this.gateOsc = o;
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
      this.hotCues[slot] = this.playing && !this.quantize ? this.position : this.snapToBeat(this.position);
    } else {
      this.exitLoop();
      this.seek(this.quantize && this.playing ? this.inPhase(at) : at);
    }
  }

  /**
   * Quantized jump target: keeps the current position inside the beat, so jumping
   * to an on-grid point doesn't throw the mix out of phase.
   */
  private inPhase(target: number): number {
    if (this.bpm <= 0) return target;
    const beat = 60 / this.bpm;
    const onGrid = this.snapToBeat(target);
    if (Math.abs(onGrid - target) > 0.03) return target; // not a grid point: jump as is
    return onGrid + this.beatPhase() * beat;
  }

  /** Jumps forward/back by whole beats (moves an active loop with it). */
  beatJump(beats: number) {
    if (!this.buffer || this.bpm <= 0) return;
    const d = beats * (60 / this.bpm);
    if (this.loop) {
      const l = this.loop;
      if (l.start + d < 0 || l.end + d > this.duration) return;
      const wasPlaying = this.playing;
      if (wasPlaying) this.pause();
      const pos = this.anchorPos;
      this.loop = { start: l.start + d, end: l.end + d, beats: l.beats };
      this.anchorPos = Math.max(0, pos + d);
      if (wasPlaying) this.play();
      return;
    }
    this.seek(Math.max(0, Math.min(this.duration - 0.05, this.position + d)));
  }

  /** Halves (factor 0.5) or doubles (2) the active loop, keeping its start. */
  resizeLoop(factor: number) {
    const l = this.loop;
    if (!l || this.bpm <= 0) return;
    const beats = Math.max(1 / 8, Math.min(64, l.beats * factor));
    const end = Math.min(this.duration, l.start + beats * (60 / this.bpm));
    this.anchorPos = this.position;
    this.startedAt = this.ctx.currentTime;
    this.loop = { start: l.start, end, beats };
    if (this.source) {
      if (this.anchorPos >= end) {
        this.seek(l.start + ((this.anchorPos - l.start) % (end - l.start)));
        return;
      }
      this.source.loopEnd = end;
    }
  }

  /**
   * Vinyl brake: the record slows to a stop over `seconds` (pitch drops with it),
   * then the deck is paused where it stopped.
   */
  brake(seconds = 1.2) {
    if (!this.playing || this.brakeState || !this.buffer) return;
    const p0 = this.position;
    const r0 = this.rate * this.bend;
    this.stopSource();
    this.exitLoopSilently();
    // Key lock would keep the pitch: a brake needs a plain (vinyl-like) source.
    const src = this.ctx.createBufferSource({ pitchCorrection: false });
    src.buffer = this.buffer;
    src.connect(this.trim);
    const t0 = this.ctx.currentTime;
    src.playbackRate.setValueAtTime(r0, t0);
    src.playbackRate.linearRampToValueAtTime(0.001, t0 + seconds);
    src.start(0, p0);
    this.source = src;
    this.braking = true;
    this.brakeState = { t0, p0, r0, T: seconds, dir: 1 };
    this.brakeTimer = setTimeout(() => this.finishBrake(), seconds * 1000);
  }

  /**
   * Spinback: the DJ throws the record backwards; it spins back fast and stops.
   * Plays a reversed copy of the last few seconds with a decaying rate.
   */
  spinback(seconds = 1.1) {
    if (!this.playing || this.brakeState || !this.buffer) return;
    const p0 = this.position;
    const r0 = 3;
    const back = Math.min(p0, (r0 * seconds) / 2 + 0.2);
    if (back < 0.3) return this.brake();
    const sr = this.buffer.sampleRate;
    const len = Math.floor(back * sr);
    const end = Math.floor(p0 * sr);
    const rev = this.ctx.createBuffer(this.buffer.numberOfChannels, len, sr);
    for (let c = 0; c < this.buffer.numberOfChannels; c++) {
      const src = this.buffer.getChannelData(c);
      const out = new Float32Array(len);
      for (let i = 0; i < len; i++) out[i] = src[end - 1 - i] ?? 0;
      rev.copyToChannel(out, c);
    }
    this.stopSource();
    this.exitLoopSilently();
    const node = this.ctx.createBufferSource({ pitchCorrection: false });
    node.buffer = rev;
    node.connect(this.trim);
    const t0 = this.ctx.currentTime;
    node.playbackRate.setValueAtTime(r0, t0);
    node.playbackRate.linearRampToValueAtTime(0.001, t0 + seconds);
    node.start(0, 0);
    this.source = node;
    this.braking = true;
    this.brakeState = { t0, p0, r0, T: seconds, dir: -1 };
    this.brakeTimer = setTimeout(() => this.finishBrake(), seconds * 1000);
  }

  /**
   * Loop roll: while held, loops `beats` beats from the current grid division;
   * on release the track jumps to where it would have been (slip), so the mix stays on time.
   */
  rollStart(beats: number) {
    if (!this.buffer || this.bpm <= 0 || !this.playing) return;
    if (this.loop) this.exitLoop();
    const pos = this.position;
    this.slip = { pos, t: this.ctx.currentTime, rate: this.rate * this.bend };
    const len = beats * (60 / this.bpm);
    const start = Math.max(0, this.firstBeat + Math.floor((pos - this.firstBeat) / len + 1e-4) * len);
    const end = Math.min(this.duration, start + len);
    this.anchorPos = pos;
    this.startedAt = this.ctx.currentTime;
    this.loop = { start, end, beats };
    this.rolling = beats;
    if (this.source) {
      this.source.loop = true;
      this.source.loopStart = start;
      this.source.loopEnd = end;
    }
  }

  rollEnd() {
    const sl = this.slip;
    this.slip = null;
    this.rolling = null;
    if (!sl) return;
    const target = sl.pos + (this.ctx.currentTime - sl.t) * sl.rate;
    this.loop = null;
    if (this.source) this.source.loop = false;
    this.seek(Math.min(this.duration - 0.01, target));
  }

  private finishBrake() {
    const b = this.brakeState;
    if (!b) return;
    const pos = this.position;
    this.cancelBrake();
    this.stopSource();
    this.playing = false;
    this.anchorPos = pos;
  }

  private cancelBrake() {
    if (this.brakeTimer) clearTimeout(this.brakeTimer);
    this.brakeTimer = null;
    this.brakeState = null;
    this.braking = false;
  }

  private exitLoopSilently() {
    this.loop = null;
  }

  /** User trim in dB, added to the automatic loudness gain. */
  setTrimDb(db: number) {
    this.trimDb = db;
    this.applyGain();
  }

  setAutoGain(on: boolean) {
    this.autoGain = on;
    this.applyGain();
  }

  private applyGain() {
    const db = this.trimDb + (this.autoGain ? this.autoGainDb : 0);
    this.trim.gain.value = Math.pow(10, db / 20);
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

  /** Current EQ gains (dB), channel fader (0..1) and tempo-fader range, for the UI and MIDI. */
  eqDb: Record<EqBand, number> = { low: 0, mid: 0, high: 0 };
  volume = 1;
  tempoRange = 0.08;

  setEq(band: EqBand, db: number) {
    const v = Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, db));
    this.eqDb = { ...this.eqDb, [band]: v };
    this.eq[band].gain.value = v;
  }

  setVolume(v: number) {
    this.volume = v;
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
export const HOT_CUES = 8;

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
