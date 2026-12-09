import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesQuery, pickNext, queryLibrary, type LibItem } from './query.ts';

const lib: LibItem[] = [
  { id: '1', title: 'Désert', artist: 'Émile', addedAt: 1, bpm: 124, key: '8A' },
  { id: '2', title: 'Alpha', artist: 'Zed', addedAt: 2, bpm: 128, key: '9A' },
  { id: '3', title: 'Bravo', artist: 'Kay', addedAt: 3, bpm: 174, key: '3B' },
  { id: '4', title: 'Charlie', artist: 'Lou', addedAt: 4, bpm: 64, key: '8B' },
  { id: '5', title: 'Delta', addedAt: 5 },
];

test('search ignores accents and case, all words must match', () => {
  assert.ok(matchesQuery(lib[0], 'desert emile'));
  assert.ok(!matchesQuery(lib[0], 'desert zed'));
  assert.ok(matchesQuery(lib[0], '  '));
});

test('sorts', () => {
  assert.deepEqual(queryLibrary(lib, { sort: 'added' }).map((t) => t.id), ['5', '4', '3', '2', '1']);
  assert.deepEqual(queryLibrary(lib, { sort: 'title' }).map((t) => t.id), ['2', '3', '4', '5', '1']);
  assert.deepEqual(queryLibrary(lib, { sort: 'bpm' }).map((t) => t.id), ['4', '1', '2', '3', '5']);
  assert.deepEqual(queryLibrary(lib, { sort: 'key' }).map((t) => t.id), ['3', '1', '4', '2', '5']);
});

test('compatible filter keeps harmonic tracks at a close tempo, best first', () => {
  const ids = queryLibrary(lib, { compatibleWith: { bpm: 126, key: '8A' } }).map((t) => t.id);
  // 1: same key; 2: +1; 4: relative major at half tempo (64*2=128); 3: clashes and too fast; 5: unknown kept last
  assert.deepEqual(ids, ['1', '2', '4', '5']);
});

test('pickNext prefers a compatible unplayed track, then the closest', () => {
  const target = { bpm: 124, key: '8A' };
  assert.equal(pickNext(lib, target, new Set(['1']))?.id, '2');
  assert.equal(pickNext(lib, target, new Set(['1', '2', '4', '5']))?.id, '3');
  assert.equal(pickNext(lib, null, new Set(['1']))?.id, '2');
  assert.equal(pickNext(lib, target, new Set(lib.map((t) => t.id))), null);
});
