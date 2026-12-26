// The extension beside the document's name in the title: the file's own, for the kinds that open any extension (text files and HTML pages).

import type { Page } from '@playwright/test';
import { boxOf, expect, test } from '../fixtures';

test('the title shows a text file’s and an HTML page’s own extension', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const chip = page.locator('.wm-format-chip:visible');
  for (const [name, text, shown] of [
    ['Notes.txt', 'plain text', '.txt'],
    ['main.py', 'print(1)', '.py'],
    ['Plan.html', '<!doctype html><title>Plan</title><style>body{color:red}</style><p>A page</p><script>1</script>', '.html'],
  ] as const) {
    await page.evaluate(async ([path, content]) => window.golem.doc.open(`local:${await window.golem.vault.store(path, content)}`), [name, text] as const);
    await expect.poll(async () => (await page.evaluate(() => window.golem.state() as { name?: string; documentName?: string })) && page.title()).toContain(name.split('.')[0]!);
    // Its visible text, without the full name of the format kept for screen readers.
    await expect.poll(() => chip.evaluate((el) => (el as HTMLElement).innerText.trim())).toBe(shown);
    await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  }
});

test('a text file with an extension the app doesn’t know shows it once, beside the name, and keeps it when the name is changed there', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await page.evaluate(async () => window.golem.doc.open(`local:${await window.golem.vault.store('config.env', 'A=1')}`));
  const chip = page.locator('.wm-format-chip:visible');
  const title = page.getByLabel('Document name');
  await expect(title).toHaveValue('config');
  await expect.poll(() => chip.evaluate((el) => (el as HTMLElement).innerText.trim())).toBe('.env');
  await expect.poll(() => page.title()).toContain('config.env');
  await title.click();
  await title.fill('settings');
  await page.keyboard.press('Enter');
  await expect(title).toHaveValue('settings');
  await expect.poll(() => chip.evaluate((el) => (el as HTMLElement).innerText.trim())).toBe('.env');
  await expect.poll(() => page.title()).toContain('settings.env');
});

/** The lowest row with ink (dark pixels) in a part of the page, in page pixels. */
async function inkBottom(page: Page, x: number, width: number, y: number, height: number): Promise<number> {
  const shot = await page.screenshot({ clip: { x, y, width, height } });
  const row = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let last = -1;
    for (let i = 0; i < data.length; i += 4) if (data[i]! < 130) last = Math.floor(i / 4 / image.width);
    return last;
  }, `data:image/png;base64,${shot.toString('base64')}`);
  expect(row).toBeGreaterThanOrEqual(0);
  return y + row;
}

test('the extension sits on the name’s baseline', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  // The same letters on both sides, so their lowest pixels compare exactly.
  await page.evaluate(async () => window.golem.doc.open(`local:${await window.golem.vault.store('txt.txt', 'text')}`));
  const chip = page.locator('.wm-doctitle .wm-format-chip .wm-dropdown-name');
  await expect(chip).toHaveText('.txt');
  await page.evaluate(() => document.fonts.ready);
  const name = await boxOf(page.locator('.wm-doctitle-input'));
  const extension = await boxOf(chip);
  const [top, height] = [Math.floor(name.y) + 2, Math.floor(name.height) - 4];
  expect(await inkBottom(page, extension.x + 5, extension.width - 5, top, height)).toBe(await inkBottom(page, name.x + 4, name.width - 7, top, height));
});
