import { Platform } from 'react-native';
import { AudioContext, AudioManager } from 'react-native-audio-api';
import type { AnalyserNode, ChannelMergerNode, GainNode, WaveShaperNode } from 'react-native-audio-api';
import { crossfadeGains } from './analysis';
import { cueBlend, limiterCurve } from './dsp';
import { Deck, DeckId, smooth } from './Deck';
import { Sampler } from './sampler';
import { nativeContext, nativeNode } from './voices';

/**
 * Where the headphones (cue) go:
 * - off: no pre-listen.
 * - split: one stereo output split in two mono signals: master on the left, headphones
 *   on the right (use a "DJ splitter" Y cable, or one earbud each). Works everywhere.
 * - device: headphones on a second sound card / output (web, where the browser can pick
 *   an output: Chrome, Edge, Firefox).
 */
export type CueMode = 'off' | 'split' | 'device';

export interface OutputDevice {
  id: string;
  label: string;
}

const LIMITER_HEADROOM = 2;

/** Owns the audio context, both decks, the master section and the headphone (cue) section. */
class MixerEngine {
  private ctx: AudioContext | null = null;
  /** Master volume (sum of decks + sampler). */
  private master: GainNode | null = null;
  private limiterIn: GainNode | null = null;
  private limiter: WaveShaperNode | null = null;
  /** Post-limiter master. */
  private masterOut: GainNode | null = null;
  private masterMeter: AnalyserNode | null = null;
  /** Feeds the speakers; the only master connection that route() rewires. */
  private routeOut: GainNode | null = null;
  private cueBus: GainNode | null = null;
  private hpCue: GainNode | null = null;
  private hpMain: GainNode | null = null;
  private hpBus: GainNode | null = null;
  private split: { merger: ChannelMergerNode; left: GainNode; right: GainNode } | null = null;
  private hpElement: HTMLAudioElement | null = null;
  private hpStream: MediaStreamAudioDestinationNode | null = null;
  private decks: Partial<Record<DeckId, Deck>> = {};
  private crossfader = 0;
  private _sampler: Sampler | null = null;
  masterVolume = 1;
  /** Headphones: 0 = cue only, 1 = master only. */
  cueMix = 0.3;
  cueVolume = 0.8;
  cueMode: CueMode = 'off';
  /** Web output device ids ('' = system default). */
  masterDevice = '';
  cueDevice = '';
  /** Last routing error, for the UI. */
  routingError: string | null = null;

