import { BEAT_120, BEAT_126, deck, expect, importTracks, loadOnDeck, openLibrary, position, test } from './fixtures';

test.beforeEach(async ({ page }) => {
  // Skip the first-launch tutorial.
  await page.addInitScript(() => {
    if (!localStorage.getItem('djplus.settings.v1')) localStorage.setItem('djplus.settings.v1', JSON.stringify({ onboarded: true }));
  });
  await page.goto('/');
  await expect(page.getByText('DJ', { exact: false }).first()).toBeVisible();
});

test('l’application démarre avec deux decks vides', async ({ page }) => {
  for (const id of ['A', 'B'] as const) {
    await expect(deck(page, id).getByText('＋ Charger un morceau')).toBeVisible();
    await expect(deck(page, id).getByText('--.-', { exact: true })).toBeVisible();
  }
  for (const label of ['AUTO DJ', 'REC', 'SAMPLER']) await expect(page.getByText(label, { exact: true })).toBeVisible();
  // Phones keep SET / MIDI / MIXES in the ☰ menu; wide screens show them in the bar.
  if ((page.viewportSize()?.width ?? 0) >= 700) await expect(page.getByText('SET', { exact: true })).toBeVisible();
  else await expect(page.getByLabel('Ouvrir le menu')).toBeVisible();
});

test('import de fichiers : BPM et tonalité détectés dans la bibliothèque', async ({ page }) => {
  await openLibrary(page, 'A');
  await expect(page.getByText(/Aucun morceau pour l’instant/)).toBeVisible();
  await importTracks(page, [BEAT_120, BEAT_126]);
  await expect(page.getByText('120', { exact: true })).toBeVisible();
  await expect(page.getByText('126', { exact: true })).toBeVisible();
  // Both tracks are built on an A minor chord: Camelot 8A.
  await expect(page.getByText('8A', { exact: true })).toHaveCount(2);
  await expect(page.getByText(/Analyse BPM/)).toBeHidden();
  // Search filters the list.
  await page.getByPlaceholder(/Rechercher parmi 2 morceaux/).fill('126');
  await expect(page.getByText('Beat 120', { exact: true })).toBeHidden();
  await expect(page.getByText('Beat 126', { exact: true })).toBeVisible();
});

test('la liste ne bouge pas sous le doigt quand l’analyse se termine', async ({ page }) => {
  // Regression: the "Analyse BPM" banner sat above the list and vanished when
  // the analysis ended, so the rows jumped up and a tap at that moment missed
  // (or loaded the track below).
  await openLibrary(page, 'A');
  await importTracks(page, [BEAT_120]);
  const row = page.getByText('Beat 120', { exact: true });
  await expect(page.getByText(/Analyse BPM/)).toBeVisible();
  const during = await row.boundingBox();
  await expect(page.getByText(/Analyse BPM/)).toBeHidden();
  const after = await row.boundingBox();
  expect(after?.y).toBe(during?.y);
  await row.click();
  await expect(page.getByText('Charger sur le deck')).toBeHidden();
  await expect(deck(page, 'A').getByText('Beat 120', { exact: true })).toBeVisible();
});

test('charger, lire et mettre en pause un morceau', async ({ page }) => {
  await loadOnDeck(page, 'A', BEAT_120, [BEAT_120]);
  await expect(deck(page, 'A').getByText(BEAT_120.artist!, { exact: true })).toBeVisible();
  await expect(deck(page, 'A').getByText('8A', { exact: true })).toBeVisible();
  const start = await position(page, 'A');

  await page.getByTestId('deck-A-play').click();
  await expect.poll(() => position(page, 'A'), { timeout: 10_000 }).toBeGreaterThan(start + 1);

  await page.getByTestId('deck-A-play').click();
  const paused = await position(page, 'A');
  await page.waitForTimeout(800);
  expect(await position(page, 'A')).toBeLessThanOrEqual(paused + 0.1);

  // The track that was played shows up in the set history.
  if ((page.viewportSize()?.width ?? 0) >= 700) {
    await expect(page.getByText('SET · 1', { exact: true })).toBeVisible();
    await page.getByText('SET · 1', { exact: true }).click();
  } else {
    await page.getByLabel('Ouvrir le menu').click();
    await page.getByRole('menuitem', { name: /Historique du set/ }).click();
  }
  await expect(page.getByText('Historique du set').last()).toBeVisible();
  await expect(page.getByText('Beat 120', { exact: true }).last()).toBeVisible();
});

