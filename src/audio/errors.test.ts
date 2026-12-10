import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadErrorMessage } from './errors.ts';

test('a file the browser cannot decode gets a French message', () => {
  assert.equal(loadErrorMessage(new Error('Unable to decode audio data')), 'Fichier illisible ou format non pris en charge');
  assert.equal(loadErrorMessage(new DOMException('x', 'EncodingError')), 'Fichier illisible ou format non pris en charge');
});

test('network failures and expired links are told apart', () => {
  assert.equal(loadErrorMessage(new TypeError('Failed to fetch')), 'Morceau inaccessible (réseau ou lien expiré)');
  assert.equal(loadErrorMessage('HTTP 403'), 'Morceau inaccessible (réseau ou lien expiré)');
});

test('other errors are shown as they are', () => {
  assert.equal(loadErrorMessage(new Error('Quota exceeded')), 'Quota exceeded');
});
