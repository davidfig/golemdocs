// File ▸ Open: the documents dashboard (every document saved in this browser, as thumbnails).

import type { Locator, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MOD, expect, test, type App } from './fixtures';
import { formatLabel, importFile, status, text, waitForOpen, waitForSaved } from './helpers';
import { pngPixels } from '../layout/helpers';

const dashboard = (page: Page) => page.locator('.wm-dashboard');
const cards = (page: Page) => dashboard(page).locator('article.wm-card');
const cardNames = (page: Page) => cards(page).locator('.wm-card-name').allTextContents();

/** A card's Delete button (shown once the card is pointed at). */
async function pressDelete(card: Locator): Promise<void> {
  await card.hover();
  await card.getByRole('button', { name: 'Delete' }).click();
}

/** Opens the dashboard and waits until it is ready for the keyboard (the search box has the focus). */
async function openDashboard(app: App): Promise<void> {
  await app.menu('File', 'Open…');
  await expect(dashboard(app.page).getByRole('searchbox', { name: 'Search documents' })).toBeFocused();
}

/** Imports three small documents, one after the other, so each is saved. */
async function saveThree(app: App): Promise<void> {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.md', '# second'), text('gamma.csv', 'a,b\n1,2\n')]) {
    await importFile(app, file);
    await waitForSaved(app.page, file.name);
  }
}

test('with nothing saved, the dashboard says so and offers a blank document and an import', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.menu('File', 'Open…');
  await expect(dashboard(page)).toBeVisible();
  await expect(dashboard(page).getByRole('heading', { name: 'Documents' })).toBeVisible();
  await expect(dashboard(page).getByText('Documents you save will show up here.')).toBeVisible();
  await expect(dashboard(page).getByRole('button', { name: 'New document' }).first()).toBeVisible();
  await expect(dashboard(page).getByRole('button', { name: 'Import file' })).toBeVisible();
  // Signing in and the account are in the menus, not on this screen.
  await expect(dashboard(page).getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  await expect(cards(page)).toHaveCount(0);
});

test('saved documents appear as cards, newest first, with their size and age', async ({ app, page }) => {
  await saveThree(app);
  await app.menu('File', 'Open…');
  await expect(cards(page)).toHaveCount(3);
  expect(await cardNames(page)).toEqual(['gamma.csv', 'beta.md', 'alpha.txt']);
  await expect(cards(page).first().locator('.wm-card-meta')).toHaveText(/Just now|\d+ (seconds?|minutes?) ago|< 1 KB|\d+ B|\d+(\.\d)? KB/);
  await expect(dashboard(page).getByText('Documents you save will show up here.')).toHaveCount(0);
});

test('every card shows a thumbnail of its first page (a text file\'s is its first lines)', { tag: '@heavy' }, async ({ app, page }) => {
  await saveThree(app);
  await app.menu('File', 'Open…');
  const images = dashboard(page).locator('.wm-thumb img');
  await expect(images).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    const loaded = await images.nth(i).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0 && img.src.startsWith('blob:'));
    expect(loaded).toBe(true);
  }
});

test('a workbook\'s card shows the top left of its sheet', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await importFile(app, { name: 'charts.xlsx', mimeType: 'application/octet-stream', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/charts-excel.xlsx')) });
  await waitForSaved(page);
  await app.menu('File', 'Open…');
  const image = cards(page).filter({ hasText: 'charts' }).locator('.wm-thumb img');
  await expect(image).toHaveCount(1, { timeout: 20_000 });
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  // Not a blank page: the sheet's gridlines and text are on it.
  const dark = await image.evaluate((img: HTMLImageElement) => {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height / 4).data;
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 160) n++;
    return n;
  });
  expect(dark).toBeGreaterThan(50);
});

