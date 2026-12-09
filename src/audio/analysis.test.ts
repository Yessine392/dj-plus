import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeWaveform, crossfadeGains, detectBpm, syncRate, formatTime, toMono } from './analysis.ts';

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
