// New: what it makes, what it calls it, and what is left in the library afterwards.

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { buildPng, formatLabel, importFile, text, waitForSaved } from './helpers';

const rowNames = (page: Page): Promise<string[]> => page.locator('.wm-files .wm-files-file').allTextContents().then((all) => all.map((s) => s.trim()));
const stemOf = (title: string): string => title.replace(/ - Golem Docs$/, '').replace(/\.[^.]*$/, '');

async function newOfType(page: Page, search: string, option: string): Promise<void> {
  await page.getByRole('button', { name: 'New options' }).click();
  await page.getByRole('searchbox', { name: 'Search types' }).fill(search);
  await page.getByRole('option', { name: option }).click();
}

test('New › PNG or SVG makes just the picture or drawing, with no blank Word document left beside it', async ({ app, page }) => {
  await app.blank();
  await app.menu('Window', 'Files Sidebar');
  for (const [search, option, ext] of [
    ['png', 'PNG Image (.png)', '.png'],
    ['svg', 'SVG Drawing (.svg)', '.svg'],
  ] as const) {
    await newOfType(page, search, option);
    await expect(page).toHaveTitle(new RegExp(`\\${ext} - Golem Docs$`), { timeout: 30_000 });
    const stem = stemOf(await page.title());
    await expect.poll(() => rowNames(page), { timeout: 15_000 }).toContain(`${stem}${ext}`);
    // Give a stray blank the time an autosave takes to show up, then check it never did.
    await page.waitForTimeout(2000);
    expect((await rowNames(page)).filter((name) => stemOf(name) === stem)).toEqual([`${stem}${ext}`]);
  }
});

test('New never reuses a name already in the library, after a reload too', { tag: '@heavy' }, async ({ app, page }) => {
  await app.blank();
  await app.type('first');
  await waitForSaved(page);
  const first = stemOf(await page.title());
  await page.reload();
  await app.ready();
  await app.menu('File', 'New');
  await expect(page).not.toHaveTitle(new RegExp(`^${first}\\.`));
  const second = stemOf(await page.title());
  expect(Number(second.replace(/\D/g, ''))).toBeGreaterThan(Number(first.replace(/\D/g, '')));
});

test('after a picture is opened, New still makes a document; after a CSV, the empty screen’s button says it makes a CSV', async ({ app, page }) => {
  await app.blank();
  await importFile(app, { name: `photo-${Date.now().toString(36)}.png`, buffer: buildPng(40, 30) });
  await app.menu('File', 'Close');
  const make = page.locator('.wm-nothing-open').getByRole('button').first();
  await expect(make).toHaveText('New Document');
  await make.click();
  await expect(page).toHaveTitle(/^Document\d+ - Golem Docs$/, { timeout: 15_000 });
  await expect.poll(() => formatLabel(page)).toBe('Word Document');

  // A CSV opened is a type people make too: New makes it next, and the button says so rather than "New Document".
  await importFile(app, text(`meals-${Date.now().toString(36)}.csv`, 'meal,cost\nlunch,5\n'));
  await app.menu('File', 'Close');
  await expect(make).toHaveText('New CSV (Comma-Separated) (.csv)');
});

test('New’s list has one option per type, the popular ones first, grouped as Convert To groups them', async ({ app, page }) => {
  await app.blank();
  await page.getByRole('button', { name: 'New options' }).click();
  const list = page.getByRole('listbox', { name: 'New' });
  const options = (await list.getByRole('option').allTextContents()).map((s) => s.trim());
  // Every option is a type (nothing else, such as a stray number), each once.
  for (const option of options) expect(option).toMatch(/\(\.\w+\)$/);
  expect(new Set(options).size).toBe(options.length);
  // Word was just made (File › New), so it is first; then the popular formats as Convert To lists them.
  expect(options.slice(0, 5)).toEqual(['Word Document (.docx)', 'PDF (.pdf)', 'Web Page (.html)', 'Markdown (.md)', 'Plain Text (.txt)']);
  // The groups' dividers are drawn, but kept out of the listbox's roles (a listbox holds only options).
  expect(await list.locator('.wm-sep').count()).toBeGreaterThan(3);
  await expect(list.getByRole('separator')).toHaveCount(0);
  await list.screenshot({ path: test.info().outputPath('new-list.png') });
});
