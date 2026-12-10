/** Small pure DSP helpers (no React Native imports: tested in Node). */

/** Soft-knee limiter curve: transparent up to -2 dBFS, then rounds peaks off up to +6 dB over. */
export function limiterCurve(n = 2049, headroom = 2, knee = 0.8): Float32Array {
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = ((i / (n - 1)) * 2 - 1) * headroom;
    const a = Math.abs(v);
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
    curve[i] = Math.sign(v) * y;
  }
  return curve;
}

/**
 * Equal-power headphone blend: x = 0 -> cue only, 1 -> master only.
 */
export function cueBlend(x: number): { cue: number; master: number } {
  const t = Math.max(0, Math.min(1, x));
  return { cue: Math.cos((t * Math.PI) / 2), master: Math.sin((t * Math.PI) / 2) };
}

/** DJ filter knob (-1 LP .. 0 open .. 1 HP) to cut-off frequencies of the two filters. */
export function filterFrequencies(x: number, top: number, bottom = 10): { lowpass: number; highpass: number } {
  let lowpass = top;
  let highpass = bottom;
  if (x < -0.02) lowpass = 18000 * Math.pow(70 / 18000, Math.min(1, (-x - 0.02) / 0.98));
  else if (x > 0.02) highpass = 20 * Math.pow(9000 / 20, Math.min(1, (x - 0.02) / 0.98));
  return { lowpass, highpass };
}
