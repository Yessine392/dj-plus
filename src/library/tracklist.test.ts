import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTracklist } from './tracklist.ts';

test('formats a tracklist with offsets from the first track', () => {
  const t0 = 1_000_000;
  const out = formatTracklist(
    [
      { title: 'Nuit', artist: 'Demo', bpm: 124, key: '8A', at: t0 },
      { title: 'Brume', bpm: 126.4, key: null, at: t0 + 4 * 60_000 + 5_000 },
      { title: 'Long', artist: 'X', bpm: 0, key: '9B', at: t0 + 3600_000 + 61_000 },
    ],
    { withDetails: true },
  );
  assert.equal(
    out,
    ['Tracklist — DJ +', '', '01. 0:00  Demo - Nuit  [124 BPM · 8A]', '02. 4:05  Brume  [126 BPM]', '03. 1:01:01  X - Long  [? BPM · 9B]'].join('\n'),
  );
  assert.equal(formatTracklist([]), '');
});
