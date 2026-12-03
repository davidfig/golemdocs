// Menus offer only what does something for the open kind, grouped the same way (QA 6.15).

import type { Page } from '@playwright/test';
import { expect, test, type App } from '../fixtures';
import { makePdf, openPdf } from '../pdf/helpers';
import { choose, menuRow, menuTitle, openMenu } from './helpers';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function importFile(app: App, file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const chooser = app.page.waitForEvent('filechooser');
  await choose(app, 'File', 'Import…');
  await (await chooser).setFiles(file);
}

/** The open drop-down's rows, split into its groups at each divider. */
const groups = (page: Page, title: string): Promise<string[][]> =>
  page.evaluate((title) => {
    const menu = [...document.querySelectorAll<HTMLElement>('.wm-menu[role=menu]')].find((m) => m.getAttribute('aria-label') === title);
    const out: string[][] = [[]];
    for (const child of menu?.children ?? []) {
      if (child.classList.contains('wm-sep')) out.push([]);
      else if (child.classList.contains('wm-item')) out[out.length - 1].push(child.querySelector('span.label')?.textContent ?? '');
    }
    return out;
  }, title);

test('a picture’s View menu has no page views, ruler or formatting marks, and it has no Insert menu', async ({ app, page }) => {
  await app.blank();
  await importFile(app, { name: 'dot.png', mimeType: 'image/png', buffer: PNG });
  await expect(menuTitle(app, 'Picture')).toBeVisible({ timeout: 20_000 });
  await openMenu(app, 'View');
  for (const label of ['Print Layout', 'Flow', 'Page Grid', 'Ruler', 'Hide Space Between Pages', 'Formatting Marks']) await expect(menuRow(page, label)).toHaveCount(0);
  await expect(menuRow(page, 'Status Bar')).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Date and Time and Symbol type text, which a picture can't take: with them gone, so is the menu.
  await expect(menuTitle(app, 'Insert')).toBeHidden();
});

test('a text file has no Next or Previous Table, nor page views', async ({ app, page }) => {
  await app.blank();
  await importFile(app, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('plain words') });
  await expect.poll(() => app.text(), { timeout: 20_000 }).toBe('plain words');
  await openMenu(app, 'Edit');
  await expect(menuRow(page, 'Next Table')).toHaveCount(0);
  await expect(menuRow(page, 'Next Heading')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await openMenu(app, 'View');
  await expect(menuRow(page, 'Print Layout')).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('a PDF keeps Status Bar with Ruler, not with Fill In Form and Edit PDF; its Insert menu has no typing', async ({ app, page }) => {
  await app.blank();
  await openPdf(app, makePdf());
  await openMenu(app, 'View');
  const view = await groups(page, 'View');
  const statusGroup = view.find((g) => g.includes('Status Bar'))!;
  expect(statusGroup).toContain('Ruler');
  expect(statusGroup).not.toContain('Fill In Form');
  await page.keyboard.press('Escape');
  await openMenu(app, 'Insert');
  await expect(menuRow(page, 'Date and Time')).toHaveCount(0);
  await expect(menuRow(page, 'Symbol')).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('a Word document still has Date and Time and Symbol', async ({ app, page }) => {
  await app.blank();
  await openMenu(app, 'Insert');
  await expect(menuRow(page, 'Date and Time')).toHaveCount(1);
  await expect(menuRow(page, 'Symbol')).toHaveCount(1);
  await page.keyboard.press('Escape');
});
