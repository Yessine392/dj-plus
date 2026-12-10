import type {
  AnalyserNode,
  AudioBuffer,
  AudioBufferSourceNode,
  AudioContext,
  AudioNode,
  BiquadFilterNode,
  ChannelSplitterNode,
  ConvolverNode,
  DelayNode,
  GainNode,
  OscillatorNode,
} from 'react-native-audio-api';
import { Platform } from 'react-native';
import { autoGainDb, computeBands, computeWaveform, detectBpm, poolBands, toMono, type Bands } from './analysis';
import { detectKey, rateToSemitones, transpose } from './key';
import type { TrackAnalysis } from '../sources/persist';
import { getStemSeparator, MAX_STEM_SECONDS, STEM_NAMES, stemGains, StemsCancelled, type StemName } from './stems';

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
 *
 * With stems on, the original buffer is replaced by three stem buffers played in sync
 * (instruments L/R, drums+bass packed in one stereo buffer, vocals L/R), each through
 * its own gain into the trim. All stems at 1 add up to the original track.
 */
export class Deck {
  readonly id: DeckId;
  private ctx: AudioContext;
  private source: AudioBufferSourceNode | null = null;
  /** Other stem sources running in sync with `source`. */
  private extraSources: AudioBufferSourceNode[] = [];
  /** What gets played: the original buffer, or the three stem buffers. */
  private layers: { buffer: AudioBuffer; input: AudioNode }[] = [];
  private stemGain: Record<StemName, GainNode>;
  private stemSplit: ChannelSplitterNode;
  private stemJob: { cancelled: boolean } | null = null;
  /** off: original track; computing: separation running; ready: stems playing. */
  stems: 'off' | 'computing' | 'ready' = 'off';
  stemsProgress = 0;
  stemsError: string | null = null;
  stemMuted: Record<StemName, boolean> = { vocals: false, drums: false, bass: false, inst: false };
  stemSolo: StemName | null = null;
  /** Automation level per stem (stem transitions), 0..1. */
  stemLevel: Record<StemName, number> = { vocals: 1, drums: 1, bass: 1, inst: 1 };
  /** Called when the stem state or progress changes (UI refresh). */
  static onStemsChange: ((deck: Deck) => void) | null = null;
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