  private ensure() {
    if (!this.ctx) {
      if (Platform.OS !== 'web') {
        try {
          // Play through the silent switch, keep going when another app makes a sound.
          AudioManager.setSystemOptions({ ios: { category: 'playback', mode: 'default', options: ['allowBluetoothA2DP', 'allowAirPlay'] } });
          AudioManager.observeAudioInterruptions(true);
        } catch {
          // older native module: defaults are fine
        }
      }
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.limiterIn = ctx.createGain();
      this.limiterIn.gain.value = 1 / LIMITER_HEADROOM;
      this.limiter = ctx.createWaveShaper();
      this.limiter.curve = limiterCurve(2049, LIMITER_HEADROOM);
      try {
        this.limiter.oversample = '4x';
      } catch {
        // not supported: fine
      }
      this.masterOut = ctx.createGain();
      this.masterMeter = ctx.createAnalyser();
      this.masterMeter.fftSize = 1024;
      this.master.connect(this.masterMeter);
      this.master.connect(this.limiterIn);
      this.limiterIn.connect(this.limiter);
      this.limiter.connect(this.masterOut);
      this.routeOut = ctx.createGain();
      this.masterOut.connect(this.routeOut);

      this.cueBus = ctx.createGain();
      this.hpCue = ctx.createGain();
      this.hpMain = ctx.createGain();
      this.hpBus = ctx.createGain();
      this.cueBus.connect(this.hpCue);
      this.masterOut.connect(this.hpMain);
      this.hpCue.connect(this.hpBus);
      this.hpMain.connect(this.hpBus);

      this.decks.A = new Deck('A', ctx, this.master);
      this.decks.B = new Deck('B', ctx, this.master);
      this.decks.A.cueSend.connect(this.cueBus);
      this.decks.B.cueSend.connect(this.cueBus);
      this._sampler = new Sampler(ctx, this.master);
      this.master.gain.value = this.masterVolume * this.masterVolume;
      this.setCrossfader(this.crossfader);
      this.applyCueMix();
      this.restoreSettings();
      this.route();
      this.watchState();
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
    if (ctx.state !== 'running') {
      try {
        await ctx.resume();
      } catch {
        // will retry on the next user gesture
      }
    }
    if (this.hpElement?.paused) void this.hpElement.play().catch(() => undefined);
  }

  /** Total output latency (ms) reported by the platform, 0 if unknown. */
  get latencyMs(): number {
    if (!this.ctx) return 0;
    const c = this.ctx as unknown as { baseLatency?: number; outputLatency?: number };
    const s = (c.baseLatency ?? 0) + (c.outputLatency ?? 0);
    return Number.isFinite(s) ? Math.round(s * 1000) : 0;
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 0;
  }

  /**
   * Web: browsers suspend audio when the tab is hidden or the phone takes a call; iOS
   * Safari goes "interrupted". Resume as soon as we can instead of staying silent.
   */
  private watchState() {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const native = nativeContext(this.ctx!);
    const kick = () => {
      if (document.visibilityState === 'visible' && native.state !== 'running' && native.state !== 'closed') {
        void native.resume().catch(() => undefined);
      }
    };
    native.addEventListener?.('statechange', kick);
    document.addEventListener('visibilitychange', kick);
    window.addEventListener('focus', kick);
    window.addEventListener('pageshow', kick);
  }

  setCrossfader(x: number) {
    this.crossfader = x;
    if (!this.ctx) return;
    const { a, b } = crossfadeGains(x);
    smooth(this.ctx, this.decks.A!.xfade.gain, a, 0.004);
    smooth(this.ctx, this.decks.B!.xfade.gain, b, 0.004);
  }

  setMasterVolume(v: number) {
    this.masterVolume = v;
    const ctx = this.ensure();
    smooth(ctx, this.master!.gain, v * v);
  }

  /** Master peak (0..1+, before the limiter) and whether the limiter is working. */
  private masterBuf = new Float32Array(1024);
  private masterHold = 0;
  masterLevel(): { level: number; limiting: boolean } {
    if (!this.masterMeter) return { level: 0, limiting: false };
    this.masterMeter.getFloatTimeDomainData(this.masterBuf);
    let peak = 0;
    for (let i = 0; i < this.masterBuf.length; i++) {
      const v = Math.abs(this.masterBuf[i]);
      if (v > peak) peak = v;
    }
    this.masterHold = Math.max(peak, this.masterHold * 0.85);
    return { level: this.masterHold, limiting: peak > 0.8 };
  }

  /* ------------------------------ headphones ------------------------------ */

  setPfl(id: DeckId, on: boolean) {
    this.deck(id).setPfl(on);
    // Turning on a PFL with no headphone route: default to split, the mode that always works.
    if (on && this.cueMode === 'off') this.setCueMode('split');
  }

  setCueMix(x: number) {
    this.cueMix = Math.max(0, Math.min(1, x));
    this.applyCueMix();
    this.saveSettings();
  }

  setCueVolume(v: number) {
    this.cueVolume = Math.max(0, Math.min(1, v));
    this.applyCueMix();
    this.saveSettings();
  }

  private applyCueMix() {
    const ctx = this.ctx;
    if (!ctx) return;
    const { cue, master } = cueBlend(this.cueMix);
    smooth(ctx, this.hpCue!.gain, cue);
    smooth(ctx, this.hpMain!.gain, master);
    smooth(ctx, this.hpBus!.gain, this.cueVolume * this.cueVolume * 1.4);
  }

  setCueMode(mode: CueMode) {
    if (mode === 'device' && !this.canUseOutputDevices) mode = 'split';
    this.cueMode = mode;
    this.ensure();
    this.route();
    this.saveSettings();
  }

  /** Second output device for the headphones (web). */
  get canUseOutputDevices(): boolean {
    return (
      Platform.OS === 'web' &&
      typeof HTMLMediaElement !== 'undefined' &&
      'setSinkId' in HTMLMediaElement.prototype &&
      typeof navigator !== 'undefined' &&
      !!navigator.mediaDevices?.enumerateDevices
    );
  }

  /** Picking the master output is possible in Chromium browsers (AudioContext.setSinkId). */
  get canPickMasterDevice(): boolean {
    return Platform.OS === 'web' && typeof globalThis.AudioContext !== 'undefined' && 'setSinkId' in globalThis.AudioContext.prototype;
  }

  async listOutputs(): Promise<OutputDevice[]> {
    if (!this.canUseOutputDevices) return [];
    const all = await navigator.mediaDevices.enumerateDevices();
    return all
      .filter((d) => d.kind === 'audiooutput' && d.deviceId)
      .map((d, i) => ({ id: d.deviceId === 'default' ? '' : d.deviceId, label: d.label || `Sortie ${i + 1}` }));
  }

  /**
   * Browsers only name the outputs (and sometimes only list them) once the site has
   * had access to a microphone. Firefox has a dedicated picker instead.
   */
  async unlockOutputs(): Promise<string | null> {
    const md = navigator.mediaDevices as MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };
    if (md.selectAudioOutput) {
      const d = await md.selectAudioOutput();
      return d.deviceId;
    }
    const s = await md.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    return null;
  }

