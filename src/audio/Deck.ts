import type {
  AnalyserNode,
  AudioParam,
  AudioBuffer,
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
import { detectBpm, toMono, type Bands } from './analysis';
import { analyseInBackground } from './analysisClient';
import { filterFrequencies } from './dsp';
import { detectKey, rateToSemitones, transpose } from './key';
import type { TrackAnalysis } from '../sources/persist';
import { BufferVoice, LayeredVoice, STRETCH_LOOKAHEAD, WebStretchVoice, type Layer, type Voice } from './voices';
import { getStemSeparator, MAX_STEM_SECONDS, STEM_NAMES, stemGains, StemsCancelled, type StemName } from './stems';

export type DeckId = 'A' | 'B';

export interface TrackInfo {
  id: string;
  title: string;
  artist?: string;
  /** file://, content:// or https:// URI the decoder can read. */
  uri: string;
  source: 'local' | 'soundcloud' | 'audius' | 'jamendo';
  /** Id of the track on its online source, used to get a fresh stream URL. */
  ref?: string;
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
 * Playback goes through a Voice (see voices.ts): plain buffer source when the pitch is
 * untouched (bit-perfect), time-stretched when key lock is on and the tempo moved.
 * Every start, stop and jump is faded over a few ms so nothing clicks.
 *
 * With stems on, the original buffer is replaced by three stem buffers played in sync
 * (instruments L/R, drums+bass packed in one stereo buffer, vocals L/R) by a LayeredVoice,
 * each through its own gain into the trim. All stems at 1 add up to the original track.
 */
export class Deck {
  readonly id: DeckId;
  private ctx: AudioContext;
  private voice: Voice | null = null;
  /** Web: persistent key-lock voice holding the loaded track (instant hot cues). */
  private stretch: WebStretchVoice | null = null;
  /** What gets played: the original buffer, or the three stem buffers. */
  private layers: Layer[] = [];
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
  /** DJ filter: two cascaded low-pass and two high-pass stages (24 dB/oct), always in the chain. */
  private lp: [BiquadFilterNode, BiquadFilterNode];
  private hp: [BiquadFilterNode, BiquadFilterNode];
  private delay: DelayNode;
  private echoSend: GainNode;
  private echoFeedback: GainNode;
  private echoWet: GainNode;
  private reverb: ConvolverNode;
  private reverbSend: GainNode;
  private reverbWet: GainNode;
  /** Phaser: 4 all-pass stages swept by a tempo-locked LFO. */
  private phaserStages: BiquadFilterNode[];
  private phaserWet: GainNode;
  private phaserDepth: GainNode;
  private phaserOsc: OscillatorNode | null = null;
  /** Sum of the dry signal and the effects, before the channel fader. */
  private pre: GainNode;
  /** Pre-fader feed to the headphone (cue) bus. */
  readonly cueSend: GainNode;
  /** Headphone pre-listen (PFL) on/off. */
  pfl = false;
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
  /** Energy level, intro / outro points and energy curve of the loaded track (AI companion). */
  energyInfo: Pick<TrackAnalysis, 'energy' | 'introEnd' | 'outroStart' | 'curve'> = {};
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
    this.lp = [ctx.createBiquadFilter(), ctx.createBiquadFilter()];
    this.hp = [ctx.createBiquadFilter(), ctx.createBiquadFilter()];
    for (const f of this.lp) {
      f.type = 'lowpass';
      f.frequency.value = this.filterTop;
    }
    for (const f of this.hp) {
      f.type = 'highpass';
      f.frequency.value = FILTER_BOTTOM;
    }
    this.applyFilterQ();
    this.fader = ctx.createGain();
    this.xfade = ctx.createGain();
    this.pre = ctx.createGain();
    this.cueSend = ctx.createGain();
    this.cueSend.gain.value = 0;

    // Beat-synced echo, send style: turning the knob down lets the repeats ring out
    // ("echo out"). Repeats lose lows and highs like a tape echo, so they never get muddy.
    this.echoSend = ctx.createGain();
    this.echoSend.gain.value = 0;
    this.delay = ctx.createDelay(4);
    const fbLow = ctx.createBiquadFilter();
    fbLow.type = 'highpass';
    fbLow.frequency.value = 220;
    const fbHigh = ctx.createBiquadFilter();
    fbHigh.type = 'lowpass';
    fbHigh.frequency.value = 5500;
    this.echoFeedback = ctx.createGain();
    this.echoFeedback.gain.value = 0;
    this.echoWet = ctx.createGain();
    this.echoWet.gain.value = 0.75;
    this.echoSend.connect(this.delay);
    this.delay.connect(fbLow);
    fbLow.connect(fbHigh);
    fbHigh.connect(this.echoFeedback);
    this.echoFeedback.connect(this.delay);
    this.delay.connect(this.echoWet);

    // Reverb: convolution with a generated decaying-noise impulse, send style too.
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0;
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = makeImpulse(ctx, 2.6);
    this.reverbWet = ctx.createGain();
    this.reverbWet.gain.value = 0.9;
    this.reverbSend.connect(this.reverb);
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

    this.phaserStages = [0, 1, 2, 3].map(() => {
      const f = ctx.createBiquadFilter();
      f.type = 'allpass';
      f.frequency.value = 800;
      f.Q.value = 0.6;
      return f;
    });
    this.phaserDepth = ctx.createGain();
    this.phaserDepth.gain.value = 650;
    for (const f of this.phaserStages) this.phaserDepth.connect(f.frequency);
    for (let i = 1; i < 4; i++) this.phaserStages[i - 1].connect(this.phaserStages[i]);
    this.phaserWet = ctx.createGain();
    this.phaserWet.gain.value = 0;
    this.phaserStages[3].connect(this.phaserWet);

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
    high.connect(this.hp[0]);
    this.hp[0].connect(this.hp[1]);
    this.hp[1].connect(this.lp[0]);
    this.lp[0].connect(this.lp[1]);
    this.lp[1].connect(this.gate);
    this.gate.connect(this.pre);
    this.gate.connect(this.echoSend);
    this.gate.connect(this.reverbSend);
    this.gate.connect(this.flangerDelay);
    this.gate.connect(this.phaserStages[0]);
    this.flangerWet.connect(this.pre);
    this.echoWet.connect(this.pre);
    this.reverbWet.connect(this.pre);
    this.phaserWet.connect(this.pre);
    this.pre.connect(this.fader);
    this.pre.connect(this.cueSend);
    // The analyser sits in series (fader -> meter -> crossfader gain) so the browser keeps pulling it.
    this.fader.connect(this.meter);
    this.meter.connect(this.xfade);
    this.xfade.connect(output);
  }

  private stretchRequested = false;

  /**
   * Web: creates the persistent key-lock worklet the first time it is needed (it costs
   * CPU while it exists, so decks that never leave the original tempo never pay for it).
   */
  private ensureStretch() {
    if (this.stretchRequested) return;
    this.stretchRequested = true;
    void WebStretchVoice.create(this.ctx, this.trim).then((v) => {
      this.stretch = v;
      if (v && this.buffer && this.layers.length <= 1) void v.setBuffer(this.buffer).catch(() => undefined);
    });
  }

  get isPlaying() {
    // Persistent voices never "end": stop at the end of the track ourselves.
    if (this.playing && !this.loop && !this.brakeState && this.buffer && this.position >= this.duration - 0.01) {
      this.anchorPos = this.duration;
      this.playing = false;
      this.stopSource();
    }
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
    return Math.max(0, Math.min(pos, this.duration));
  }

  /** Effective tempo after the pitch fader. */
  get currentBpm() {
    return this.bpm * this.rate;
  }

  /** Key as heard: without key lock, changing the tempo also transposes. */
  get currentKey(): string | null {
    if (!this.key) return null;
    const shifted = this.keyShift ? transpose(this.key, this.keyShift) : this.key;
    return this.keyLock ? shifted : transpose(shifted, rateToSemitones(this.rate));
  }

  /** Key shift in semitones on top of key lock (harmonic mixing), -6..+6. */
  keyShift = 0;

  setKeyShift(semitones: number) {
    this.keyShift = Math.max(-6, Math.min(6, Math.round(semitones)));
    this.refreshVoice();
    this.voice?.setSemitones(this.keyShift);
  }

  /** Which voice the current settings call for. */
  private wantsStretch() {
    return this.keyShift !== 0 || (this.keyLock && Math.abs(this.rate - 1) > 1e-4);
  }

  /** Rebuilds the voice when key lock / tempo / key shift need the other kind (crossfaded). */
  private refreshVoice() {
    if (!this.playing || !this.voice || this.brakeState) return;
    if ((this.voice.kind === 'stretch') !== this.wantsStretch()) this.restartVoice(true);
  }

  private makeVoice(): Voice {
    const buffer = this.buffer!;
    // Stems: three buffers in lockstep (key lock per layer, not the persistent worklet).
    if (this.layers.length > 1) {
      const pc = this.wantsStretch();
      return new LayeredVoice(this.ctx, this.layers, pc, this.stemLookahead(pc));
    }
    if (this.wantsStretch()) {
      this.ensureStretch();
      if (this.stretch?.hasBuffer(buffer)) return this.stretch;
      return new BufferVoice(this.ctx, buffer, this.trim, true);
    }
    return new BufferVoice(this.ctx, buffer, this.trim, false);
  }

  /**
   * (Re)starts playback at `pos` (default: where the deck is now). `continuous` keeps the
   * timeline running: the voice starts where the track will be when it is actually heard,
   * so quantized jumps, sync and voice swaps stay in phase.
   */
  private restartVoice(continuous: boolean, pos = this.position) {
    const old = this.voice;
    const next = this.makeVoice();
    const r = this.rate * this.bend;
    if (old === next && next.seek) {
      const lead = continuous ? STRETCH_LOOKAHEAD * r : 0;
      this.anchorPos = pos + lead;
      this.startedAt = next.seek(this.anchorPos);
      return;
    }
    old?.stop();
    const ahead = next instanceof WebStretchVoice ? STRETCH_LOOKAHEAD : next instanceof LayeredVoice ? next.lookahead : 0;
    const lead = continuous ? ahead * r : 0;
    this.attachVoice(next, Math.min(this.duration, pos + lead));
  }

  private attachVoice(v: Voice, pos: number) {
    v.onEnded = () => {
      if (this.voice === v && this.playing && this.position >= this.duration - 0.05) {
        this.playing = false;
        this.anchorPos = this.duration;
        this.voice = null;
      }
    };
    this.voice = v;
    this.anchorPos = pos;
    this.startedAt = v.start(pos, this.rate * this.bend, this.loop, this.keyShift);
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
      ...this.energyInfo,
      cuePoint: this.cuePoint,
      hotCues: this.hotCues.some((c) => c !== null) ? [...this.hotCues] : undefined,
    };
  }

  async load(track: TrackInfo, cached?: TrackAnalysis | null): Promise<void> {
    const token = ++this.loadToken;
    this.cancelBrake();
    if (this.playing) this.anchorPos = this.position;
    this.stopSource();
    this.resetStems();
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
    // Hand the track to the key-lock worklet now, so the first hot cue is instant.
    if (this.stretch) await this.stretch.setBuffer(buffer).catch(() => undefined);
    if (token !== this.loadToken) return;
    // The previous track is gone from the worklet: nothing must play until the new one is ready.
    this.buffer = null;

    // Waveforms, loudness and (if not cached) tempo/key are computed off the UI thread.
    // A track analysed before energy existed gets it now (its tempo and key are kept).
    const f = await featuresOf(buffer, DETAIL_RATE, !cached || cached.energy === undefined);
    if (token !== this.loadToken) return;
    const a: TrackAnalysis = cached ? { ...energyFields(f.beat), ...cached } : { ...f.beat!, duration: buffer.duration };
    this.waveform = f.waveform;
    this.detail = f.detail;

    this.buffer = buffer;
    this.layers = [{ buffer, input: this.trim }];
    this.track = track;
    this.bpm = a.bpm;
    this.firstBeat = a.firstBeat;
    this.key = a.key;
    this.energyInfo = energyFields(a);
    this.taps = [];
    this.startedOnce = false;
    this.bands = f.bands;
    this.overviewBands = f.overviewBands;
    this.autoGainDb = f.autoGainDb;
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
    if (this.anchorPos >= this.duration - 0.01) this.anchorPos = 0;
    this.playing = true;
    this.attachVoice(this.makeVoice(), this.anchorPos);
    if (this.transAmount > 0.01) this.restartGate();
  }

  /**
   * How far ahead stem layers are scheduled so they start on the same sample. Plain web
   * sources started in the same task are sample-locked already; the web key-lock node is
   * built asynchronously and needs real headroom; native gets a couple of render quanta.
   */
  private stemLookahead(pitchCorrection: boolean) {
    if (Platform.OS !== 'web') return 0.02;
    return pitchCorrection ? 0.06 : 0;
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

  /**
   * Moves the playhead. While playing the jump is crossfaded (or done in place by the
   * key-lock worklet). `continuous`: the target is "where the music should be now"
   * (sync, quantized jumps, slip) rather than a fixed point like a cue.
   */
  seek(seconds: number, continuous = false) {
    if (this.brakeState) this.finishBrake();
    const pos = Math.max(0, Math.min(seconds, this.duration));
    if (!this.playing || !this.buffer) {
      this.anchorPos = pos;
      return;
    }
    this.restartVoice(continuous, pos);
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
    if (!Number.isFinite(rate) || rate <= 0) return;
    this.rate = rate;
    this.voice?.setRate(rate * this.bend);
    this.refreshVoice();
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
    this.voice?.setRate(this.rate * this.bend);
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
    smooth(this.ctx, this.echoSend.gain, amount);
    // Feedback stays up after the knob comes back down so the tail can ring out.
    if (amount > 0.01) smooth(this.ctx, this.echoFeedback.gain, 0.42 + amount * 0.2);
  }

  /** Cuts the echo and reverb tails right away (they otherwise ring out). */
  killTails() {
    smooth(this.ctx, this.echoFeedback.gain, 0);
    smooth(this.ctx, this.echoSend.gain, 0);
    smooth(this.ctx, this.reverbSend.gain, 0);
    this.echoAmount = 0;
    this.reverbAmount = 0;
  }

  setEchoBeats(beats: number) {
    this.echoBeats = beats;
    this.updateEchoTime();
    this.restartGate();
  }

  setReverb(amount: number) {
    this.reverbAmount = amount;
    smooth(this.ctx, this.reverbSend.gain, amount);
  }

  /** Phaser amount 0..1: sweep locked to the tempo (one sweep per bar at TEMPS FX 1/2). */
  phaserAmount = 0;

  setPhaser(amount: number) {
    this.phaserAmount = amount;
    if (amount > 0.01 && !this.phaserOsc) {
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.connect(this.phaserDepth);
      o.start(this.nextBeatTime());
      this.phaserOsc = o;
      this.updateEchoTime();
    }
    smooth(this.ctx, this.phaserWet.gain, amount * 0.7);
  }

  /** Context time of the next beat (or now when the deck is stopped / has no grid). */
  private nextBeatTime(): number {
    const now = this.ctx.currentTime;
    if (!this.playing || this.bpm <= 0) return now;
    return now + ((1 - this.beatPhase()) * (60 / this.bpm)) / (this.rate * this.bend);
  }

  private updateEchoTime() {
    const bpm = this.currentBpm > 0 ? this.currentBpm : 120;
    this.delay.delayTime.value = Math.min(3.9, (60 / bpm) * this.echoBeats);
    // Beat FX follow the tempo too.
    if (this.gateOsc) this.gateOsc.frequency.value = bpm / 60 / this.echoBeats;
    if (this.flangerOsc) this.flangerOsc.frequency.value = bpm / 60 / 8; // one sweep every 2 bars
    if (this.phaserOsc) this.phaserOsc.frequency.value = bpm / 60 / (8 * this.echoBeats);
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
      this.seek(this.position + diff * (60 / this.bpm), true);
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
      const q = this.quantize && this.playing;
      this.seek(q ? this.inPhase(at) : at, q);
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
    this.seek(Math.max(0, Math.min(this.duration - 0.05, this.position + d)), true);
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
    if (this.voice) {
      if (this.anchorPos >= end) {
        this.seek(l.start + ((this.anchorPos - l.start) % (end - l.start)), true);
        return;
      }
      this.voice.setLoop(this.loop);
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
    const t0 = this.startRamped(this.layers, p0, r0, seconds);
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
    const t0 = this.startRamped(reversed, 0, r0, seconds);
    this.braking = true;
    this.brakeState = { t0, p0, r0, T: seconds, dir: -1 };
    this.brakeTimer = setTimeout(() => this.finishBrake(), seconds * 1000);
  }

  /** Plain (no key lock) layers whose rate winds down from r0 to 0 (brake, spinback). Returns the start time. */
  private startRamped(layers: Layer[], offset: number, r0: number, seconds: number): number {
    const v = new LayeredVoice(this.ctx, layers, false, 0);
    const t0 = v.start(offset, r0, null, 0);
    for (const n of v.nodes) {
      n.playbackRate.setValueAtTime(r0, t0);
      n.playbackRate.linearRampToValueAtTime(0.001, t0 + seconds);
    }
    this.voice = v;
    return t0;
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
    this.voice?.setLoop(this.loop);
  }

  rollEnd() {
    const sl = this.slip;
    this.slip = null;
    this.rolling = null;
    if (!sl) return;
    const target = sl.pos + (this.ctx.currentTime - sl.t) * sl.rate;
    this.loop = null;
    this.voice?.setLoop(null);
    this.seek(Math.min(this.duration - 0.01, target), true);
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
    smooth(this.ctx, this.trim.gain, Math.pow(10, db / 20));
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
    if (this.voice) {
      // Re-anchor at the current (possibly wrapped) position before changing the loop.
      this.anchorPos = this.position;
      this.startedAt = Math.max(this.ctx.currentTime, this.startedAt);
      if (this.anchorPos >= end) {
        this.seek(this.loop.start, true);
        return;
      }
      this.voice?.setLoop(this.loop);
    }
  }

  exitLoop() {
    if (!this.loop) return;
    this.anchorPos = this.position;
    this.startedAt = Math.max(this.ctx.currentTime, this.startedAt);
    this.loop = null;
    this.voice?.setLoop(null);
  }

  /** One-knob DJ filter: left = low-pass, right = high-pass, centre = off. */
  setFilter(x: number) {
    this.filterAmount = x;
    const { lowpass: lpHz, highpass: hpHz } = filterFrequencies(x, this.filterTop, FILTER_BOTTOM);
    for (const f of this.lp) smooth(this.ctx, f.frequency, lpHz);
    for (const f of this.hp) smooth(this.ctx, f.frequency, hpHz);
    this.applyFilterQ();
  }

  /** Filter resonance 0 (flat, Butterworth) .. 1 (squelchy). */
  filterResonance = 0.25;

  setFilterResonance(r: number) {
    this.filterResonance = Math.max(0, Math.min(1, r));
    this.applyFilterQ();
  }

  /** Q of each stage of the 4-pole filters (Web Audio low/high-pass Q is in dB). */
  private applyFilterQ() {
    // Resonance only on the side in use: an open filter must stay flat.
    const x = this.filterAmount;
    const q1 = 20 * Math.log10(0.541);
    const q2 = (on: boolean) => 20 * Math.log10(1.307 * (1 + (on ? this.filterResonance * 2.2 * Math.min(1, Math.abs(x) * 6) : 0)));
    this.lp[0].Q.value = q1;
    this.hp[0].Q.value = q1;
    this.lp[1].Q.value = q2(x < -0.02);
    this.hp[1].Q.value = q2(x > 0.02);
  }

  /** Low-pass "open" frequency, just under Nyquist so it is transparent. */
  private get filterTop() {
    return Math.min(22000, this.ctx.sampleRate * 0.45);
  }

  /** Current EQ gains (dB), channel fader (0..1) and tempo-fader range, for the UI and MIDI. */
  eqDb: Record<EqBand, number> = { low: 0, mid: 0, high: 0 };
  volume = 1;
  tempoRange = 0.08;

  setEq(band: EqBand, db: number) {
    const v = Math.max(EQ_MIN_DB, Math.min(EQ_MAX_DB, db));
    this.eqDb = { ...this.eqDb, [band]: v };
    smooth(this.ctx, this.eq[band].gain, v);
  }

  setVolume(v: number) {
    this.volume = v;
    // Squared for a more natural fader feel.
    smooth(this.ctx, this.fader.gain, v * v);
  }

  /** Headphone pre-listen (pre-fader). */
  setPfl(on: boolean) {
    this.pfl = on;
    smooth(this.ctx, this.cueSend.gain, on ? 1 : 0);
  }

  setKeyLock(on: boolean) {
    this.keyLock = on;
    this.refreshVoice();
  }

  private stopSource() {
    if (this.voice) {
      this.voice.onEnded = null;
      this.voice.stop();
      this.voice = null;
    }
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

  /** Replaces what is playing with new layers (crossfaded, in phase). */
  private swapLayers(layers: Layer[]) {
    this.layers = layers;
    if (!this.playing || this.brakeState || !this.voice) return;
    this.restartVoice(true);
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
/** High-pass "open" frequency. */
const FILTER_BOTTOM = 10;

/** Zipper-free parameter change: glides to the value in ~10 ms. */
export function smooth(ctx: AudioContext, param: AudioParam, value: number, tau = 0.008) {
  if (!Number.isFinite(value)) return;
  const t = ctx.currentTime;
  param.cancelScheduledValues(t);
  param.setValueAtTime(param.value, t);
  param.setTargetAtTime(value, t, tau);
}
export const HOT_CUES = 8;

/** Mono copy of a decoded buffer (never the buffer's own memory: it may be transferred). */
export function monoOf(buffer: AudioBuffer): Float32Array {
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  return channels.length === 1 ? channels[0].slice() : toMono(channels);
}

/** Track features in the background; retries once on the main thread if the worker died. */
export async function featuresOf(buffer: AudioBuffer, detailRate: number, withBeatKey: boolean) {
  try {
    return await analyseInBackground(monoOf(buffer), buffer.sampleRate, detailRate, withBeatKey);
  } catch {
    return analyseInBackground(monoOf(buffer), buffer.sampleRate, detailRate, withBeatKey);
  }
}

/** The energy part of an analysis (undefined fields are left out). */
export function energyFields(a?: Partial<TrackAnalysis> | null): Pick<TrackAnalysis, 'energy' | 'introEnd' | 'outroStart' | 'curve'> {
  if (!a || a.energy === undefined) return {};
  return { energy: a.energy, introEnd: a.introEnd, outroStart: a.outroStart, curve: a.curve };
}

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
