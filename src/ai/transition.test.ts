import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTransition, transitionCurve } from './transition.ts';

test('compatible keys and tempos: long blend, bass swap with stems', () => {
  const p = planTransition({ bpm: 124, key: '8A', energy: 6 }, { bpm: 124, key: '9A', energy: 6.5 });
  assert.equal(p.style, 'blend');
  assert.equal(p.beats, 32);
  assert.equal(planTransition({ bpm: 124, key: '8A' }, { bpm: 124, key: '8A' }, { stems: true }).style, 'bassSwap');
});

test('a clash that a key shift fixes gets the shift and a normal blend', () => {
  const p = planTransition({ bpm: 124, key: '8A' }, { bpm: 124, key: '3A' });
  assert.notEqual(p.keyShift, 0);
  assert.equal(p.style, 'blend');
});

test('unfixable clash or far tempo: echo out; big energy jump: cut; drop: filter', () => {
  assert.equal(planTransition({ bpm: 124, key: '8A' }, { bpm: 124, key: '2B' }).style, 'echoOut');
  assert.equal(planTransition({ bpm: 124, key: '8A' }, { bpm: 140, key: '8A' }).style, 'echoOut');
  assert.equal(planTransition({ bpm: 124, key: '8A', energy: 5 }, { bpm: 125, key: '8A', energy: 8 }).style, 'cut');
  assert.equal(planTransition({ bpm: 124, key: '8A', energy: 8 }, { bpm: 124, key: '8A', energy: 5.5 }).style, 'filter');
});

test('starts at the outro when there is room for the blend', () => {
  const p = planTransition({ bpm: 120, key: '8A', duration: 300, outroStart: 270 }, { bpm: 120, key: '8A' });
  assert.equal(p.startAt, 270);
  assert.ok(p.notes.includes('outro'));
  // Outro too late for 32 beats (16 s): keep the usual timing.
  assert.equal(planTransition({ bpm: 120, key: '8A', duration: 300, outroStart: 295 }, { bpm: 120, key: '8A' }).startAt, null);
  // Very early outro: not before the last 64 beats.
  assert.equal(planTransition({ bpm: 120, key: '8A', duration: 300, outroStart: 100 }, { bpm: 120, key: '8A' }).startAt, 268);
});

test('transition curves go from the outgoing to the incoming side', () => {
  for (const s of ['blend', 'bassSwap', 'filter', 'echoOut', 'cut'] as const) {
    assert.equal(transitionCurve(s, 0).x, 0, s);
    assert.ok(Math.abs(transitionCurve(s, 1).x - 1) < 1e-9, s);
    assert.ok(transitionCurve(s, 0.5).x <= transitionCurve(s, 0.9).x, s);
  }
  assert.ok(transitionCurve('echoOut', 0.6).echo > 0.4);
  assert.equal(transitionCurve('echoOut', 0.8).stopOut, true);
  assert.ok(transitionCurve('filter', 0.7).filter > 0.3);
});
