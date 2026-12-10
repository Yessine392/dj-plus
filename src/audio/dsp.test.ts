import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cueBlend, filterFrequencies, limiterCurve } from './dsp.ts';
import { analyseTrack } from './trackAnalysis.ts';
import { computeWaveform, detectBpm, autoGainDb } from './analysis.ts';

test('limiter is transparent below the knee and never exceeds full scale', () => {
  const headroom = 2;
  const c = limiterCurve(2049, headroom);
  // curve input index i maps to v in [-headroom, headroom]
  const at = (v: number) => c[Math.round(((v / headroom + 1) / 2) * (c.length - 1))];
  assert.ok(Math.abs(at(0.5) - 0.5) < 0.002);
  assert.ok(Math.abs(at(-0.7) + 0.7) < 0.002);
  for (let i = 1; i < c.length; i++) assert.ok(c[i] >= c[i - 1], 'monotonic');
  assert.ok(Math.max(...c) <= 1 && Math.min(...c) >= -1);
  assert.ok(at(2) > 0.98, 'loud peaks are rounded off just under full scale');
});

test('headphone blend is equal-power', () => {
  for (const x of [0, 0.25, 0.5, 1]) {
    const { cue, master } = cueBlend(x);
    assert.ok(Math.abs(cue * cue + master * master - 1) < 1e-9);
  }
  assert.equal(cueBlend(0).master, 0);
  assert.ok(cueBlend(1).cue < 1e-9);
});

test('DJ filter: centre is open, ends reach deep cut-offs, both directions are monotonic', () => {
  const top = 19845;
  assert.deepEqual(filterFrequencies(0, top), { lowpass: top, highpass: 10 });
  assert.ok(filterFrequencies(-1, top).lowpass <= 71);
  assert.ok(filterFrequencies(1, top).highpass >= 8900);
  let prev = Infinity;
  for (let x = -0.05; x >= -1; x -= 0.05) {
    const f = filterFrequencies(x, top).lowpass;
    assert.ok(f < prev);
    prev = f;
  }
});

test('background analysis gives the same results as the direct functions', () => {
  const sr = 22050;
  const n = sr * 20;
  const m = new Float32Array(n);
  const beat = Math.round(sr * 0.5);
  for (let i = 0; i < n; i++) m[i] = (i % beat < 600 ? Math.sin(i * 0.2) * 0.8 : 0) + Math.sin(i * 0.031) * 0.05;
  const f = analyseTrack(m, sr, 100, true);
  assert.deepEqual(f.waveform, computeWaveform(m, 800));
  assert.equal(f.detail.length, 2000);
  assert.equal(f.autoGainDb, autoGainDb(m, sr));
  assert.equal(f.beat?.bpm, detectBpm(m, sr).bpm);
  assert.ok(Math.abs((f.beat?.bpm ?? 0) - 120) < 1);
});
