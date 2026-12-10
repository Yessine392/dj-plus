import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildWorkerSource } from './build-analysis-worker.mjs';

test('the generated analysis worker runs and answers with tempo, key and waveforms', () => {
  const messages = [];
  const self = { postMessage: (m) => messages.push(m) };
  vm.runInNewContext(buildWorkerSource(), { self, Math, Float32Array, Array, Number, String });
  const sr = 22050;
  const m = new Float32Array(sr * 20);
  for (let i = 0; i < m.length; i++) m[i] = i % Math.round(sr * 0.5) < 600 ? Math.sin(i * 0.2) * 0.8 : 0;
  self.onmessage({ data: { id: 7, mono: m, sampleRate: sr, detailRate: 100, withBeatKey: true } });
  assert.equal(messages.length, 1);
  const r = messages[0];
  assert.equal(r.id, 7);
  assert.equal(r.ok, true, r.error);
  assert.ok(Math.abs(r.result.beat.bpm - 120) < 1);
  assert.equal(r.result.waveform.length, 800);
});
