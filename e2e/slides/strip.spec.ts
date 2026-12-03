// The slide strip (the Overview pane, ui/pagesPanel.ts) follows the deck at once: slides added, moved and deleted show
// in their new places straight away, not after the strip's next redraw, and a hidden slide is marked there as in the
// main view, in its number and in its name for a screen reader.

import type { Page } from '@playwright/test';
import { expect, test } from '../files/fixtures';
import { dropFile, fixture, waitForOpen } from '../files/helpers';

interface SlidesState {
  slides: { title: string; hidden: boolean }[];
  current: number;
}

const state = (page: Page): Promise<SlidesState> => page.evaluate(() => (window as unknown as { slidesEditor: { state(): SlidesState } }).slidesEditor.state());

test.use({ sidebarDefault: true });

async function open(app: Parameters<typeof waitForOpen>[0], page: Page): Promise<void> {
  await app.goto('?doc=welcome');
  await dropFile(page, { ...fixture('slides/review.pptx'), name: 'review.pptx' });
  await waitForOpen(app, 'review.pptx');
  await expect.poll(async () => (await state(page))?.slides.length, { timeout: 20_000 }).toBe(2);
}

/** A short fingerprint of each thumbnail in the strip, in list order. */
const thumbs = (page: Page): Promise<string[]> =>
  page.locator('.wm-pages-item canvas').evaluateAll((canvases: HTMLCanvasElement[]) =>
    canvases.map((c) => {
      if (!c.width || !c.height) return 'empty';
      const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum = (sum * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7) >>> 0;
      return `${c.width}x${c.height}:${sum}`;
    }),
  );

test('slides moved in the deck change places in the strip at once', async ({ app, page }) => {
  await open(app, page);
  const items = page.locator('.wm-pages-item');
  await expect(items).toHaveCount(2);
  // Both thumbnails drawn, and different.
  await expect.poll(async () => new Set(await thumbs(page)).size).toBe(2);
  const before = await thumbs(page);
  await app.menu('Slide', 'Move Slide Down');
  await expect.poll(async () => (await state(page)).slides.map((s) => s.title)).toEqual(['Next steps', 'Quarterly review']);
  // Straight away (well inside the strip's redraw wait), not the old pictures in the old order.
  expect(await thumbs(page)).toEqual([before[1], before[0]]);
});

test('a hidden slide is marked in the strip, in its number and its name', async ({ app, page }) => {
  await open(app, page);
  await page.keyboard.press('PageDown');
  await expect.poll(async () => (await state(page)).current).toBe(1);
  await app.menu('Slide', 'Hide Slide');
  await expect.poll(async () => (await state(page)).slides[1].hidden).toBe(true);
  const strip = page.getByRole('listbox', { name: 'Pages' });
  await expect(strip.getByRole('option', { name: /hidden/i })).toHaveCount(1);
  await expect(page.locator('.wm-pages-item').nth(1).locator('.wm-pages-number')).toHaveText('2 (hidden)');
  await expect(page.locator('.wm-pages-item').nth(0).locator('.wm-pages-number')).toHaveText('1');
  await app.menu('Slide', 'Hide Slide');
  await expect.poll(async () => (await state(page)).slides[1].hidden).toBe(false);
  await expect(strip.getByRole('option', { name: /hidden/i })).toHaveCount(0);
});
