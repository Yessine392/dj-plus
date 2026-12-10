import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKeyName } from './key.ts';

test('reads streaming-service key names', () => {
  assert.equal(parseKeyName('A minor'), '8A');
  assert.equal(parseKeyName('C major'), '8B');
  assert.equal(parseKeyName('B minor'), '10A');
  assert.equal(parseKeyName('A flat minor'), '1A');
  assert.equal(parseKeyName('F sharp major'), '2B');
  assert.equal(parseKeyName('C#m'), '12A');
  assert.equal(parseKeyName('Eb'), '5B');
  assert.equal(parseKeyName('Bb minor'), '3A');
  assert.equal(parseKeyName('8a'), '8A');
});

test('rejects garbage', () => {
  assert.equal(parseKeyName(''), null);
  assert.equal(parseKeyName(null), null);
  assert.equal(parseKeyName('H minor'), null);
  assert.equal(parseKeyName('13A'), null);
});