  async setMasterDevice(id: string) {
    this.masterDevice = id;
    this.saveSettings();
    if (!this.ctx || !this.canPickMasterDevice) return;
    try {
      await (nativeContext(this.ctx) as unknown as { setSinkId(id: string): Promise<void> }).setSinkId(id);
      this.routingError = null;
    } catch (e) {
      this.routingError = `Sortie master indisponible : ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  async setCueDevice(id: string) {
    this.cueDevice = id;
    this.saveSettings();
    if (this.cueMode === 'device') this.route();
  }

  /** (Re)wires master and headphones to the outputs for the current mode. */
  private route() {
    const ctx = this.ctx!;
    this.routeOut!.disconnect();
    this.hpBus!.disconnect();
    if (this.split) {
      this.split.merger.disconnect();
      this.split.left.disconnect();
      this.split.right.disconnect();
      this.split = null;
    }
    if (this.hpElement) {
      this.hpElement.pause();
      this.hpElement.srcObject = null;
      this.hpElement = null;
    }
    if (this.hpStream) {
      this.hpStream.disconnect();
      this.hpStream = null;
    }
    this.routingError = null;

    if (this.cueMode === 'split') {
      // Down-mix each side to mono, then master -> left, headphones -> right.
      const mono = () => {
        const g = ctx.createGain();
        g.channelCount = 1;
        g.channelCountMode = 'explicit';
        g.channelInterpretation = 'speakers';
        return g;
      };
      const left = mono();
      const right = mono();
      const merger = ctx.createChannelMerger(2);
      this.routeOut!.connect(left);
      this.hpBus!.connect(right);
      left.connect(merger, 0, 0);
      right.connect(merger, 0, 1);
      merger.connect(ctx.destination);
      this.split = { merger, left, right };
      return;
    }

    this.routeOut!.connect(ctx.destination);
    if (this.cueMode === 'device' && Platform.OS === 'web') {
      try {
        const native = nativeContext(ctx);
        const dest = native.createMediaStreamDestination();
        nativeNode(this.hpBus!).connect(dest);
        const el = new Audio();
        el.srcObject = dest.stream;
        el.autoplay = true;
        this.hpStream = dest;
        this.hpElement = el;
        const sink = (el as HTMLAudioElement & { setSinkId(id: string): Promise<void> }).setSinkId(this.cueDevice);
        void sink
          .then(() => el.play())
          .catch((e: unknown) => {
            this.routingError = `Sortie casque indisponible : ${e instanceof Error ? e.message : String(e)}`;
          });
      } catch (e) {
        this.routingError = `Sortie casque indisponible : ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    if (this.masterDevice && this.canPickMasterDevice) void this.setMasterDevice(this.masterDevice);
  }

  private saveSettings() {
    if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(
        'djplus.audio',
        JSON.stringify({ cueMode: this.cueMode, cueMix: this.cueMix, cueVolume: this.cueVolume, masterDevice: this.masterDevice, cueDevice: this.cueDevice }),
      );
    } catch {
      // private mode
    }
  }

  private restoreSettings() {
    if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return;
    try {
      const s = JSON.parse(localStorage.getItem('djplus.audio') ?? '{}') as Partial<MixerEngine>;
      if (s.cueMode === 'split' || s.cueMode === 'off' || s.cueMode === 'device') this.cueMode = s.cueMode;
      if (typeof s.cueMix === 'number') this.cueMix = s.cueMix;
      if (typeof s.cueVolume === 'number') this.cueVolume = s.cueVolume;
      if (typeof s.masterDevice === 'string') this.masterDevice = s.masterDevice;
      if (typeof s.cueDevice === 'string') this.cueDevice = s.cueDevice;
      if (this.cueMode === 'device' && !this.canUseOutputDevices) this.cueMode = 'split';
      this.applyCueMix();
    } catch {
      // corrupted: defaults
    }
  }

  /* ------------------------------ recording ------------------------------ */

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
    const nativeCtx = nativeContext(this.ctx!);
    // Record the limited master (what the audience hears), never the headphones.
    const nativeMaster = nativeNode(this.masterOut!);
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
}

export const engine = new MixerEngine();
