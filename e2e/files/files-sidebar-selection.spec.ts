// Picking several rows in the Files sidebar, as in a file manager: Ctrl/Cmd-click and Shift-click with the pointer, Shift+arrows and
// Ctrl/Cmd+A with the keyboard; then the right-click menu, Delete and dragging act on all of them.

import type { Page } from '@playwright/test';
import { expect, test, type App } from './fixtures';
import { dragOnto } from '../fixtures';
import { moveTo, importFile, text, waitForSaved } from './helpers';

const panel = (page: Page) => page.locator('.wm-files');
const tree = (page: Page) => panel(page).getByRole('tree', { name: 'Files' });
const row = (page: Page, name: string) => panel(page).locator('.wm-files-file', { hasText: name });
/** The rows shown as a selection of several (a row picked alone is selected to a screen reader, but not tinted). */
const picked = (page: Page) => tree(page).locator('.wm-files-selected');

async function setup(app: App): Promise<void> {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.md', '# second'), text('gamma.txt', 'the third')]) {
    await importFile(app, file);
    await waitForSaved(app.page, file.name);
  }
  await app.menu('Window', 'Files Sidebar');
  await expect(row(app.page, 'gamma')).toHaveClass(/wm-files-current/);
}

test('Ctrl/Cmd-click and Shift-click pick rows without opening them; the menu then deletes them all', async ({ app, page }) => {
  await setup(app);
  await expect(tree(page)).toHaveAttribute('aria-multiselectable', 'true');
  await row(page, 'alpha').click();
  await expect.poll(() => app.text()).toContain('the first');
  await row(page, 'gamma').click({ modifiers: ['ControlOrMeta'] });
  await expect(picked(page)).toHaveCount(2);
  // Nothing opened: alpha is still the document.
  await expect(row(page, 'alpha')).toHaveClass(/wm-files-current/);
  await row(page, 'gamma').click({ modifiers: ['ControlOrMeta'] });
  await expect(picked(page)).toHaveCount(0); // one row alone is not shown as a selection
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'gamma')).toHaveAttribute('aria-selected', 'false');
  // Shift-click: every row from the anchor (alpha) to beta.
  await row(page, 'alpha').click();
  await row(page, 'beta').click({ modifiers: ['Shift'] });
  await expect(picked(page)).toHaveCount(2);
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'beta')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'gamma')).toHaveAttribute('aria-selected', 'false');

  await row(page, 'beta').click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Move…', 'Delete']);
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.locator('.wm-delete-list li')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(row(page, 'alpha')).toHaveCount(0);
  await expect(row(page, 'beta')).toHaveCount(0);
  await expect(row(page, 'gamma')).toHaveCount(1);
});

