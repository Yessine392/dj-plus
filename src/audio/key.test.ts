import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bpmCompatible, camelotOf, detectKey, harmony, keyName, rateToSemitones, transpose } from './key.ts';

const SR = 44100;
const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Chord progression rendered with harmonic-rich tones. */
function progression(chords: number[][], secondsEach = 2): Float32Array {
  const n = Math.floor(secondsEach * SR);
  const out = new Float32Array(n * chords.length);
  chords.forEach((notes, ci) => {
    for (const m of notes) {
      const f = midiHz(m);
      for (let i = 0; i < n; i++) {
        const t = i / SR;
        out[ci * n + i] += 0.2 * (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t));
      }
    }
  });
  return out;
}

test('camelot codes of well-known keys', () => {
  assert.equal(camelotOf(0, false), '8B'); // C
  assert.equal(camelotOf(9, true), '8A'); // Am
  assert.equal(camelotOf(7, false), '9B'); // G
  assert.equal(camelotOf(5, false), '7B'); // F
  assert.equal(camelotOf(0, true), '5A'); // Cm
  assert.equal(camelotOf(1, true), '12A'); // C#m
});

test('keyName round-trips every key', () => {
  for (let pc = 0; pc < 12; pc++) {
    for (const minor of [false, true]) {
      const name = keyName(camelotOf(pc, minor));
      assert.ok(name.length > 0);
      assert.equal(name.endsWith('m'), minor);
    }
  }
  assert.equal(keyName('8A'), 'Am');
  assert.equal(keyName('8B'), 'C');
  assert.equal(keyName('3B'), 'Db');
});

test('transpose moves 7 steps per semitone', () => {
  assert.equal(transpose('8A', 1), '3A');
  assert.equal(transpose('8A', -1), '1A');
  assert.equal(transpose('8B', 12), '8B');
  assert.equal(transpose('8B', 2), '10B');
});

test('rate to semitones', () => {
  assert.ok(Math.abs(rateToSemitones(Math.pow(2, 1 / 12)) - 1) < 1e-9);
  assert.equal(rateToSemitones(1), 0);
});

test('harmony rules of the Camelot wheel', () => {
  assert.equal(harmony('8A', '8A'), 'perfect');
  assert.equal(harmony('8A', '9A'), 'compatible');
  assert.equal(harmony('12A', '1A'), 'compatible');
  assert.equal(harmony('8A', '8B'), 'compatible');
  assert.equal(harmony('8A', '10A'), 'energy');
  assert.equal(harmony('8A', '9B'), 'energy');
  assert.equal(harmony('8A', '3A'), 'clash');
  assert.equal(harmony('x', '3A'), 'clash');
});

test('bpm compatibility with half/double time', () => {
  assert.ok(bpmCompatible(128, 126));
  assert.ok(bpmCompatible(174, 87));
  assert.ok(!bpmCompatible(128, 100));
  assert.ok(!bpmCompatible(0, 100));
});

test('detects C major from I-IV-V-I', () => {
  const c = [48, 60, 64, 67];
  const f = [53, 60, 65, 69];
  const g = [55, 59, 62, 67];
  const r = detectKey(progression([c, f, g, c, c, f, g, c]), SR);
  assert.equal(r.key, '8B');
});

test('detects A minor from i-iv-v-i', () => {
  const am = [45, 57, 60, 64];
  const dm = [50, 57, 62, 65];
  const em = [52, 55, 59, 64];
  const r = detectKey(progression([am, dm, em, am, am, dm, em, am]), SR);
  assert.equal(r.key, '8A');
});

test('detects F# minor (transposed progression)', () => {
  const t = -3; // A minor shifted down 3 semitones
  const ch = [[45, 57, 60, 64], [50, 57, 62, 65], [52, 56, 59, 64], [45, 57, 60, 64]].map((c) => c.map((m) => m + t));
  const r = detectKey(progression([...ch, ...ch]), SR);
  assert.equal(r.key, '11A');
});

test('silence has no key', () => {
  assert.equal(detectKey(new Float32Array(SR * 3), SR).key, null);
});