test('under Dark Pages the thumbnails are dark pages with light letters', { tag: '@heavy' }, async ({ app, page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await saveThree(app);
  await app.menu('File', 'Open…');
  const thumb = dashboard(page).locator('.wm-thumb').first();
  await expect(thumb.locator('img')).toHaveCount(1);
  /** The share of the thumbnail's pixels that are light. */
  const lightShare = async () => {
    const img = pngPixels(await thumb.screenshot());
    let light = 0;
    for (let i = 0; i < img.data.length; i += 4) if ((img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3 > 128) light++;
    return light / (img.data.length / 4);
  };
  expect(await lightShare()).toBeGreaterThan(0.5);
  await page.keyboard.press('Escape');
  await expect(dashboard(page)).toBeHidden();
  await app.menu('View', 'Color Scheme', 'Dark Pages');
  await app.menu('File', 'Open…');
  await expect(thumb.locator('img')).toHaveCount(1);
  expect(await lightShare()).toBeLessThan(0.5);
});

test('clicking a card opens that document and closes the dashboard', { tag: '@heavy' }, async ({ app, page }) => {
  await saveThree(app);
  await app.menu('File', 'Open…');
  await dashboard(page).getByRole('button', { name: 'Open beta.md' }).click();
  await expect(dashboard(page)).toBeHidden();
  await waitForOpen(app, 'beta.md');
  expect(await formatLabel(page)).toBe('Markdown');
  expect(await app.text()).toBe('second');
  await expect(page).toHaveTitle('beta.md - Golem Docs');
  await expect.poll(() => page.url()).toContain('doc=local%3A');
});

test('the search box filters the cards by name', { tag: '@heavy' }, async ({ app, page }) => {
  await saveThree(app);
  await app.menu('File', 'Open…');
  const search = dashboard(page).getByRole('searchbox', { name: 'Search documents' });
  await expect(search).toBeFocused();
  await search.fill('et');
  await expect(cards(page)).toHaveCount(1);
  expect(await cardNames(page)).toEqual(['beta.md']);
  await search.fill('nothing like this');
  await expect(cards(page)).toHaveCount(0);
  await expect(dashboard(page).getByText('No documents match your search.')).toBeVisible();
  await search.fill('');
  await expect(cards(page)).toHaveCount(3);
});

test('deleting asks in a dialog listing the document, and then it is gone for good', async ({ app, page }) => {
  await saveThree(app);
  await app.menu('File', 'Open…');
  const beta = cards(page).filter({ hasText: 'beta.md' });
  await pressDelete(beta);
  // The button only asks.
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.locator('.wm-delete-list li')).toHaveText(['beta.md']);
  // It is the shared dialog, with the shared buttons (Delete the main one) and Cancel focused.
  await expect(dialog).toHaveClass(/\bwm-dialog\b/);
  await expect(dialog.locator('.wm-dialog-title')).toContainText('beta.md');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveClass(/\bwm-button\b/);
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Delete' })).toHaveClass(/\bwm-button wm-primary\b/);
  await expect(cards(page)).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(cards(page)).toHaveCount(2);
  expect(await cardNames(page)).toEqual(['gamma.csv', 'alpha.txt']);
  // Open Recent no longer lists it either.
  await page.keyboard.press('Escape');
  await app.menubar.getByRole('menuitem', { name: /^File$/ }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: /^Open Recent/ }).click();
  const recent = (await page.getByRole('menu').last().getByRole('menuitem').allTextContents()).map((s) => s.trim());
  expect(recent).toEqual(expect.arrayContaining(['alpha.txt', 'gamma.csv']));
  expect(recent).not.toContain('beta.md');
});

test('a card\'s right-click menu has its commands, in the Files pane\'s order, and Shift+F10 opens it too', async ({ app, page }) => {
  await saveThree(app);
  await openDashboard(app);
  const beta = cards(page).filter({ hasText: 'beta.md' });
  await beta.click({ button: 'right' });
  const menu = page.getByRole('menu');
  // A document kept only in this browser can't be shared; any document can be encrypted (docs/encrypted-folders.md). Open to the
  // Side opens it in a new pane beside the document (docs/panes-stage-4.md).
  await expect(menu.getByRole('menuitem')).toHaveText(['Open', 'Open to the Side', 'Rename', 'Move…', 'Encrypt…', 'Delete']);
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.locator('.wm-delete-list li')).toHaveText(['beta.md']);
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await cards(page).filter({ hasText: 'alpha.txt' }).getByRole('button', { name: 'Open alpha.txt' }).focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Open', 'Open to the Side', 'Rename', 'Move…', 'Encrypt…', 'Delete']);
  await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
  await expect(dashboard(page)).toBeHidden();
  await expect.poll(() => app.text()).toContain('the first');
});

test('cancelling the delete dialog keeps the document', async ({ app, page }) => {
  await saveThree(app);
  await app.menu('File', 'Open…');
  await pressDelete(cards(page).filter({ hasText: 'beta.md' }));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(cards(page)).toHaveCount(3);
});

