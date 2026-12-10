import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectLang, en, fr, translate, TIP_IDS, ONBOARDING_STEPS, type StringKey } from './strings.ts';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('English has exactly the French keys, none empty', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(fr).sort());
  for (const [k, v] of Object.entries(en)) assert.ok(v.trim().length > 0, k);
});

test('both languages use the same placeholders', () => {
  for (const k of Object.keys(fr) as StringKey[]) assert.deepEqual(placeholders(en[k]), placeholders(fr[k]), k);
});

test('every help zone and tutorial step has a title and a text', () => {
  const keys = new Set(Object.keys(fr));
  for (const id of TIP_IDS) {
    assert.ok(keys.has(`tip.${id}.title`), id);
    assert.ok(keys.has(`tip.${id}.text`), id);
  }
  for (let i = 1; i <= ONBOARDING_STEPS; i++) {
    assert.ok(keys.has(`ob.${i}.title`));
    assert.ok(keys.has(`ob.${i}.text`));
  }
});

test('translate fills placeholders and keeps unknown ones', () => {
  assert.equal(translate('fr', 'pl.found', { found: 3, total: 10 }), '3 / 10 trouvés sur SoundCloud');
  assert.equal(translate('en', 'autodj.next', { deck: 'B', title: 'Song' }), 'Next on B: Song');
  assert.equal(translate('en', 'autodj.next', { deck: 'B' }), 'Next on B: {title}');
});

test('detectLang picks French for fr-* and English otherwise', () => {
  assert.equal(detectLang(['fr-FR']), 'fr');
  assert.equal(detectLang(['fr_CA', 'en']), 'fr');
  assert.equal(detectLang(['de-DE', 'en-US']), 'en');
  assert.equal(detectLang(['es']), 'en');
  assert.equal(detectLang([undefined, 'FR']), 'fr');
});
