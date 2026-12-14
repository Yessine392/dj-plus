import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewSet, type PlayedTrack } from './setReview.ts';

const T0 = 1_700_000_000_000;
const mk = (i: number, key: string, bpm: number, energy: number, artist = `A${i}`): PlayedTrack => ({ id: `t${i}`, title: `T${i}`, artist, key, bpm, energy, at: T0 + i * 240_000 });

test('a harmonic, smooth set scores high', () => {
  const r = reviewSet([mk(0, '8A', 122, 5), mk(1, '9A', 123, 5.5), mk(2, '9B', 124, 6), mk(3, '10B', 124, 6.5), mk(4, '10A', 125, 7)], T0 + 20 * 60000);
  assert.ok(r.score >= 85, String(r.score));
  assert.ok(r.tips.includes('greatHarmony'));
  assert.equal(r.tracks, 5);
  assert.equal(r.minutes, 20);
  assert.deepEqual(r.bpmRange, [122, 125]);
});

test('clashes, tempo jumps and a yoyo energy are called out', () => {
  const r = reviewSet([mk(0, '8A', 120, 3), mk(1, '2B', 140, 8), mk(2, '7B', 118, 3), mk(3, '1A', 150, 9), mk(4, '6B', 120, 3)]);
  assert.ok(r.score < 60, String(r.score));
  for (const tip of ['keyClashes', 'tempoJumps', 'energyRollercoaster'] as const) assert.ok(r.tips.includes(tip), tip);
});

test('short sets just say "keep going"; same artist and stuck key are noticed', () => {
  assert.deepEqual(reviewSet([mk(0, '8A', 120, 5)]).tips, ['tooShort']);
  const r = reviewSet([mk(0, '8A', 124, 6, 'X'), mk(1, '8A', 124, 6, 'X'), mk(2, '8A', 124, 6), mk(3, '8A', 124, 6), mk(4, '8A', 124, 6)]);
  assert.ok(r.tips.includes('repeatArtist'));
  assert.ok(r.tips.includes('stuckInKey'));
  assert.ok(r.tips.includes('flatEnergy'));
});