test('deleting the open document leaves nothing open, and deleting another one does not', async ({ app, page }) => {
  await saveThree(app);
  // gamma.csv is the open document: deleting alpha.txt leaves it alone.
  await app.menu('File', 'Open…');
  await pressDelete(cards(page).filter({ hasText: 'alpha.txt' }));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(cards(page)).toHaveCount(2);
  await expect(page).toHaveURL(/doc=local/);
  await expect(page).not.toHaveTitle('Welcome to Golem Docs - Golem Docs');
  // Deleting the open one leaves nothing open (not Welcome), and the URL no longer names the deleted document.
  await pressDelete(cards(page).filter({ hasText: 'gamma.csv' }));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveTitle('Golem Docs');
  await expect(page).toHaveURL(/doc=none/);
  // The Documents screen stays up, with nothing open behind it, and nothing new was saved.
  expect(await cardNames(page)).toEqual(['beta.md']);
  await page.keyboard.press('Escape');
  await expect(page.locator('.wm-nothing-open')).toBeVisible();
});

test('the blank document tile starts a new document', async ({ app, page }) => {
  await saveThree(app);
  await app.menu('File', 'Open…');
  await dashboard(page).getByRole('button', { name: 'New document' }).first().click();
  await expect(dashboard(page)).toBeHidden();
  await waitForOpen(app, 'Document1');
  // New makes the kind of document used last (the third one saved was a CSV).
  // (made from a blank document, which then becomes it).
  await expect.poll(() => formatLabel(page)).toBe('CSV (Comma-Separated)');
  expect(await app.text()).toBe('');
});

test('the import tile opens the file chooser, and the file opens over the dashboard', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.menu('File', 'Open…');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), dashboard(page).getByRole('button', { name: 'Import file' }).click()]);
  await chooser.setFiles({ name: 'tile.md', mimeType: 'text/markdown', buffer: Buffer.from('# From tile') });
  await waitForOpen(app, 'tile.md');
  await expect(dashboard(page)).toBeHidden();
  expect(await app.text()).toBe('From tile');
});

test('the dashboard closes with Escape and with the close button, and Ctrl+O shows it', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await page.keyboard.press(`${MOD}+o`);
  await expect(dashboard(page).getByRole('searchbox', { name: 'Search documents' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dashboard(page)).toBeHidden();
  await openDashboard(app);
  await dashboard(page).getByRole('button', { name: 'Close' }).click();
  await expect(dashboard(page)).toBeHidden();
  // The keyboard goes back to the document.
  await app.type('x');
  expect(await status(page)).not.toBe('');
});

test('closing the dashboard leaves the open document as it was', async ({ app, page }) => {
  await app.blank();
  await app.type('still here');
  await openDashboard(app);
  await page.keyboard.press('Escape');
  await expect(dashboard(page)).toBeHidden();
  await app.type('!');
  expect(await app.text()).toBe('still here!');
});

test('a document card\'s Rename names it in place, keeping its extension, and the open document\'s title follows', async ({ app, page }) => {
  await saveThree(app);
  await openDashboard(app);
  const card = (name: string) => cards(page).filter({ has: page.locator('.wm-card-name', { hasText: name }) });

  await card('beta.md').hover();
  await card('beta.md').getByRole('button', { name: 'Rename' }).click();
  const field = dashboard(page).locator('.wm-card-name-input');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('beta');
  await field.fill('second');
  await page.keyboard.press('Enter');
  await expect.poll(() => cardNames(page)).toEqual(['gamma.csv', 'second.md', 'alpha.txt']);

  // Escape leaves it as it was.
  await card('alpha.txt').hover();
  await card('alpha.txt').getByRole('button', { name: 'Rename' }).click();
  await field.fill('never');
  await page.keyboard.press('Escape');
  await expect.poll(() => cardNames(page)).toContain('alpha.txt');

  // gamma.csv is the open document: renaming it renames what is open.
  await card('gamma.csv').hover();
  await card('gamma.csv').getByRole('button', { name: 'Rename' }).click();
  await field.fill('table');
  await page.keyboard.press('Enter');
  await expect.poll(() => cardNames(page)).toEqual(['table.csv', 'second.md', 'alpha.txt']);
  await expect(page).toHaveTitle(/^table/);

  // Kept: listed again after a reload.
  await page.reload();
  await app.ready();
  await openDashboard(app);
  await expect.poll(async () => (await cardNames(page)).sort()).toEqual(['alpha.txt', 'second.md', 'table.csv']);
});
