import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoGainDb, computeBands, computeWaveform, crossfadeGains, detectBpm, poolBands, syncRate, formatTime, toMono } from './analysis.ts';

function clickTrack(bpm: number, seconds: number, sr = 44100): Float32Array {
  const out = new Float32Array(seconds * sr);
  const period = (60 / bpm) * sr;
  for (let t = 0.25 * sr; t < out.length; t += period) {
    const s = Math.round(t);
    for (let i = 0; i < 2000 && s + i < out.length; i++) {
      out[s + i] = Math.sin(i * 0.3) * Math.exp(-i / 300);
    }
  }
  return out;
}

for (const bpm of [90, 120, 128, 140, 174]) {
  test(`detectBpm finds ${bpm} BPM`, () => {
    const r = detectBpm(clickTrack(bpm, 30), 44100);
    assert.ok(Math.abs(r.bpm - bpm) < 1, `expected ~${bpm}, got ${r.bpm}`);
  });
}

for (const bpm of [124, 126, 128, 172]) {
  test(`detectBpm is precise for ${bpm} BPM`, () => {
    const r = detectBpm(clickTrack(bpm, 60), 44100);
    assert.ok(Math.abs(r.bpm - bpm) <= 0.1, `expected ${bpm}, got ${r.bpm}`);
  });
}

test('detectBpm keeps fractional tempos', () => {
  const r = detectBpm(clickTrack(122.5, 60), 44100);
  assert.ok(Math.abs(r.bpm - 122.5) <= 0.15, `got ${r.bpm}`);
});

test('detectBpm returns beat phase close to first click', () => {
  const r = detectBpm(clickTrack(120, 30), 44100);
  assert.ok(Math.abs(r.firstBeat - 0.25) < 0.03, `firstBeat=${r.firstBeat}`);
});

test('detectBpm handles silence', () => {
  assert.equal(detectBpm(new Float32Array(44100 * 5), 44100).bpm, 0);
});

test('computeWaveform normalises peaks', () => {
  const w = computeWaveform(Float32Array.from([0, 0.5, -1, 0.25]), 2);
  assert.deepEqual(Array.from(w), [0.5, 1]);
});

test('crossfader is constant power', () => {
  for (const x of [-1, -0.5, 0, 0.5, 1]) {
    const { a, b } = crossfadeGains(x);
    assert.ok(Math.abs(a * a + b * b - 1) < 1e-9);
  }
  assert.ok(crossfadeGains(-1).b < 1e-9);
  assert.ok(crossfadeGains(1).a < 1e-9);
});

test('syncRate and formatTime', () => {
  assert.equal(syncRate(120, 126), 1.05);
  assert.equal(syncRate(0, 126), 1);
  assert.equal(formatTime(65.25), '1:05.3');
});

test('toMono averages channels', () => {
  assert.deepEqual(Array.from(toMono([Float32Array.from([1, 0]), Float32Array.from([0, 1])])), [0.5, 0.5]);
});

test('computeBands separates lows from highs', () => {
  const sr = 44100;
  const n = sr * 2;
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // First second: 60 Hz bass; second second: 6 kHz hiss.
    s[i] = t < 1 ? 0.8 * Math.sin(2 * Math.PI * 60 * t) : 0.8 * Math.sin(2 * Math.PI * 6000 * t);
  }
  const b = computeBands(s, sr, 10);
  assert.equal(b.low.length, 20);
  assert.ok(b.low[5] > 0.5 && b.high[5] < 0.1, `bass bin low=${b.low[5]} high=${b.high[5]}`);
  assert.ok(b.high[15] > 0.5 && b.low[15] < 0.1, `hiss bin low=${b.low[15]} high=${b.high[15]}`);
  const p = poolBands(b, 2);
  assert.ok(p.low[0] > p.low[1] && p.high[1] > p.high[0]);
});

test('autoGainDb brings quiet and loud tracks to the same level', () => {
  const sr = 8000;
  const tone = (amp: number) => Float32Array.from({ length: sr * 4 }, (_, i) => amp * Math.sin(i * 0.1));
  const quiet = autoGainDb(tone(0.1), sr);
  const loud = autoGainDb(tone(0.5), sr);
  assert.ok(quiet > loud, `${quiet} ${loud}`);
  assert.ok(Math.abs(quiet - loud - 20 * Math.log10(5)) < 0.3, `${quiet} ${loud}`);
  assert.equal(autoGainDb(new Float32Array(sr * 2), sr), 0);
  assert.equal(autoGainDb(tone(0.001), sr), 12);
});
