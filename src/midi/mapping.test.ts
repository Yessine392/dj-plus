import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assign, controlFor, describeKey, midiKey, MIDI_ACTIONS, parseMidi } from './mapping.ts';

test('parses notes and CCs', () => {
  assert.deepEqual(parseMidi([0x91, 36, 127]), { kind: 'note', channel: 1, number: 36, value: 1, pressed: true });
  assert.equal(parseMidi([0x90, 36, 0])?.pressed, false);
  assert.equal(parseMidi([0x80, 36, 64])?.pressed, false);
  const cc = parseMidi([0xb0, 7, 64]);
  assert.equal(cc?.kind, 'cc');
  assert.ok(Math.abs(cc!.value - 64 / 127) < 1e-9);
  assert.equal(parseMidi([0xf8]), null);
  assert.equal(parseMidi([0xe0, 0, 64]), null);
});

test('assign keeps one control per action and one action per control', () => {
  let m = assign({}, 'cc:0:7', 'A.volume');
  m = assign(m, 'cc:0:8', 'A.volume');
  assert.deepEqual(m, { 'cc:0:8': 'A.volume' });
  m = assign(m, 'cc:0:8', 'B.volume');
  assert.deepEqual(m, { 'cc:0:8': 'B.volume' });
  assert.equal(controlFor(m, 'B.volume'), 'cc:0:8');
  assert.equal(controlFor(m, 'A.volume'), null);
});

test('keys and labels', () => {
  assert.equal(midiKey({ kind: 'note', channel: 2, number: 60 }), 'note:2:60');
  assert.equal(describeKey('note:2:60'), 'Note 60 · canal 3');
  assert.equal(new Set(MIDI_ACTIONS.map((a) => a.id)).size, MIDI_ACTIONS.length);
});
