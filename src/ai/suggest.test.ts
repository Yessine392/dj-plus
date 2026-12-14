import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoDirection, keyRescue, suggestNext, tempoPct, type Candidate } from './suggest.ts';

const lib: Candidate[] = [
  { id: 'same', title: 'Same', bpm: 124, key: '8A', energy: 6 },
  { id: 'up', title: 'Up', bpm: 125, key: '9A', energy: 7 },
  { id: 'down', title: 'Down', bpm: 122, key: '7A', energy: 4.5 },
  { id: 'clash', title: 'Clash', bpm: 124, key: '3B', energy: 6 },
  { id: 'fixable', title: 'Fixable', bpm: 124, key: '3A', energy: 6.5 },
  { id: 'dnb', title: 'DnB', bpm: 174, key: '8A', energy: 9 },
  { id: 'half', title: 'Half', bpm: 62, key: '8A', energy: 6 },
];
const ref = { bpm: 124, key: '8A', energy: 6 };

test('tempoPct allows half and double time', () => {
  assert.equal(tempoPct(124, 124), 0);
  assert.equal(tempoPct(124, 62), 0);
  assert.ok(Math.abs(tempoPct(124, 128) + 3.1) < 0.1);
});

test('keyRescue finds a small key shift that fixes a clash', () => {
  assert.deepEqual(keyRescue('8A', '9A'), { shift: 0, harmony: 'compatible' });
  const r = keyRescue('8A', '3A');
  assert.notEqual(r.shift, 0);
  assert.ok(r.harmony === 'perfect' || r.harmony === 'compatible');
});

test('build mode prefers a compatible step up in energy', () => {
  const [best] = suggestNext(lib, ref, { mode: 'build' });
  assert.equal(best.id, 'up');
  assert.ok(best.reasons.includes('compatibleKey'));
  assert.ok(best.reasons.includes('energyUp'));
});

test('cool mode prefers going down', () => {
  assert.equal(suggestNext(lib, ref, { mode: 'cool' })[0].id, 'down');
});

test('clashing keys and far tempos rank last; fixable ones come with a key shift', () => {
  const all = suggestNext(lib, ref, { mode: 'keep', limit: 10 });
  const ids = all.map((s) => s.id);
  assert.ok(ids.indexOf('clash') > ids.indexOf('same'));
  assert.ok(ids.indexOf('dnb') > ids.indexOf('same'));
  const fix = all.find((s) => s.id === 'fixable')!;
  assert.notEqual(fix.keyShift, 0);
  assert.ok(fix.reasons.includes('keyShift'));
  const half = all.find((s) => s.id === 'half')!;
  assert.ok(half.reasons.includes('sameTempo') || half.reasons.includes('halfTime'));
});

test('excludes played tracks and penalises the same artist', () => {
  const withArtists: Candidate[] = [
    { id: 'a', title: 'A', artist: 'Kay', bpm: 124, key: '8A', energy: 6 },
    { id: 'b', title: 'B', artist: 'Lou', bpm: 124, key: '8A', energy: 6 },
  ];
  const out = suggestNext(withArtists, { ...ref, artist: 'kay' }, { mode: 'keep' });
  assert.equal(out[0].id, 'b');
  assert.deepEqual(suggestNext(withArtists, ref, { exclude: new Set(['a', 'b']) }), []);
});

test('opening a set favours a mid-energy track', () => {
  const [first] = suggestNext(lib, null);
  assert.ok(['same', 'half', 'fixable', 'down'].includes(first.id));
});

test('auto direction warms up, then breathes after a long peak', () => {
  assert.equal(autoDirection([], 5), 'build');
  assert.equal(autoDirection([8, 8.2, 8.5], 60), 'cool');
  assert.equal(autoDirection([6, 4.5], 60), 'build');
  assert.equal(autoDirection([6, 6.5], 60), 'keep');
});
