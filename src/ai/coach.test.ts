import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coachTips, type CoachSnap, type DeckSnap } from './coach.ts';

const deck = (p: Partial<DeckSnap> = {}): DeckSnap => ({ loaded: true, playing: false, bpm: 124, key: '8A', remaining: 200, low: 0, used: false, ...p });
const snap = (p: Partial<CoachSnap> = {}): CoachSnap => ({ A: deck(), B: deck(), crossfader: -1, autoDj: false, autoFade: false, libraryCount: 20, ...p });

test('empty library: invite to add tracks', () => {
  assert.equal(coachTips(snap({ libraryCount: 0 }))[0].id, 'emptyLibrary');
});

test('track ending with nothing ready on the other deck: load the suggestion', () => {
  const tips = coachTips(snap({ A: deck({ playing: true, remaining: 40 }), B: deck({ loaded: false }) }));
  assert.equal(tips[0].id, 'loadNext');
  assert.deepEqual(tips[0].action, { type: 'loadSuggestion', deck: 'B' });
});

test('next track ready and time is running out: start the transition; key clash gets a fix', () => {
  const tips = coachTips(snap({ A: deck({ playing: true, remaining: 15 }), B: deck({ key: '3A' }) }));
  assert.equal(tips[0].id, 'startNext');
  assert.equal(tips[0].level, 'warn');
  const clash = tips.find((t) => t.id === 'keyClash');
  assert.equal(clash?.action?.type, 'keyShift');
});

test('during a blend: tempo drift, key clash and two basslines', () => {
  const tips = coachTips(snap({ A: deck({ playing: true }), B: deck({ playing: true, bpm: 127, key: '2B' }), crossfader: 0 }));
  const ids = tips.map((t) => t.id);
  assert.ok(ids.includes('tempoDrift'));
  assert.ok(ids.includes('keyClash'));
  assert.ok(ids.includes('bassClash'));
  assert.deepEqual(tips.find((t) => t.id === 'tempoDrift')?.action, { type: 'sync', deck: 'B' });
});

test('stays quiet when all is fine or the Auto DJ drives', () => {
  assert.deepEqual(coachTips(snap({ A: deck({ playing: true }), B: deck() })), []);
  assert.deepEqual(coachTips(snap({ A: deck({ playing: true, remaining: 10 }), B: deck({ loaded: false }), autoDj: true })), []);
  assert.deepEqual(coachTips(snap({ A: deck({ playing: true }), B: deck({ playing: true, low: -26 }), crossfader: -1 })), []);
});
