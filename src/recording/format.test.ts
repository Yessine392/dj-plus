import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clock,
  cueTime,
  deinterleave,
  fileSlug,
  formatCue,
  formatMixTracklist,
  isValidChapters,
  mixTracklist,
  PeakAccumulator,
  toInt16Interleaved,
  trackAt,
  wavHeader,
  wavSliceRange,
  type PlayedTrack,
} from './format.ts';

const t0 = 1_700_000_000_000;
const played = (id: string, sec: number, artist?: string): PlayedTrack => ({ id, title: `T${id}`, artist, bpm: 124, key: '8A', at: t0 + sec * 1000 });

test('mix tracklist: audible tracks at 0:00, then tracks started during the recording', () => {
  const history = [played('0', -300), played('1', -60), played('2', 95), played('3', 400), played('4', 2000)];
  const list = mixTracklist(history, t0, t0 + 1000 * 1000, [played('1', -60)]);
  assert.deepEqual(
    list.map((t) => [t.title, t.offset]),
    [
      ['T1', 0],
      ['T2', 95],
      ['T3', 400],
    ],
  );
});

test('clock and CUE times', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(725.9), '12:05');
  assert.equal(clock(3729), '1:02:09');
  assert.equal(cueTime(0), '00:00:00');
  assert.equal(cueTime(61.5), '01:01:38');
  assert.equal(cueTime(6000), '100:00:00');
});

test('text tracklist doubles as YouTube chapters', () => {
  const tracks = [
    { title: 'A', artist: 'X', bpm: 124, key: '8A', offset: 0 },
    { title: 'B', bpm: 0, key: null, offset: 95 },
    { title: 'C', artist: 'Z', bpm: 126, key: '9A', offset: 3700 },
  ];
  assert.equal(formatMixTracklist(tracks), '0:00 X - A\n1:35 B\n1:01:40 Z - C');
  assert.match(formatMixTracklist(tracks, { withDetails: true, title: 'Mix' }), /^Mix\n\n0:00 X - A {2}\[124 BPM · 8A\]/);
  assert.equal(isValidChapters(tracks), true);
  assert.equal(isValidChapters(tracks.slice(0, 2)), false);
  assert.equal(isValidChapters([tracks[0], { ...tracks[1], offset: 5 }, tracks[2]]), false);
  assert.equal(trackAt(tracks, 100)?.title, 'B');
  assert.equal(trackAt([{ ...tracks[0], offset: 10 }], 2), null);
});

test('CUE sheet', () => {
  const cue = formatCue([{ title: 'Say "hi"', artist: 'X', bpm: 0, key: null, offset: 61.5 }], { title: 'Mon mix', file: 'mon-mix.wav' });
  assert.equal(cue, 'PERFORMER "DJ +"\r\nTITLE "Mon mix"\r\nFILE "mon-mix.wav" WAVE\r\n  TRACK 01 AUDIO\r\n    TITLE "Say \'hi\'"\r\n    PERFORMER "X"\r\n    INDEX 01 01:01:38\r\n');
});

test('file names are safe', () => {
  assert.equal(fileSlug('Mix du 9 déc. 2026 — Été !'), 'mix-du-9-dec-2026-ete');
  assert.equal(fileSlug('***'), 'mix-djplus');
});

test('WAV header', () => {
  const h = wavHeader(48000, 2, 1000);
  const v = new DataView(h.buffer);
  assert.equal(String.fromCharCode(...h.slice(0, 4)), 'RIFF');
  assert.equal(v.getUint32(4, true), 1036);
  assert.equal(v.getUint16(22, true), 2);
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint32(28, true), 192000);
  assert.equal(v.getUint32(40, true), 1000);
});

test('16-bit conversion soft-clips and round-trips channels', () => {
  const pcm = toInt16Interleaved(new Float32Array([0, 0.5, 2, -3]), new Float32Array([1, -0.5, 0, 0]));
  assert.equal(pcm[0], 0);
  assert.equal(pcm[2], Math.round(0.5 * 32767));
  assert.ok(pcm[4] <= 32767 && pcm[4] > 32000);
  assert.ok(pcm[6] >= -32767 && pcm[6] < -32000);
  const { left, right } = deinterleave(pcm);
  assert.deepEqual([...left], [pcm[0], pcm[2], pcm[4], pcm[6]]);
  assert.deepEqual([...right], [pcm[1], pcm[3], pcm[5], pcm[7]]);
});

test('peaks stay bounded on long recordings', () => {
  const acc = new PeakAccumulator(100);
  const block = new Int16Array(4096 * 2).fill(16384);
  for (let i = 0; i < 2000; i++) acc.push(block);
  const peaks = acc.result();
  assert.ok(peaks.length <= 101 && peaks.length >= 50, `${peaks.length}`);
  assert.ok(peaks.every((p) => Math.abs(p - 0.5) < 0.01));
});

test('WAV slice is frame-aligned and clamped', () => {
  assert.deepEqual(wavSliceRange(48000, 2, 48000 * 4 * 60, 10, 30), { start: 44 + 48000 * 4 * 10, end: 44 + 48000 * 4 * 40, bytes: 48000 * 4 * 30 });
  assert.equal(wavSliceRange(48000, 2, 48000 * 4 * 20, 10, 30).bytes, 48000 * 4 * 10);
});