test('SYNC cale le tempo du deck B sur le deck A', async ({ page }) => {
  await loadOnDeck(page, 'A', BEAT_120, [BEAT_120, BEAT_126]);
  await loadOnDeck(page, 'B', BEAT_126);
  await deck(page, 'B').getByText('SYNC', { exact: true }).click();
  await expect(deck(page, 'B').getByText('120.0', { exact: true })).toBeVisible();
});

test('la bibliothèque est conservée après rechargement de la page', async ({ page }) => {
  await openLibrary(page, 'A');
  await importTracks(page, [BEAT_120]);
  await expect(page.getByText('120', { exact: true })).toBeVisible();
  await page.reload();
  await openLibrary(page, 'A');
  await expect(page.getByText('Beat 120', { exact: true })).toBeVisible();
  // The analysis is cached: no new pass, the BPM is there straight away.
  await expect(page.getByText('120', { exact: true })).toBeVisible();
  await expect(page.getByText(/Analyse BPM/)).toBeHidden();
  // And the stored file still plays.
  await page.getByText('Beat 120', { exact: true }).click();
  await expect(deck(page, 'A').getByText('120.0', { exact: true })).toBeVisible();
});

test('un fichier illisible n’efface pas le morceau en place ni ses hot cues', async ({ page }) => {
  await loadOnDeck(page, 'A', BEAT_120, [BEAT_120]);
  const pad1 = deck(page, 'A').getByText('1', { exact: true }).first().locator('..');
  const bg = () => pad1.evaluate((el) => getComputedStyle(el).backgroundColor);
  const unset = await bg();
  await pad1.click();
  await expect.poll(bg).not.toBe(unset);
  const set = await bg();

  await openLibrary(page, 'A');
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('+ Importer').click();
  await (await chooser).setFiles([{ name: 'Broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('pas du son'.repeat(200)) }]);
  await page.getByText('Broken', { exact: true }).click();

  await expect(deck(page, 'A').getByText(/Fichier illisible/)).toBeVisible();
  await expect(deck(page, 'A').getByText('Beat 120', { exact: true })).toBeVisible();
  expect(await bg()).toBe(set);

  // Still there after a reload: the erased hot cues were not saved.
  await page.reload();
  await loadOnDeck(page, 'A', BEAT_120);
  await expect.poll(bg).toBe(set);
});

test('l’AUTO DJ saute un fichier illisible et lance le morceau suivant', async ({ page }) => {
  // Regression: the Auto DJ picked the same unreadable file again on every
  // tick, forever, and the set never started.
  await openLibrary(page, 'A');
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('+ Importer').click();
  await (await chooser).setFiles([{ name: 'Broken.wav', mimeType: 'audio/wav', buffer: Buffer.from('pas du son'.repeat(200)) }]);
  await expect(page.getByText('Broken', { exact: true })).toBeVisible();
  await importTracks(page, [BEAT_120]);
  await expect(page.getByText(/Analyse BPM/)).toBeHidden();
  await page.getByRole('button', { name: 'Fermer', exact: true }).click();

  await page.getByText('AUTO DJ', { exact: true }).click();
  await expect(deck(page, 'A').getByText('Beat 120', { exact: true })).toBeVisible();
  await expect.poll(() => position(page, 'A'), { timeout: 10_000 }).toBeGreaterThan(1);
});

test('stems : séparation pendant la lecture, sans coupure', async ({ page }) => {
  await loadOnDeck(page, 'A', BEAT_120, [BEAT_120]);
  await page.getByTestId('deck-A-play').click();
  await deck(page, 'A').getByText('✂ STEMS', { exact: true }).click();
  await expect(deck(page, 'A').getByText(/^VOIX/)).toBeVisible({ timeout: 30_000 });
  // Still playing, on the stems now: the playhead keeps moving.
  const p = await position(page, 'A');
  await expect.poll(() => position(page, 'A'), { timeout: 10_000 }).toBeGreaterThan(p + 1);
  // Transposing goes through the time-stretched stem layers.
  const up = deck(page, 'A').getByText('♯ +1', { exact: true });
  if (!(await up.isVisible())) await deck(page, 'A').getByRole('tab', { name: 'EFFETS' }).click();
  await up.click();
  await expect(deck(page, 'A').getByText('+1', { exact: true })).toBeVisible();
  const q = await position(page, 'A');
  await expect.poll(() => position(page, 'A'), { timeout: 10_000 }).toBeGreaterThan(q + 1);
});
