import { test as base, expect, type Page } from '@playwright/test';
import { makeTrack } from './wav';

/** Each test fails if the page logs a JavaScript error or throws. */
export const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(`exception: ${e.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(`console: ${m.text()}`);
      });
      await use(errors);
      expect(errors, 'erreurs JavaScript dans la page').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export interface TestTrack {
  file: string;
  title: string;
  artist?: string;
  bpm: number;
  /** Length in seconds (24 by default). */
  seconds?: number;
}

export const BEAT_120: TestTrack = { file: 'Test Artist - Beat 120.wav', title: 'Beat 120', artist: 'Test Artist', bpm: 120 };
export const BEAT_126: TestTrack = { file: 'Beat 126.wav', title: 'Beat 126', bpm: 126 };

export const deck = (page: Page, id: 'A' | 'B') => page.getByTestId(`deck-${id}`);

/** "0:03.2 / -0:20.8" → 3.2 */
export async function position(page: Page, id: 'A' | 'B'): Promise<number> {
  const text = await deck(page, id).getByText(/^\d+:\d\d\.\d \/ -/).innerText();
  const [m, s] = text.split(' / ')[0].split(':');
  return Number(m) * 60 + Number(s);
}

export async function openLibrary(page: Page, id: 'A' | 'B') {
  await page.getByTestId(`deck-${id}-load`).click();
  await expect(page.getByText('Charger sur le deck')).toBeVisible();
}

/** Imports generated tracks through the library's "+ Importer" file picker. */
export async function importTracks(page: Page, tracks: TestTrack[]) {
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('+ Importer').click();
  await (await chooser).setFiles(tracks.map((t) => ({ name: t.file, mimeType: 'audio/wav', buffer: makeTrack({ bpm: t.bpm, seconds: t.seconds }) })));
  for (const t of tracks) await expect(page.getByText(t.title, { exact: true })).toBeVisible();
}

/** Opens the library of a deck, imports the tracks if needed, and loads one. */
export async function loadOnDeck(page: Page, id: 'A' | 'B', track: TestTrack, importFirst: TestTrack[] = []) {
  await openLibrary(page, id);
  if (importFirst.length) await importTracks(page, importFirst);
  await page.getByText(track.title, { exact: true }).click();
  await expect(page.getByText('Charger sur le deck')).toBeHidden();
  await expect(deck(page, id).getByText(track.title, { exact: true })).toBeVisible();
  await expect(deck(page, id).getByText(track.bpm.toFixed(1), { exact: true })).toBeVisible();
}
