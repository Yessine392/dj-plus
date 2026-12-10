import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration, parseLine, parseTrackList, splitCsvLine } from './textImport.ts';

test('csv splitter handles quotes', () => {
  assert.deepEqual(splitCsvLine('"a, b","say ""hi""",c', ','), ['a, b', 'say "hi"', 'c']);
});

test('Exportify CSV (Spotify)', () => {
  const csv = [
    '"Track URI","Track Name","Album Name","Artist Name(s)","Release Date","Duration (ms)","Popularity","ISRC"',
    '"spotify:track:1","One More Time","Discovery","Daft Punk","2001-03-12","320357","80","GBDUW0000059"',
    '"spotify:track:2","Titanium (feat. Sia)","Nothing but the Beat","David Guetta,Sia","2011","245040","70",""',
  ].join('\n');
  const t = parseTrackList(csv);
  assert.equal(t.length, 2);
  assert.deepEqual(t[0], { title: 'One More Time', artist: 'Daft Punk', durationSec: 320.357, isrc: 'GBDUW0000059' });
  assert.equal(t[1].artist, 'David Guetta,Sia');
  assert.equal(t[1].isrc, undefined);
});

test('TuneMyMusic-like CSV with ; separator', () => {
  const t = parseTrackList('Track name;Artist name;Album\nStrobe;deadmau5;For Lack\n');
  assert.deepEqual(t, [{ title: 'Strobe', artist: 'deadmau5', durationSec: 0, isrc: undefined }]);
});

test('plain lines', () => {
  assert.deepEqual(parseLine('1. Daft Punk – One More Time (5:20)'), { title: 'One More Time', artist: 'Daft Punk', durationSec: 320 });
  assert.deepEqual(parseLine('Strobe by deadmau5'), { title: 'Strobe', artist: 'deadmau5', durationSec: 0 });
  assert.deepEqual(parseLine('- Aya Nakamura - Djadja'), { title: 'Djadja', artist: 'Aya Nakamura', durationSec: 0 });
  assert.equal(parseLine('just some words'), null);
  const t = parseTrackList('Daft Punk - Around The World\n\nPNL - Au DD 4:32\nnope');
  assert.equal(t.length, 2);
  assert.equal(t[1].durationSec, 272);
});

test('durations', () => {
  assert.equal(parseDuration('1:02:03'), 3723);
  assert.equal(parseDuration('245040', 'Duration (ms)'), 245.04);
  assert.equal(parseDuration('245'), 245);
});
