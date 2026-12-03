// The Overview pane for what has no pages (ui/flowMap.ts): a text file's map, a workbook's sheet drawn small, and an audio or video
// file's time down the panel. Each is a scroll bar named for what it shows, drawn, and moved by a press and by the keys.

import { createHash } from 'node:crypto';
import type { Locator, Page } from '@playwright/test';
import { expect, test, type App } from '../fixtures';
import { buildPng, dropFile, importFile, text, waitForOpen } from '../files/helpers';
import { dropRecordedVideo, player, waitForMedia, wav } from '../media/helpers';

async function openOverview(app: App): Promise<void> {
  await app.page.evaluate(() => window.golem.panes.show('pages'));
  await app.idle();
}

/** Whether some piece of the map has been drawn with something other than the page's white. */
const drawn = (map: Locator): Promise<boolean> =>
  map.evaluate((el) =>
    [...el.querySelectorAll('canvas')].some((c) => {
      if (!c.width || !c.height) return false;
      const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) return true;
      return false;
    }),
  );

const cameraY = (page: Page) => page.evaluate(() => (window as unknown as { camera: { y: number } }).camera.y);

test.describe('The Overview pane for what has no pages', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
  });

  test('a text file: a map of its lines, which a press scrolls the file to', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    const lines = Array.from({ length: 3000 }, (_, i) => `Line ${i + 1}: the quick brown fox jumps over the lazy dog`).join('\n');
    await dropFile(page, text('Overview lines.txt', lines));
    await waitForOpen(app, 'Overview lines.txt');
    await openOverview(app);
    const map = page.getByRole('scrollbar', { name: 'File overview' });
    await expect(map).toBeVisible();
    await expect.poll(() => drawn(map)).toBe(true);
    expect(await cameraY(page)).toBeLessThan(10);
    // Near the bottom of the panel: the file scrolls a long way down.
    const box = (await map.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 10);
    await app.idle();
    await expect.poll(() => cameraY(page)).toBeGreaterThan(1000);
    await expect(map).not.toHaveAttribute('aria-valuenow', '0');
  });

  test('a workbook: its sheet drawn small, with a box over the cells in view that the keys move', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    const rows = ['Name,Amount', ...Array.from({ length: 2000 }, (_, i) => `Row ${i + 1},${i * 3}`)].join('\n');
    await dropFile(page, text('Overview rows.csv', rows));
    await waitForOpen(app, 'Overview rows.csv');
    await openOverview(app);
    const map = page.getByRole('scrollbar', { name: 'Sheet overview' });
    await expect(map).toBeVisible();
    await expect.poll(() => drawn(map), { timeout: 15_000 }).toBe(true);
    await expect(map).toHaveAttribute('aria-valuenow', '0');
    // Where A1's middle is drawn, down the canvas (above it, once scrolled away).
    const a1 = () => page.evaluate(() => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { y: number } | null } }).sheetEditor.pointOf(0, 0)?.y ?? null);
    await expect.poll(a1).toBeGreaterThan(0);
    // From the keyboard: End goes to the last rows, Home back to the first.
    await map.focus();
    await page.keyboard.press('End');
    await app.idle();
    await expect(map).toHaveAttribute('aria-valuenow', '100');
    await expect.poll(a1).toBeLessThan(0);
    await page.keyboard.press('Home');
    await app.idle();
    await expect(map).toHaveAttribute('aria-valuenow', '0');
    await expect.poll(a1).toBeGreaterThan(0);
  });

  test('a recording: its waveform down the panel, the box at the play position, a press a seek, and the time said', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await dropFile(page, wav('Overview tone.wav', 60));
    await waitForMedia(app, 'Overview tone.wav');
    await openOverview(app);
    const map = page.getByRole('scrollbar', { name: 'Timeline overview' });
    await expect(map).toBeVisible();
    await expect.poll(() => drawn(map), { timeout: 15_000 }).toBe(true);
    await expect(map).toHaveAttribute('aria-valuetext', '0 seconds');
    // Halfway down the panel: about half way through (a map taller than the panel moves through it as the file plays).
    const panel = (await map.boundingBox())!;
    await page.mouse.click(panel.x + panel.width / 2, panel.y + panel.height / 2);
    await expect.poll(async () => (await player(page)).currentTime).toBeGreaterThan(20);
    expect((await player(page)).currentTime).toBeLessThan(40);
    // The keys: End to the end, Home to the start, the arrows five seconds on.
    await map.focus();
    await page.keyboard.press('Home');
    await expect.poll(async () => (await player(page)).currentTime).toBeLessThan(1);
    await page.keyboard.press('ArrowDown');
    await expect.poll(async () => (await player(page)).currentTime).toBeGreaterThan(4);
    await expect(map).toHaveAttribute('aria-valuetext', /seconds/);
  });

  test('a recording being edited: the map follows each edit and its undo, and a press on it moves the cursor', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await dropFile(page, wav('Overview edit.wav', 12));
    await waitForMedia(app, 'Overview edit.wav');
    await openOverview(app);
    const map = page.getByRole('scrollbar', { name: 'Timeline overview' });
    await expect.poll(() => drawn(map), { timeout: 15_000 }).toBe(true);
    await app.menu('Audio', 'Edit Audio');
    const wave = page.getByRole('slider', { name: 'Waveform' });
    await expect(wave).toBeFocused();
    const picture = async (): Promise<string> => createHash('sha1').update(await map.screenshot()).digest('hex');
    // Settled: drawn from the editor's own waveform.
    await page.waitForTimeout(1000);
    const before = await picture();
    // The middle half taken out: the swells left are drawn down the whole panel.
    const box = (await wave.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.press('Delete');
    await expect(wave).toHaveAttribute('aria-valuemax', '6');
    await expect.poll(picture, { timeout: 10_000 }).not.toBe(before);
    await page.waitForTimeout(1000);
    const edited = await picture();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(wave).toHaveAttribute('aria-valuemax', '12');
    await expect.poll(picture, { timeout: 10_000 }).not.toBe(edited);
    // A press near the bottom: the editor's cursor goes near the end.
    const panel = (await map.boundingBox())!;
    await page.mouse.click(panel.x + panel.width / 2, panel.y + panel.height * 0.9);
    await expect.poll(async () => Number(await wave.getAttribute('aria-valuenow'))).toBeGreaterThan(8);
  });

  test('a video: a strip of its frames', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await dropRecordedVideo(page, 'Overview clip.webm', 7);
    await waitForMedia(app, 'Overview clip.webm');
    await openOverview(app);
    const map = page.getByRole('scrollbar', { name: 'Timeline overview' });
    await expect(map).toBeVisible();
    await expect.poll(() => drawn(map), { timeout: 20_000 }).toBe(true);
    expect(await page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-piece').count()).toBeGreaterThan(1);
  });

  test('a picture zoomed in: a box on its thumbnail over the part in view, and a press there moves the view to it', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    // Imported, it opens on its own (dropped onto the open document, it would go into it).
    await importFile(app, { name: 'Overview photo.png', buffer: buildPng(800, 600), mimeType: 'image/png' });
    await openOverview(app);
    const box = page.locator('.wm-pages-viewbox:not([hidden])');
    // All of it in view: no box.
    await expect(page.locator('.wm-pages-item').first()).toBeVisible();
    await expect(box).toHaveCount(0);
    for (let i = 0; i < 5; i++) await app.run('view.zoomIn');
    await app.idle();
    await expect(box).toHaveCount(1);
    // A press at the thumbnail's top left corner: the view goes there, and the box with it.
    const thumb = (await page.locator('.wm-pages-thumb').first().boundingBox())!;
    const before = (await box.boundingBox())!;
    await page.mouse.click(thumb.x + 2, thumb.y + 2);
    await app.idle();
    await expect.poll(async () => (await box.boundingBox())!.x).toBeLessThan(before.x - 2);
    expect((await box.boundingBox())!.y).toBeLessThanOrEqual(thumb.y + 2);
    // Zoomed back out: all of it in view again, and no box.
    for (let i = 0; i < 8; i++) await app.run('view.zoomOut');
    await app.idle();
    await expect(box).toHaveCount(0);
  });
});
