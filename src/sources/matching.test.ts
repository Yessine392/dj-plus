import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestMatch, matchScore, normalize, searchQuery, versionTag } from './matching.ts';

const want = { title: 'One More Time', artist: 'Daft Punk', durationSec: 320 };

test('normalize strips accents, feat and noise', () => {
  assert.equal(normalize('Désolé (feat. Nekfeu) [Official Video]'), 'desole');
  assert.equal(normalize('Titre ft. Quelqu un'), 'titre');
});

test('versionTag keeps remix info', () => {
  assert.equal(versionTag('Strobe (Club Edit)'), 'club edit');
  assert.equal(versionTag('Strobe'), '');
});

test('exact match scores high', () => {
  assert.ok(matchScore(want, { title: 'One More Time', artist: 'Daft Punk', durationSec: 321 }) > 0.9);
});

test('artist inside SoundCloud title is recognised', () => {
  assert.ok(matchScore(want, { title: 'Daft Punk - One More Time', artist: 'random uploader', durationSec: 318 }) >= 0.6);
});

test('different remix is penalised', () => {
  const orig = matchScore(want, { title: 'One More Time', artist: 'Daft Punk', durationSec: 320 });
  const remix = matchScore(want, { title: 'One More Time (Someone Remix)', artist: 'Daft Punk', durationSec: 330 });
  assert.ok(remix < orig);
});

test('bestMatch rejects unrelated tracks', () => {
  assert.equal(bestMatch(want, [{ title: 'Around The World', artist: 'Someone', durationSec: 200 }]), null);
  const m = bestMatch(want, [
    { title: 'Around The World', artist: 'Daft Punk', durationSec: 429 },
    { title: 'One More Time', artist: 'Daft Punk', durationSec: 320 },
  ]);
  assert.equal(m?.item.title, 'One More Time');
});

test('searchQuery uses main artist only', () => {
  assert.equal(searchQuery({ title: 'Song (feat. B)', artist: 'A, C', durationSec: 0 }), 'A Song');
});

test('same ISRC wins even with a messy title', async () => {
  const { matchScore: ms } = await import('./matching.ts');
  assert.equal(ms({ ...want, isrc: 'GB-DUW-00-00059' }, { title: 'track 01', artist: 'x', durationSec: 0, isrc: 'gbduw0000059' }), 1);
});

test('interleave alternates sources and drops duplicates', async () => {
  const { interleave } = await import('./matching.ts');
  const a = [
    { title: 'One', artist: 'X', durationSec: 100 },
    { title: 'Two', artist: 'X', durationSec: 100 },
  ];
  const b = [
    { title: 'one', artist: 'x', durationSec: 101 },
    { title: 'Three', artist: 'Y', durationSec: 100 },
  ];
  assert.deepEqual(
    interleave([a, b]).map((t) => t.title),
    ['One', 'Two', 'Three'],
  );
});

test('extended / original mix count as the same track', async () => {
  const { matchScore: ms, MATCH_THRESHOLD } = await import('./matching.ts');
  const w = { title: 'Night Drive', artist: 'Lumen', durationSec: 0 };
  assert.ok(ms(w, { title: 'Night Drive (Extended Mix)', artist: 'Lumen', durationSec: 372 }) >= MATCH_THRESHOLD);
});
