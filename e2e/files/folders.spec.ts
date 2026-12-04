// The dashboard's folders: making, naming, opening, moving into (menu and drag), deleting.

import type { Locator, Page } from '@playwright/test';
import { expect, test, type App } from './fixtures';
import { dropFileOn, importFile, moveTo, text, waitForOpen, waitForSaved } from './helpers';

const dashboard = (page: Page) => page.locator('.wm-dashboard');
const cards = (page: Page) => dashboard(page).locator('article.wm-card:not(.wm-folder)');
const folders = (page: Page) => dashboard(page).locator('article.wm-folder');
const names = (locator: Locator) => locator.locator('.wm-card-name').allTextContents();
/** The names shown, in any order, once the dashboard has caught up with what was just done. */
async function expectNames(locator: Locator, expected: string[]): Promise<void> {
  await expect.poll(async () => (await names(locator)).sort()).toEqual([...expected].sort());
}
const card = (page: Page, name: string) => cards(page).filter({ hasText: name });
const folder = (page: Page, name: string) => folders(page).filter({ hasText: name });

async function openDashboard(app: App): Promise<void> {
  await app.menu('File', 'Open…');
  await expect(dashboard(app.page).getByRole('searchbox', { name: 'Search documents' })).toBeFocused();
}

/** Makes a folder in the current place and names it. */
async function makeFolder(page: Page, name: string): Promise<void> {
  await dashboard(page).getByRole('button', { name: 'New folder', exact: true }).click();
  const field = dashboard(page).getByRole('textbox', { name: 'Folder name' });
  await expect(field).toBeFocused();
  await field.fill(name);
  await field.press('Enter');
  await expect(folder(page, name)).toHaveCount(1);
}

/** Saves two small documents and opens the dashboard. */
async function twoDocuments(app: App): Promise<void> {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.md', '# second')]) {
    await importFile(app, file);
    await waitForSaved(app.page, file.name);
  }
  await openDashboard(app);
}

test('a new folder is named where it is made, and survives a reload', async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Reports');
  await expectNames(folders(page), ['Reports']);
  await expect(folder(page, 'Reports').locator('.wm-card-meta')).toHaveText('0 items');

  await page.reload();
  await openDashboard(app);
  await expectNames(folders(page), ['Reports']);
});

test('Move… files a document in a folder, which opens to show it, with a way back', async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Reports');
  await card(page, 'alpha.txt').hover();
  await card(page, 'alpha.txt').getByRole('button', { name: 'Move…' }).click();
  await moveTo(page, 'Reports');

  await expectNames(cards(page), ['beta.md']);
  await expect(folder(page, 'Reports').locator('.wm-card-meta')).toHaveText('1 item');

  await folder(page, 'Reports').getByRole('button', { name: 'Open folder Reports' }).click();
  await expectNames(cards(page), ['alpha.txt']);
  await expect(dashboard(page).getByRole('navigation', { name: 'Location' })).toContainText('Reports');

  await dashboard(page).getByRole('navigation').getByRole('button', { name: 'Documents' }).click();
  await expectNames(cards(page), ['beta.md']);
});

test('dragging a card onto a folder, and onto a breadcrumb, moves it', async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Reports');
  await card(page, 'beta.md').dragTo(folder(page, 'Reports'));
  await expectNames(cards(page), ['alpha.txt']);

  await folder(page, 'Reports').getByRole('button', { name: 'Open folder Reports' }).click();
  await expectNames(cards(page), ['beta.md']);
  await card(page, 'beta.md').dragTo(dashboard(page).getByRole('navigation').getByRole('button', { name: 'Documents' }));
  await expect(cards(page)).toHaveCount(0);
  await dashboard(page).getByRole('navigation').getByRole('button', { name: 'Documents' }).click();
  await expectNames(cards(page), ['alpha.txt', 'beta.md']);
});

test('folders nest, can be renamed, and cannot be moved into themselves', async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Outer');
  await folder(page, 'Outer').getByRole('button', { name: 'Open folder Outer' }).click();
  await makeFolder(page, 'Inner');
  await expect(dashboard(page).getByRole('navigation')).toContainText('Outer');

  await folder(page, 'Inner').hover();
  await folder(page, 'Inner').getByRole('button', { name: 'Rename' }).click();
  const field = dashboard(page).getByRole('textbox', { name: 'Folder name' });
  await field.fill('Deeper');
  await field.press('Enter');
  await expectNames(folders(page), ['Deeper']);

  // Outer can't go in Deeper, which is inside it: the picker doesn't offer it.
  await dashboard(page).getByRole('navigation').getByRole('button', { name: 'Documents' }).click();
  await folder(page, 'Outer').hover();
  await folder(page, 'Outer').getByRole('button', { name: 'Move…' }).click();
  const picker = page.getByRole('dialog', { name: 'Move “Outer” to…' });
  await expect(picker.getByRole('option', { name: 'Documents', exact: true })).toHaveCount(1);
  await expect(picker.getByRole('option', { name: 'Deeper' })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Cancel' }).click();
  await expect(picker).toHaveCount(0);
});

