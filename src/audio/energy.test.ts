import { test } from 'node:test';
import assert from 'node:assert/strict';
import { energyProfile } from './energy.ts';

const SR = 22050;

/** Soft pad: a quiet low sine. */
function pad(seconds: number, amp = 0.08) {
  const x = new Float32Array(SR * seconds);
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * 110 * i) / SR);
  return x;
}

/** Club loop: loud kick every beat + noisy hats on 16ths. */
function club(seconds: number, bpm = 128, amp = 0.7) {
  const x = new Float32Array(SR * seconds);
  const beat = (60 / bpm) * SR;
  let seed = 7;
  for (let i = 0; i < x.length; i++) {
    const inBeat = i % beat;
    const kick = inBeat < SR * 0.12 ? Math.sin((2 * Math.PI * 55 * inBeat) / SR) * Math.exp(-inBeat / (SR * 0.05)) : 0;
    const in16 = i % (beat / 4);
    seed = (seed * 16807) % 2147483647;
    const hat = in16 < SR * 0.03 ? ((seed / 2147483647) * 2 - 1) * 0.5 * Math.exp(-in16 / (SR * 0.01)) : 0;
    x[i] = amp * (kick + hat);
  }
  return x;
}

test('a driving club loop has more energy than a quiet pad', () => {
  const calm = energyProfile(pad(40), SR, 90);
  const hot = energyProfile(club(40), SR, 128);
  assert.ok(hot.energy > calm.energy + 3, `${hot.energy} vs ${calm.energy}`);
  assert.ok(hot.energy <= 10 && calm.energy >= 1);
});

test('finds the intro and the outro of a track', () => {
  // 32 s quiet intro, 64 s full, 32 s quiet outro.
  const x = new Float32Array(SR * 128);
  x.set(pad(32), 0);
  x.set(club(64), SR * 32);
  x.set(pad(32), SR * 96);
  const p = energyProfile(x, SR, 128);
  assert.ok(Math.abs(p.introEnd - 32) <= p.segment, `intro ${p.introEnd}`);
  assert.ok(Math.abs(p.outroStart - 96) <= p.segment, `outro ${p.outroStart}`);
  assert.ok(p.curve.length > 0 && p.curve.length <= 48);
  assert.equal(Math.max(...p.curve), 1);
});

test('silence and tiny inputs do not crash', () => {
  assert.equal(energyProfile(new Float32Array(10), SR).energy, 1);
  const s = energyProfile(new Float32Array(SR * 5), SR);
  assert.ok(s.energy >= 1 && s.energy <= 2);
});
