import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FFT } from './fft.ts';
import { binMasks, dspSeparator, stemGains, stemTransitionLevels, STEM_NAMES, type StemSet } from './stems.ts';

const SR = 44100;

function rms(a: Float32Array, from = 0, to = a.length) {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / Math.max(1, to - from));
}

function energy(st: StemSet) {
  const mid = (p: [Float32Array, Float32Array]) => (rms(p[0]) + rms(p[1])) / 2;
  return { vocals: mid(st.vocals), drums: rms(st.drums), bass: rms(st.bass), inst: mid(st.inst) };
}

test('FFT round trip', () => {
  const n = 64;
  const f = new FFT(n);
  const re = new Float64Array(n).map((_, i) => Math.sin(i) + (i % 5));
  const im = new Float64Array(n);
  const orig = re.slice();
  f.transform(re, im);
  f.transform(re, im, true);
  for (let i = 0; i < n; i++) assert.ok(Math.abs(re[i] / n - orig[i]) < 1e-9);
});

test('masks never exceed 1 in total', () => {
  for (const [h, p, c, fr] of [[1, 0, 1, 60], [0, 1, 1, 60], [1, 1, 1, 1000], [1, 0, 1, 1000], [1, 0, -1, 1000], [0, 0, 0, 0]]) {
    const m = binMasks(h, p, c, fr);
    const sum = m.drums + m.bass + m.vocals;
    assert.ok(sum <= 1 + 1e-9 && m.drums >= 0 && m.bass >= 0 && m.vocals >= 0, JSON.stringify(m));
  }
});

test('stems add up to the original', async () => {
  const len = SR * 2;
  const L = new Float32Array(len).map((_, i) => Math.sin(i * 0.01) * 0.5 + Math.sin(i * 0.31) * 0.2);
  const R = new Float32Array(len).map((_, i) => Math.sin(i * 0.013) * 0.4 + ((i % 9000) < 200 ? 0.6 : 0));
  const st = await dspSeparator.separate([L, R], SR);
  let err = 0;
  for (let i = 0; i < len; i++) {
    err = Math.max(err, Math.abs(st.inst[0][i] + st.drums[i] + st.bass[i] + st.vocals[0][i] - L[i]));
    err = Math.max(err, Math.abs(st.inst[1][i] + st.drums[i] + st.bass[i] + st.vocals[1][i] - R[i]));
  }
  assert.ok(err < 1e-4, `reconstruction error ${err}`);
});

test('sustained low note goes to bass', async () => {
  const len = SR * 3;
  const x = new Float32Array(len).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 55 * i) / SR));
  const e = energy(await dspSeparator.separate([x, x], SR));
  assert.ok(e.bass > 0.25 && e.bass > 3 * Math.max(e.drums, e.vocals, e.inst), JSON.stringify(e));
});

test('short clicks go to drums', async () => {
  const len = SR * 3;
  const x = new Float32Array(len);
  for (let t = 0; t < len; t += SR / 2) for (let i = 0; i < 300 && t + i < len; i++) x[t + i] = (Math.random() * 2 - 1) * Math.exp(-i / 60);
  const e = energy(await dspSeparator.separate([x, x], SR));
  assert.ok(e.drums > 2 * Math.max(e.bass, e.vocals, e.inst), JSON.stringify(e));
});

test('centred mid-range tone goes to vocals, hard-panned one to instruments', async () => {
  const len = SR * 3;
  const tone = (i: number) => 0.4 * Math.sin((2 * Math.PI * 660 * i) / SR);
  const c = new Float32Array(len).map((_, i) => tone(i));
  const centred = energy(await dspSeparator.separate([c, c], SR));
  assert.ok(centred.vocals > 3 * centred.inst, JSON.stringify(centred));
  const zero = new Float32Array(len);
  const panned = energy(await dspSeparator.separate([c, zero], SR));
  assert.ok(panned.inst > 3 * panned.vocals, JSON.stringify(panned));
});

test('mute / solo gains', () => {
  const lv = { vocals: 1, drums: 0.5, bass: 1, inst: 1 };
  const none = { vocals: false, drums: false, bass: false, inst: false };
  assert.deepEqual(stemGains(lv, { ...none, vocals: true }, null), { vocals: 0, drums: 0.5, bass: 1, inst: 1 });
  assert.deepEqual(stemGains(lv, none, 'bass'), { vocals: 0, drums: 0, bass: 1, inst: 0 });
});

test('stem transition swaps the basses at once and never stacks two voices', () => {
  for (let k = 0; k <= 1.0001; k += 0.01) {
    const l = stemTransitionLevels(k);
    assert.ok(l.out.bass + l.in.bass === 1, `bass at ${k}`);
    assert.ok(Math.min(l.out.vocals, l.in.vocals) < 0.01, `vocals at ${k}`);
  }
  const s = stemTransitionLevels(0);
  const e = stemTransitionLevels(1);
  for (const n of STEM_NAMES) {
    assert.equal(s.out[n], 1);
    assert.equal(s.in[n], 0);
    assert.equal(e.in[n], 1);
    assert.equal(e.out[n], 0);
  }
});

test('separation speed (informative)', async () => {
  const len = SR * 60;
  const L = new Float32Array(len).map((_, i) => Math.sin(i * 0.02) * 0.3 + (Math.random() - 0.5) * 0.05);
  const t0 = Date.now();
  await dspSeparator.separate([L, L], SR);
  const ms = Date.now() - t0;
  console.log(`1 min of stereo audio separated in ${ms} ms`);
  assert.ok(ms < 60000);
});
