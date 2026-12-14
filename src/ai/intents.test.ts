import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findTrack, parseIntent } from './intents.ts';
import { sanitizeActions } from './actions.ts';

const lib = [
  { id: '1', title: 'One More Time', artist: 'Daft Punk' },
  { id: '2', title: 'Désert', artist: 'Émile' },
];

test('French and English commands', () => {
  assert.equal(parseIntent('Monte l’énergie !', lib).id, 'build');
  assert.equal(parseIntent('calme le jeu', lib).id, 'cool');
  assert.equal(parseIntent('what should I play next?', lib).id, 'suggest');
  assert.equal(parseIntent('Que jouer ensuite ?', lib).id, 'suggest');
  assert.equal(parseIntent("lance l'auto dj", lib).id, 'autoOn');
  assert.equal(parseIntent('stop auto dj', lib).id, 'autoOff');
  assert.equal(parseIntent('analyse mon set', lib).id, 'review');
  assert.equal(parseIntent('sync', lib).id, 'sync');
  assert.equal(parseIntent('blabla', lib).id, 'unknown');
  assert.deepEqual(parseIntent('monte', lib).actions, [{ type: 'energyMode', mode: 'build' }, { type: 'suggest' }]);
});

test('play / load a track by name, on a deck', () => {
  const i = parseIntent('joue daft punk sur B', lib);
  assert.equal(i.id, 'play');
  assert.deepEqual(i.actions, [{ type: 'load', trackId: '1', deck: 'B' }]);
  assert.deepEqual(parseIntent('play desert', lib).actions, [{ type: 'load', trackId: '2', deck: null }]);
  assert.equal(parseIntent('joue Metallica', lib).id, 'notFound');
  assert.equal(findTrack(lib, 'emile')?.id, '2');
});

test('sanitizeActions keeps only safe, known actions', () => {
  const out = sanitizeActions(
    [
      { type: 'load', trackId: '1', deck: 'any' },
      { type: 'load', trackId: 'nope', deck: 'A' },
      { type: 'keyShift', deck: 'B', semitones: 12 },
      { type: 'keyShift', deck: 'B', semitones: -1 },
      { type: 'energyMode', mode: 'none' },
      { type: 'rm -rf' },
      { type: 'autoDj', on: true },
    ],
    new Set(['1']),
  );
  assert.deepEqual(out, [
    { type: 'load', trackId: '1', deck: null },
    { type: 'keyShift', deck: 'B', semitones: -1 },
    { type: 'autoDj', on: true },
  ]);
  assert.deepEqual(sanitizeActions('nope', new Set()), []);
});