    // Stem routing (idle until stems are computed): drums+bass arrive packed as the
    // two channels of one buffer, split apart, each mono stem is up-mixed into the trim.
    this.stemGain = {
      vocals: ctx.createGain(),
      drums: ctx.createGain(),
      bass: ctx.createGain(),
      inst: ctx.createGain(),
    };
    this.stemSplit = ctx.createChannelSplitter(2);
    this.stemSplit.connect(this.stemGain.drums, 0);
    this.stemSplit.connect(this.stemGain.bass, 1);
    for (const n of STEM_NAMES) this.stemGain[n].connect(this.trim);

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
    return this.posAt(this.ctx.currentTime);
  }

  /** Where the playhead is (or will be) at context time t while playing. */
  private posAt(t: number): number {
    // Stem sources start a few ms in the future (startedAt > now): hold until then.
    let pos = this.anchorPos + Math.max(0, t - this.startedAt) * this.rate * this.bend;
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
    this.stopSource();
    this.resetStems();
    this.playing = false;
    this.anchorPos = 0;
    this.loop = null;
    this.hotCues = Array(HOT_CUES).fill(null);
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
    const bands = computeBands(mono, buffer.sampleRate, DETAIL_RATE);
    const gain = autoGainDb(mono, buffer.sampleRate);
    const a = cached ?? analyseSamples(mono, buffer.sampleRate);

    this.buffer = buffer;
    this.layers = [{ buffer, input: this.trim }];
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
    // Several stem sources must start on the same sample: schedule them slightly
    // ahead (the web key-lock node is created asynchronously).
    const when = this.layers.length > 1 ? this.ctx.currentTime + this.stemLookahead() : 0;
    this.startSources(when, this.anchorPos);
    this.startedAt = when || this.ctx.currentTime;
    this.playing = true;
    if (this.transAmount > 0.01) this.restartGate();
  }

  /** Creates and starts one source per layer at `offset` (track seconds). */
  private startSources(when: number, offset: number) {
    const nodes = this.layers.map(({ buffer, input }) => {
      const src = this.ctx.createBufferSource({ pitchCorrection: this.keyLock });
      src.buffer = buffer;
      src.playbackRate.value = this.rate * this.bend;
      if (this.loop) {
        src.loop = true;
        src.loopStart = this.loop.start;
        src.loopEnd = this.loop.end;
      }
      src.connect(input);
      return src;
    });
    const src = nodes[0];
    src.onended = () => {
      if (this.source === src && this.playing && this.position >= this.duration - 0.05) {
        this.playing = false;
        this.anchorPos = this.duration;
        this.stopSource();
      }
    };
    for (const n of nodes) n.start(when, offset);
    this.source = src;
    this.extraSources = nodes.slice(1);
  }

  /**
   * How far ahead stem sources are scheduled. Plain web sources started in the same
   * task are sample-locked already; the web key-lock node is built asynchronously and
   * needs real headroom; native gets a couple of render quanta.
   */
  private stemLookahead() {
    if (Platform.OS !== 'web') return 0.02;
    return this.keyLock ? 0.06 : 0;
  }

  /** Runs `fn` on every running source (all stems). */
  private eachSource(fn: (s: AudioBufferSourceNode) => void) {
    if (this.source) fn(this.source);
    for (const s of this.extraSources) fn(s);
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
    this.startedAt = Math.max(this.ctx.currentTime, this.startedAt);
    this.rate = rate;
    this.eachSource((src) => (src.playbackRate.value = rate * this.bend));
    this.updateEchoTime();
  }

  /**
   * Pitch bend while a nudge button is held: -1 slows down, +1 speeds up, 0 releases.
   * Used to fix the phase by ear without touching the tempo fader.
   */
  nudge(dir: -1 | 0 | 1) {
    this.anchorPos = this.position;
    this.startedAt = Math.max(this.ctx.currentTime, this.startedAt);
    this.bend = 1 + dir * 0.04;
    this.eachSource((src) => (src.playbackRate.value = this.rate * this.bend));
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
    this.startedAt = Math.max(this.ctx.currentTime, this.startedAt);
    this.loop = { start: l.start, end, beats };
    if (this.source) {
      if (this.anchorPos >= end) {
        this.seek(l.start + ((this.anchorPos - l.start) % (end - l.start)));
        return;
      }
      this.eachSource((src) => (src.loopEnd = end));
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
    const t0 = this.ctx.currentTime;
    this.startRamped(this.layers, p0, r0, t0, seconds);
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
    const reversed = this.layers.map(({ buffer, input }) => {
      const rev = this.ctx.createBuffer(buffer.numberOfChannels, len, sr);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const src = buffer.getChannelData(c);
        const out = new Float32Array(len);
        for (let i = 0; i < len; i++) out[i] = src[end - 1 - i] ?? 0;
        rev.copyToChannel(out, c);
      }
      return { buffer: rev, input };
    });
    this.stopSource();
    this.exitLoopSilently();
    const t0 = this.ctx.currentTime;
    this.startRamped(reversed, 0, r0, t0, seconds);
    this.braking = true;
    this.brakeState = { t0, p0, r0, T: seconds, dir: -1 };
    this.brakeTimer = setTimeout(() => this.finishBrake(), seconds * 1000);
  }

  /** Plain (no key lock) sources whose rate winds down from r0 to 0 (brake, spinback). */
  private startRamped(layers: { buffer: AudioBuffer; input: AudioNode }[], offset: number, r0: number, t0: number, seconds: number) {
    const nodes = layers.map(({ buffer, input }) => {
      const src = this.ctx.createBufferSource({ pitchCorrection: false });
      src.buffer = buffer;
      src.connect(input);
      src.playbackRate.setValueAtTime(r0, t0);
      src.playbackRate.linearRampToValueAtTime(0.001, t0 + seconds);
      return src;
    });
    for (const n of nodes) n.start(0, offset);
    this.source = nodes[0];
    this.extraSources = nodes.slice(1);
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
    this.startedAt = Math.max(this.ctx.currentTime, this.startedAt);
    this.loop = { start, end, beats };
    this.rolling = beats;
    this.eachSource((src) => {
      src.loop = true;
      src.loopStart = start;
      src.loopEnd = end;
    });
  }

  rollEnd() {
    const sl = this.slip;
    this.slip = null;
    this.rolling = null;
    if (!sl) return;
    const target = sl.pos + (this.ctx.currentTime - sl.t) * sl.rate;
    this.loop = null;
    this.eachSource((src) => (src.loop = false));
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
      this.startedAt = Math.max(this.ctx.currentTime, this.startedAt);
      if (this.anchorPos >= end) {
        this.seek(this.loop.start);
        return;
      }
      const l = this.loop;
      this.eachSource((src) => {
        src.loop = true;
        src.loopStart = l.start;
        src.loopEnd = end;
      });
    }
  }

  exitLoop() {
    if (!this.loop) return;
    this.anchorPos = this.position;
    this.startedAt = Math.max(this.ctx.currentTime, this.startedAt);
    this.loop = null;
    this.eachSource((src) => (src.loop = false));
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

  private stopSource(when?: number) {
    this.eachSource((src) => {
      src.onended = null;
      try {
        src.stop(when);
      } catch {
        // already stopped
      }
      // Disconnecting now would cut a scheduled stop short: let it end on its own.
      if (when === undefined) src.disconnect();
    });
    this.source = null;
    this.extraSources = [];
  }

  // ---- Stems ----

  /**
   * Separates the loaded track into vocals / drums / bass / instruments, then
   * switches playback to the stems without a gap (same position, same tempo).
   */
  async enableStems(): Promise<void> {
    const buffer = this.buffer;
    if (!buffer || this.stems !== 'off') return;
    if (buffer.duration > MAX_STEM_SECONDS) {
      this.stemsError = `Morceau trop long pour les stems (max ${MAX_STEM_SECONDS / 60} min)`;
      Deck.onStemsChange?.(this);
      return;
    }
    const token = this.loadToken;
    const job = { cancelled: false };
    this.stemJob = job;
    this.stems = 'computing';
    this.stemsProgress = 0;
    this.stemsError = null;
    Deck.onStemsChange?.(this);
    let lastReport = 0;
    try {
      const ch: Float32Array[] = [];
      for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) ch.push(buffer.getChannelData(c));
      const st = await getStemSeparator().separate(ch, buffer.sampleRate, {
        signal: job,
        onProgress: (p) => {
          this.stemsProgress = p;
          if (p - lastReport >= 0.02) {
            lastReport = p;
            Deck.onStemsChange?.(this);
          }
        },
      });
      if (job.cancelled || token !== this.loadToken) throw new StemsCancelled();
      const pair = (a: Float32Array<ArrayBuffer>, b: Float32Array<ArrayBuffer>) => {
        const out = this.ctx.createBuffer(2, st.length, st.sampleRate);
        out.copyToChannel(a, 0);
        out.copyToChannel(b, 1);
        return out;
      };
      const inst = pair(st.inst[0], st.inst[1]);
      const layers = [
        { buffer: inst, input: this.stemGain.inst as AudioNode },
        { buffer: pair(st.drums, st.bass), input: this.stemSplit as AudioNode },
        { buffer: pair(st.vocals[0], st.vocals[1]), input: this.stemGain.vocals as AudioNode },
      ];
      this.applyStemGains(0);
      this.swapLayers(layers);
      // The original buffer is no longer needed: the stems add up to it.
      this.buffer = inst;
      this.stems = 'ready';
      this.stemsProgress = 1;
    } catch (e) {
      if (token === this.loadToken) {
        this.stems = 'off';
        this.stemsError = e instanceof StemsCancelled ? null : e instanceof Error ? e.message : String(e);
      }
    } finally {
      if (this.stemJob === job) this.stemJob = null;
      Deck.onStemsChange?.(this);
    }
  }

  /** Stops a separation in progress. */
  cancelStems() {
    if (this.stemJob) this.stemJob.cancelled = true;
  }

  get stemsReady() {
    return this.stems === 'ready';
  }

  /** Replaces what is playing with new layers, on the same sample. */
  private swapLayers(layers: { buffer: AudioBuffer; input: AudioNode }[]) {
    this.layers = layers;
    if (!this.playing || this.brakeState) return;
    const when = this.ctx.currentTime + Math.max(0.02, this.stemLookahead());
    const pos = this.posAt(when);
    this.stopSource(when);
    this.anchorPos = pos;
    this.startSources(when, pos);
    this.startedAt = when;
  }

  private resetStems() {
    this.cancelStems();
    this.stemJob = null;
    this.stems = 'off';
    this.stemsProgress = 0;
    this.stemsError = null;
    this.stemSolo = null;
    this.stemMuted = { vocals: false, drums: false, bass: false, inst: false };
    this.stemLevel = { vocals: 1, drums: 1, bass: 1, inst: 1 };
    this.applyStemGains(0);
  }

  /** Mute / unmute one stem (leaves solo first). */
  toggleStemMute(name: StemName) {
    this.stemSolo = null;
    this.stemMuted = { ...this.stemMuted, [name]: !this.stemMuted[name] };
    this.applyStemGains();
  }

  /** Solo one stem; the same stem again leaves solo. */
  toggleStemSolo(name: StemName) {
    this.stemSolo = this.stemSolo === name ? null : name;
    this.applyStemGains();
  }

  /** Automation levels (stem transitions). Missing stems keep their level. */
  setStemLevels(levels: Partial<Record<StemName, number>>, ramp = 0.03) {
    this.stemLevel = { ...this.stemLevel, ...levels };
    this.applyStemGains(ramp);
  }

  /** Short ramps so muting a stem never clicks. */
  private applyStemGains(ramp = 0.012) {
    const g = stemGains(this.stemLevel, this.stemMuted, this.stemSolo);
    const now = this.ctx.currentTime;
    for (const n of STEM_NAMES) {
      const p = this.stemGain[n].gain;
      if (ramp <= 0) p.value = g[n];
      else p.setTargetAtTime(g[n], now, ramp / 3);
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