test('deleting a folder deletes what was in it', async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Reports');
  await card(page, 'alpha.txt').dragTo(folder(page, 'Reports'));
  await expect(cards(page)).toHaveCount(1);

  await folder(page, 'Reports').hover();
  await folder(page, 'Reports').getByRole('button', { name: 'Delete folder' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.locator('.wm-delete-list li')).toHaveText(['Reports/', 'Reports/alpha.txt']);
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(folders(page)).toHaveCount(0);
  // What was in the folder went with it.
  await expectNames(cards(page), ['beta.md']);
});

test('searching looks in every folder', async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Reports');
  await card(page, 'alpha.txt').dragTo(folder(page, 'Reports'));
  await expect(cards(page)).toHaveCount(1);

  await dashboard(page).getByRole('searchbox').fill('alpha');
  await expectNames(cards(page), ['alpha.txt']);
  await dashboard(page).getByRole('searchbox').fill('');
  await expectNames(cards(page), ['beta.md']);
});

test('a document made from inside a folder is filed there', async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Reports');
  await folder(page, 'Reports').getByRole('button', { name: 'Open folder Reports' }).click();
  await dashboard(page).getByRole('button', { name: 'New document' }).first().click();
  await app.page.keyboard.type('hello');
  await waitForSaved(page, 'Document1.md');
  await openDashboard(app);
  // The Documents screen opens in the folder of the open document.
  await expectNames(cards(page), ['Document1.md']);
  await dashboard(page).getByRole('navigation').getByRole('button', { name: 'Documents' }).click();
  await expect(folder(page, 'Reports').locator('.wm-card-meta')).toHaveText('1 item');
});

test('a picture made with New inside a folder is filed there, not at the top level', async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Reports');
  await folder(page, 'Reports').getByRole('button', { name: 'Open folder Reports' }).click();
  // Made from a blank Word document that is never kept: the picture goes where the blank was to go.
  await dashboard(page).locator('.wm-dash-new-arrow').click();
  await page.getByRole('menu', { name: 'New document' }).getByRole('menuitem', { name: 'PNG Image (.png)' }).click();
  await waitForSaved(page, 'Document1.png');
  await openDashboard(app);
  await expectNames(cards(page), ['Document1.png']);
  await expect(dashboard(page).getByRole('navigation', { name: 'Location' })).toContainText('Reports');
});

test('a file dropped from the computer on a folder opens, filed in that folder', async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Reports');
  await dropFileOn(folder(page, 'Reports'), text('dropped.txt', 'from the desktop'));
  await waitForOpen(app, 'dropped.txt');
  expect(await app.text()).toBe('from the desktop');
  await waitForSaved(page, 'dropped.txt');
  await openDashboard(app);
  await expectNames(cards(page), ['dropped.txt']);
  await expect(dashboard(page).getByRole('navigation', { name: 'Location' })).toContainText('Reports');
});

test('a file dropped elsewhere on the dashboard goes in the folder being looked at', { tag: '@heavy' }, async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Reports');
  await folder(page, 'Reports').getByRole('button', { name: 'Open folder Reports' }).click();
  await dropFileOn(dashboard(page), text('here.md', '# Here'));
  await waitForOpen(app, 'here.md');
  await waitForSaved(page, 'here.md');
  await openDashboard(app);
  await expectNames(cards(page), ['here.md']);
  await dashboard(page).getByRole('navigation').getByRole('button', { name: 'Documents' }).click();
  await expectNames(cards(page), ['alpha.txt', 'beta.md']);
});

test('deleting a folder deletes the folders inside it too', { tag: '@heavy' }, async ({ app, page }) => {
  await twoDocuments(app);
  await makeFolder(page, 'Outer');
  await folder(page, 'Outer').getByRole('button', { name: 'Open folder Outer' }).click();
  await expect(dashboard(page).getByRole('navigation')).toContainText('Outer');
  await makeFolder(page, 'Inner');
  await dashboard(page).getByRole('navigation').getByRole('button', { name: 'Documents' }).click();
  await folder(page, 'Outer').hover();
  await folder(page, 'Outer').getByRole('button', { name: 'Delete folder' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(folders(page)).toHaveCount(0);
  // Not back once the dashboard has listed again, and not just a nested folder left behind at the top level.
  await page.waitForTimeout(3000);
  await expect(folders(page)).toHaveCount(0);
});
