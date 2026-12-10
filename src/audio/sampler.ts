import type { AudioBuffer, AudioBufferSourceNode, AudioContext, AudioNode, GainNode } from 'react-native-audio-api';

/**
 * Sampler: 6 one-shot pads played straight into the master (not affected by the
 * crossfader). The default sounds are synthesised at start-up, so the app ships
 * no audio assets; any pad can be replaced by one of the user's own files.
 */
export interface Pad {
  name: string;
  color: string;
  buffer: AudioBuffer | null;
  /** True when the user loaded their own sound. */
  custom: boolean;
}

type Synth = (sr: number) => Float32Array<ArrayBuffer>;

const DEFAULTS: { name: string; color: string; synth: Synth }[] = [
  { name: 'HORN', color: '#f87171', synth: airHorn },
  { name: 'SIRÈNE', color: '#fbbf24', synth: siren },
  { name: 'LASER', color: '#a78bfa', synth: laser },
  { name: 'RISER', color: '#22d3ee', synth: riser },
  { name: 'KICK', color: '#4ade80', synth: kick },
  { name: 'CLAP', color: '#f472b6', synth: clap },
];

export class Sampler {
  readonly pads: Pad[];
  private ctx: AudioContext;
  private out: GainNode;
  private playing: (AudioBufferSourceNode | null)[];
  volume = 0.8;

  constructor(ctx: AudioContext, output: AudioNode) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = this.volume;
    this.out.connect(output);
    this.pads = DEFAULTS.map((d) => ({ name: d.name, color: d.color, buffer: null, custom: false }));
    this.playing = this.pads.map(() => null);
  }

  private ensureBuffer(i: number) {
    const pad = this.pads[i];
    if (pad.buffer) return pad.buffer;
    const data = DEFAULTS[i].synth(this.ctx.sampleRate);
    const buf = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
    buf.copyToChannel(data, 0);
    pad.buffer = buf;
    return buf;
  }

  /** Fires a pad; firing it again while it rings restarts it. */
  trigger(i: number) {
    if (!this.pads[i]) return;
    this.stop(i);
    const src = this.ctx.createBufferSource();
    src.buffer = this.ensureBuffer(i);
    src.connect(this.out);
    src.onended = () => {
      if (this.playing[i] === src) this.playing[i] = null;
    };
    src.start();
    this.playing[i] = src;
  }

  stop(i: number) {
    const s = this.playing[i];
    if (!s) return;
    this.playing[i] = null;
    s.onended = null;
    try {
      s.stop();
    } catch {
      // already ended
    }
    s.disconnect();
  }

  isPlaying(i: number) {
    return this.playing[i] !== null;
  }

  setVolume(v: number) {
    this.volume = v;
    this.out.gain.value = v * v;
  }

  /** Replaces a pad with a user file. */
  async load(i: number, uri: string, name: string) {
    const buffer = await this.ctx.decodeAudioData(uri);
    this.stop(i);
    this.pads[i] = { ...this.pads[i], buffer, custom: true, name: name.slice(0, 8).toUpperCase() };
  }

  reset(i: number) {
    this.stop(i);
    this.pads[i] = { name: DEFAULTS[i].name, color: DEFAULTS[i].color, buffer: null, custom: false };
  }
}

// ---------- synthesis (pure) ----------

function softClip(x: number) {
  return Math.tanh(x);
}

let seed = 1;
function noise() {
  seed = (seed * 16807) % 2147483647;
  return (seed / 2147483647) * 2 - 1;
}

/** "Da-da-daaa" stadium air horn: three detuned saws through a soft clipper. */
export function airHorn(sr: number): Float32Array<ArrayBuffer> {
  const blasts: [number, number][] = [
    [0, 0.16],
    [0.22, 0.16],
    [0.44, 0.9],
  ];
  const out = new Float32Array(Math.floor(sr * 1.4));
  const freqs = [440, 554, 659].map((f) => f * 0.98);
  for (const [start, len] of blasts) {
    const s0 = Math.floor(start * sr);
    const n = Math.floor(len * sr);
    for (let i = 0; i < n && s0 + i < out.length; i++) {
      const t = i / sr;
      let v = 0;
      for (const f of freqs) {
        const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 6 * t);
        v += ((f * vib * t) % 1) * 2 - 1;
      }
      const env = Math.min(1, t / 0.01) * Math.min(1, (len - t) / 0.03);
      out[s0 + i] = softClip(v * 0.9) * 0.6 * env;
    }
  }
  return out;
}

/** Dub siren: square-ish tone swept up and down by an LFO. */
export function siren(sr: number): Float32Array<ArrayBuffer> {
  const len = 2.2;
  const out = new Float32Array(Math.floor(sr * len));
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const lfo = (t * 2.5) % 1; // rising saw
    const f = 500 * Math.pow(2, lfo * 1.3);
    phase += f / sr;
    const v = Math.sin(2 * Math.PI * phase);
    const env = Math.min(1, t / 0.02) * Math.min(1, (len - t) / 0.2);
    out[i] = softClip(v * 2.5) * 0.45 * env;
  }
  return out;
}

/** Laser "pew": fast exponential down-sweep. */
export function laser(sr: number): Float32Array<ArrayBuffer> {
  const len = 0.45;
  const out = new Float32Array(Math.floor(sr * len));
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const f = 2600 * Math.pow(120 / 2600, t / len);
    phase += f / sr;
    const v = phase % 1 < 0.5 ? 1 : -1;
    out[i] = v * 0.35 * Math.pow(1 - t / len, 1.5);
  }
  return out;
}

/** White-noise riser over 4 s with an opening low-pass. */
export function riser(sr: number): Float32Array<ArrayBuffer> {
  const len = 4;
  const out = new Float32Array(Math.floor(sr * len));
  let lp = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const x = t / len;
    const cutoff = 200 * Math.pow(60, x); // 200 Hz -> 12 kHz
    const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
    lp += a * (noise() - lp);
    const env = x * x * Math.min(1, (len - t) / 0.05);
    out[i] = lp * 0.9 * env;
  }
  return out;
}

/** Punchy kick: sine with a pitch drop. */
export function kick(sr: number): Float32Array<ArrayBuffer> {
  const len = 0.6;
  const out = new Float32Array(Math.floor(sr * len));
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const f = 45 + 110 * Math.exp(-t * 30);
    phase += f / sr;
    out[i] = softClip(Math.sin(2 * Math.PI * phase) * 1.6) * 0.8 * Math.exp(-t * 6);
  }
  return out;
}

/** Hand clap: three quick noise bursts then a short tail, high-passed. */
export function clap(sr: number): Float32Array<ArrayBuffer> {
  const len = 0.5;
  const out = new Float32Array(Math.floor(sr * len));
  let prev = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    let env = Math.exp(-(t - 0.03) * 18) * (t > 0.03 ? 1 : 0);
    for (const b of [0, 0.011, 0.022]) if (t >= b && t < b + 0.01) env = Math.max(env, Math.exp(-(t - b) * 300));
    const n = noise();
    const hp = n - prev; // crude high-pass for a brighter clap
    prev = n;
    out[i] = hp * 0.45 * env;
  }
  return out;
}
