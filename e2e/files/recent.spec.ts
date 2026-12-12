// Recent (docs/recent.md): the documents opened lately, newest first, pinned above Trash in the Files sidebar and listed by
// File › Open Recent. Signed out, it is this browser's list.

import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { importFile, text, waitForSaved } from './helpers';

const panel = (page: Page) => page.locator('.wm-files');
const recentButton = (page: Page) => panel(page).getByRole('button', { name: 'Recent', exact: true });
const rows = (page: Page): Locator => panel(page).getByRole('treeitem');
const names = async (page: Page) => (await rows(page).locator('.wm-files-name').allTextContents()).map((n) => n.trim());
const fileRow = (page: Page, name: string): Locator => panel(page).getByRole('treeitem', { name: new RegExp(`^${name}`) });

test('opened documents are listed newest first, open from the list, and come back after a reload', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.txt', 'the second'), text('gamma.txt', 'the third')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  await app.menu('Window', 'Files Sidebar');
  await recentButton(page).click();
  await expect(panel(page).getByRole('tree')).toBeVisible();
  // Help pages (the welcome document) aren't the person's documents: they aren't listed.
  await expect.poll(() => names(page)).toEqual(['gamma.txt', 'beta.txt', 'alpha.txt']);
  await expect(rows(page).first()).toBeFocused();
  await expect(fileRow(page, 'gamma')).toHaveAttribute('aria-description', /^Opened: /);

  // Opened from the list: it goes to the top, and the list stays.
  await fileRow(page, 'alpha').click();
  await expect.poll(() => app.text()).toContain('the first');
  await expect.poll(() => names(page)).toEqual(['alpha.txt', 'gamma.txt', 'beta.txt']);
  await expect(fileRow(page, 'alpha')).toHaveAttribute('aria-current', 'true');

  // Escape goes back to the tree, with the keyboard on Recent.
  await fileRow(page, 'alpha').focus();
  await page.keyboard.press('Escape');
  await expect(recentButton(page)).toBeFocused();
  await expect(panel(page).getByRole('treeitem', { name: /^beta/ })).toBeVisible();

  // File › Open Recent lists the same documents: opening one from there puts it at the top.
  await app.menu('File', 'Open Recent', 'beta.txt');
  await expect.poll(() => app.text()).toContain('the second');
  await page.reload();
  await app.ready();
  await recentButton(page).click();
  await expect.poll(() => names(page)).toEqual(['beta.txt', 'alpha.txt', 'gamma.txt']);
});

test('Remove from Recent and Clear Recent', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('one.txt', '1'), text('two.txt', '2')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  await app.menu('Window', 'Files Sidebar');
  await recentButton(page).click();
  await expect.poll(() => names(page)).toEqual(['two.txt', 'one.txt']);

  await fileRow(page, 'one').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from Recent' }).click();
  await expect.poll(() => names(page)).toEqual(['two.txt']);
  // Still a document: only the list forgot it.
  await page.getByRole('button', { name: 'Back to Files' }).click();
  await expect(fileRow(page, 'one')).toBeVisible();

  await recentButton(page).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Clear Recent' }).click();
  await recentButton(page).click();
  await expect(rows(page)).toHaveCount(0);
  await expect(panel(page).getByText('Nothing opened yet.')).toBeVisible();
});