test('a right click on a row outside the selection is for that row alone', async ({ app, page }) => {
  await setup(app);
  await row(page, 'alpha').click({ modifiers: ['ControlOrMeta'] });
  await row(page, 'beta').click({ modifiers: ['ControlOrMeta'] });
  await expect(picked(page)).toHaveCount(2);
  await row(page, 'gamma').click({ button: 'right' });
  await expect(page.getByRole('menu').getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible();
  await expect(picked(page)).toHaveCount(0);
});

test('the row a right-click menu is for is outlined until the menu closes, even when it is not the open document', async ({ app, page }) => {
  await setup(app);
  await row(page, 'alpha').click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(row(page, 'alpha')).toHaveClass(/wm-files-menu-target/);
  await expect(row(page, 'gamma')).toHaveClass(/wm-files-current/);
  await expect(row(page, 'gamma')).not.toHaveClass(/wm-files-menu-target/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(panel(page).locator('.wm-files-menu-target')).toHaveCount(0);
});

test('with the keyboard: Shift+arrows, Ctrl/Cmd+A, Escape and Delete', async ({ app, page }) => {
  await setup(app);
  await row(page, 'alpha').click();
  // Opening it gives the keyboard to the document; come back to the row, as F6 would.
  await expect.poll(() => app.text()).toContain('the first');
  await row(page, 'alpha').focus();
  await expect(row(page, 'alpha')).toBeFocused();
  await page.keyboard.press('Shift+ArrowDown');
  await expect(picked(page)).toHaveCount(2);
  await expect(row(page, 'beta')).toBeFocused();
  await page.keyboard.press('Shift+ArrowUp');
  await expect(picked(page)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+a');
  await expect(picked(page)).not.toHaveCount(0);
  await expect(row(page, 'alpha')).toHaveAttribute('aria-selected', 'true');
  await expect(row(page, 'gamma')).toHaveAttribute('aria-selected', 'true');
  // Escape clears the selection first, and keeps the keyboard in the sidebar.
  await page.keyboard.press('Escape');
  await expect(picked(page)).toHaveCount(0);
  await expect(row(page, 'alpha')).toBeFocused();

  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Delete');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.locator('.wm-delete-list li')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(row(page, 'alpha')).toHaveCount(1);
});

test('Move… from the menu moves every picked document into the folder chosen', async ({ app, page }) => {
  await setup(app);
  await app.menu('File', 'New Folder');
  const name = panel(page).getByRole('textbox');
  await name.fill('Reports');
  await name.press('Enter');
  await expect(panel(page).locator('.wm-files-folder', { hasText: 'Reports' })).toHaveCount(1);
  await row(page, 'alpha').click({ modifiers: ['ControlOrMeta'] });
  await row(page, 'gamma').click({ modifiers: ['ControlOrMeta'] });
  await row(page, 'gamma').click({ button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: 'Move…' }).click();
  await moveTo(page, 'Reports', page.getByRole('dialog'));
  // Both now sit inside Reports: one level deeper than beta.
  await expect(row(page, 'alpha')).toHaveAttribute('aria-level', '2');
  await expect(row(page, 'gamma')).toHaveAttribute('aria-level', '2');
  await expect(row(page, 'beta')).toHaveAttribute('aria-level', '1');
});

test('dragging one of the picked rows onto a folder takes them all', { tag: '@heavy' }, async ({ app, page }) => {
  await setup(app);
  await app.menu('File', 'New Folder');
  const name = panel(page).getByRole('textbox');
  await name.fill('Reports');
  await name.press('Enter');
  const folder = panel(page).locator('.wm-files-folder', { hasText: 'Reports' });
  await expect(folder).toHaveCount(1);
  await row(page, 'alpha').click({ modifiers: ['ControlOrMeta'] });
  await row(page, 'beta').click({ modifiers: ['ControlOrMeta'] });
  await dragOnto(row(page, 'beta'), folder);
  await expect(row(page, 'alpha')).toHaveAttribute('aria-level', '2');
  await expect(row(page, 'beta')).toHaveAttribute('aria-level', '2');
  await expect(row(page, 'gamma')).toHaveAttribute('aria-level', '1');
});

test('a dragged row has a picture of itself under the pointer, a folder too, and several say how many', async ({ app, page }) => {
  await setup(app);
  await app.menu('File', 'New Folder');
  const name = panel(page).getByRole('textbox');
  await name.fill('Reports');
  await name.press('Enter');
  const folder = panel(page).locator('.wm-files-folder', { hasText: 'Reports' });
  await expect(folder).toHaveCount(1);
  // What the browser is given to draw while dragging (it can't be photographed itself): a copy of the row on the page's top level.
  const ghostOf = (target: typeof folder) =>
    target.evaluate((el) => {
      let shown: { text: string; inBody: boolean; card: boolean } | null = null;
      const data = new DataTransfer();
      data.setDragImage = (image: Element) => {
        shown = { text: image.textContent ?? '', inBody: image.parentElement === document.body, card: getComputedStyle(image).position === 'fixed' };
      };
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: data, clientX: r.left + 5, clientY: r.top + 5 }));
      el.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
      return shown;
    });
  expect(await ghostOf(folder)).toEqual({ text: 'Reports', inBody: true, card: true });
  expect(await ghostOf(row(page, 'alpha'))).toMatchObject({ text: 'alpha.txt', inBody: true });
  // Gone again once the browser has it.
  await expect(page.locator('.wm-drag-ghost')).toHaveCount(0);
  await row(page, 'alpha').click({ modifiers: ['ControlOrMeta'] });
  await row(page, 'beta').click({ modifiers: ['ControlOrMeta'] });
  expect(await ghostOf(row(page, 'beta'))).toMatchObject({ text: 'beta.md2 items' });
});
