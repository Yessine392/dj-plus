import { BEAT_120, BEAT_126, deck, expect, loadOnDeck, position, test } from './fixtures';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('djplus.settings.v1')) localStorage.setItem('djplus.settings.v1', JSON.stringify({ onboarded: true }));
  });
  await page.goto('/');
  await expect(page.getByText('DJ', { exact: false }).first()).toBeVisible();
});

const LONG_120 = { ...BEAT_120, seconds: 60 };

test('le compagnon propose la suite, la charge et lance la transition prévue', async ({ page }) => {
  await loadOnDeck(page, 'A', LONG_120, [LONG_120, BEAT_126]);
  // Up next on B: the other track, with a one-tap load.
  await expect(page.getByText(/À suivre sur B/)).toBeVisible();
  await page.getByRole('button', { name: 'Charger sur B', exact: true }).click();
  await expect(deck(page, 'B').getByText('Beat 126', { exact: true })).toBeVisible();

  // Once A plays, the bar shows the planned transition.
  await page.getByTestId('deck-A-play').click();
  await expect(page.getByText(/Transition prévue → B/)).toBeVisible();
  const before = await position(page, 'B');
  await page.getByRole('button', { name: 'Lancer', exact: true }).click();
  await expect.poll(() => position(page, 'B'), { timeout: 10_000 }).toBeGreaterThan(before + 0.5);
});

test('le coach comprend les commandes simples sans réseau', async ({ page }) => {
  await page.getByTestId('ai-open').click();
  await page.getByTestId('ai-tab-chat').click();
  await page.getByTestId('ai-input').fill('lance l’auto dj');
  await page.getByTestId('ai-send').click();
  await expect(page.getByText('AUTO DJ activé : je m’occupe des enchaînements.')).toBeVisible();
  await expect(page.getByText('✓ AUTO DJ activé')).toBeVisible();
});

test('les questions libres passent par Claude (serveur) avec le contexte du set', async ({ page }) => {
  let sent: { lang?: string; messages?: { text: string }[]; context?: { library?: unknown[]; suggestions?: unknown[] } } = {};
  await page.route('**/api/ai', async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ reply: 'On monte doucement : passe sur un morceau un cran plus énergique.', actions: [{ type: 'energyMode', trackId: null, deck: null, on: false, mode: 'build', semitones: 0 }] }),
    });
  });
  await page.getByTestId('ai-open').click();
  await page.getByTestId('ai-tab-chat').click();
  await page.getByTestId('ai-input').fill('Comment je construis un warm-up de 30 minutes ?');
  await page.getByTestId('ai-send').click();
  await expect(page.getByText(/On monte doucement/)).toBeVisible();
  await expect(page.getByText('✓ Direction : Monter ↗')).toBeVisible();
  await expect(page.getByText(/Claude connecté/)).toBeVisible();
  expect(sent.lang).toBe('fr');
  expect(sent.messages?.at(-1)?.text).toContain('warm-up');
  expect(Array.isArray(sent.context?.library)).toBe(true);
  // The "Up next" tab shows the direction picker.
  await page.getByTestId('ai-tab-next').click();
  await expect(page.getByText('Direction du set')).toBeVisible();
});
