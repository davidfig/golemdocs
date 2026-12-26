// Window › Files Sidebar: the documents as a tree beside the editor.

import { boxOf } from '../fixtures';
import { expect, test } from './fixtures';
import { menuRow, openMenu } from '../shell/helpers';
import { dropFileOn, dropFilesOn, formatLabel, importFile, moveTo, openFilesTreeMenu, status, text, waitForOpen, waitForSaved } from './helpers';

const panel = (page: import('@playwright/test').Page) => page.locator('.wm-files');
const row = (page: import('@playwright/test').Page, name: string) => panel(page).locator('.wm-files-file', { hasText: name });

test('View opens it, it lists the documents, opens one on a click, and the choice is kept', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await expect(panel(page)).toBeHidden();
  for (const file of [text('alpha.txt', 'the first'), text('beta.md', '# second')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }

  await app.menu('Window', 'Files Sidebar');
  await expect(panel(page)).toBeVisible();
  await expect(row(page, 'alpha')).toHaveCount(1);
  await expect(row(page, 'beta')).toHaveCount(1);
  await expect(row(page, 'beta')).toHaveClass(/wm-files-current/);

  await row(page, 'alpha').click();
  await expect(row(page, 'alpha')).toHaveClass(/wm-files-current/);
  await expect.poll(() => app.text()).toContain('the first');

  await page.reload();
  await app.ready();
  await expect(panel(page)).toBeVisible();
  await page.getByRole('button', { name: 'Close Files' }).click();
  await expect(panel(page)).toBeHidden();
});

test('the row under the pointer does not look like the open document\'s row, which has a bar and bold text', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.md', '# second')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  await app.menu('Window', 'Files Sidebar');
  await expect(row(page, 'beta')).toHaveClass(/wm-files-current/);
  await row(page, 'alpha').hover();
  const look = (name: string) => row(page, name).evaluate((el) => ({ background: getComputedStyle(el).backgroundColor, bar: getComputedStyle(el).boxShadow, weight: getComputedStyle(el).fontWeight }));
  const hovered = await look('alpha');
  const current = await look('beta');
  expect(hovered.background).not.toBe(current.background);
  expect(hovered.bar).toBe('none');
  expect(current.bar).not.toBe('none');
  expect(Number(current.weight)).toBeGreaterThan(Number(hovered.weight));
  await expect(panel(page).locator('[aria-current="true"]')).toHaveCount(1);
});

test('its key opens and closes it, from the document and from the sidebar itself, and the menu shows the key', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform));
  const key = mac ? 'Control+Meta+S' : 'Control+Shift+L';
  await app.focus();
  await page.keyboard.press(key);
  await expect(panel(page)).toBeVisible();
  // The document keeps the keyboard, so the same key closes it again.
  await page.keyboard.press(key);
  await expect(panel(page)).toBeHidden();
  await page.keyboard.press(key);
  await page.evaluate(() => window.golem.panes.focus('files'));
  await page.keyboard.press(key);
  await expect(panel(page)).toBeHidden();
  await openMenu(app, 'Window');
  await expect(menuRow(page, 'Files Sidebar').locator('.wm-shortcut')).toHaveText(mac ? '⌃⌘S' : 'Ctrl+Shift+L');
});

test.describe('by default', () => {
  // The suite starts with the sidebar closed; these start from the app's own default.
  test.use({ filesSidebarDefault: true });

  test('it is open by default in a wide window, until chosen otherwise', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await expect(panel(page)).toBeVisible();
    await app.menu('Window', 'Files Sidebar');
    await expect(panel(page)).toBeHidden();
    await page.reload();
    await app.ready();
    await expect(panel(page)).toBeHidden();
  });

  test('it is closed by default in a narrow window', async ({ app, page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await app.goto('?doc=welcome');
    await expect(panel(page)).toBeHidden();
  });
});

test('dragging the divider beside it resizes it, and the width is kept', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.menu('Window', 'Files Sidebar');
  const width = async () => (await panel(page).boundingBox())!.width;
  expect(await width()).toBe(200);
  const edge = (await page.getByRole('separator', { name: 'Resize Files and Welcome to Golem Docs' }).boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + 100);
  await page.mouse.down();
  await page.mouse.move(edge.x + edge.width / 2 + 80, edge.y + 100, { steps: 4 });
  await page.mouse.up();
  expect(await width()).toBe(280);
  await page.reload();
  await app.ready();
  expect(await width()).toBe(280);
});

test('right click makes a folder, renames it, and deletes it with what is in it', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const file = text('inside.txt', 'kept');
  await importFile(app, file);
  await waitForSaved(page, file.name);
  await app.menu('Window', 'Files Sidebar');

  await openFilesTreeMenu(panel(page).locator('.wm-files-tree'));
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  await page.locator('.wm-files-rename').fill('Notes');
  await page.keyboard.press('Enter');
  const folder = panel(page).locator('.wm-files-folder', { hasText: 'Notes' });
  await expect(folder).toHaveCount(1);

  await row(page, 'inside').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move…' }).click();
  await moveTo(page, 'Notes');
  // The folder a document is moved into opens, so it shows there without clicking the folder.
  await expect(row(page, 'inside')).toHaveCount(1);

  await folder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete folder' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.locator('.wm-delete-list li')).toHaveText(['Notes/', 'Notes/inside.txt']);
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(folder).toHaveCount(0);
  await expect(row(page, 'inside')).toHaveCount(0);
});

test('right click offers the types used last, and New on the toolbar makes and shows the last one', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.md', '# second')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  // The type used last is the one the toolbar's New makes, and its tooltip says so.
  const newButton = page.getByRole('toolbar').getByRole('button', { name: 'New', exact: true });
  await expect(newButton).toHaveAttribute('title', /^New Markdown \(\.md\)/);
  await expect(newButton.locator('.wm-file-icon svg')).toHaveCount(1);

  await app.menu('Window', 'Files Sidebar');
  await openFilesTreeMenu(panel(page).locator('.wm-files-tree'));
  const rows = page.locator('.wm-popup-menu').first().getByRole('menuitem');
  await expect(rows.nth(0)).toHaveText('New Markdown (.md)');
  await expect(rows.nth(1)).toHaveText('New Plain Text (.txt)');
  // Only types used are offered: two so far, then the list of them all.
  await expect(rows.nth(2)).toHaveText('New document');
  await expect(rows.nth(0).locator('svg')).toHaveCount(1);

  await rows.nth(1).click();
  await waitForOpen(app, 'Document1');
  expect(await formatLabel(page)).toBe('Plain Text');
  await expect(newButton).toHaveAttribute('title', /^New Plain Text \(\.txt\)/);
});

test('collapse all closes every folder', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.menu('Window', 'Files Sidebar');
  await openFilesTreeMenu(panel(page).locator('.wm-files-tree'));
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  await page.locator('.wm-files-rename').fill('Notes');
  await page.keyboard.press('Enter');
  const folder = panel(page).locator('.wm-files-folder', { hasText: 'Notes' });
  await dropFileOn(folder, text('inside.txt', 'kept'));
  await waitForOpen(app, 'inside.txt');
  await waitForSaved(page, 'inside.txt');
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, 'inside')).toHaveCount(1);

  // Its own buttons are in its pane's bar.
  await page.locator('.wm-pane-header', { has: page.getByRole('tab', { name: 'Files', exact: true }) }).getByRole('button', { name: 'Collapse all' }).click();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await expect(row(page, 'inside')).toHaveCount(0);
  // The open document is in it, but the folder stays closed until another document is opened.
  await page.waitForTimeout(300);
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  // With nothing open there is nothing to collapse.
  const bar = page.locator('.wm-pane-header', { has: page.getByRole('tab', { name: 'Files', exact: true }) });
  await expect(bar.getByRole('button', { name: 'Collapse all' })).toBeDisabled();
  // The keyboard isn't lost when the button it pressed greys out.
  await folder.click();
  await bar.getByRole('button', { name: 'Collapse all' }).focus();
  await page.keyboard.press('Enter');
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await expect(panel(page).locator('.wm-files-tree .wm-files-row:focus')).toHaveCount(1);

  // A right click offers it too: on the folder, and on the empty part of the list.
  await folder.click();
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  await expect(bar.getByRole('button', { name: 'Collapse all' })).toBeEnabled();
  await folder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Collapse all' }).click();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await folder.click();
  await openFilesTreeMenu(panel(page).locator('.wm-files-tree'));
  await page.getByRole('menuitem', { name: 'Collapse all' }).click();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
});

test('New folder sits by the title and Collapse all at the far end of the bar', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.menu('Window', 'Files Sidebar');
  const bar = page.locator('.wm-pane-header', { has: page.getByRole('tab', { name: 'Files', exact: true }) });
  const title = (await bar.getByRole('tab', { name: 'Files', exact: true }).boundingBox())!;
  const add = (await bar.getByRole('button', { name: 'New folder' }).boundingBox())!;
  const collapse = (await bar.getByRole('button', { name: 'Collapse all' }).boundingBox())!;
  const menu = (await bar.getByRole('button', { name: 'Pane menu' }).boundingBox())!;
  expect(add.x - (title.x + title.width)).toBeLessThan(8);
  expect(collapse.x - (add.x + add.width)).toBeGreaterThan(8);
  expect(menu.x - (collapse.x + collapse.width)).toBeLessThan(8);
});

test('a file dropped from the computer goes in the folder it is dropped on, or the one of the document it is dropped on', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.menu('Window', 'Files Sidebar');
  await openFilesTreeMenu(panel(page).locator('.wm-files-tree'));
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  await page.locator('.wm-files-rename').fill('Notes');
  await page.keyboard.press('Enter');
  const folder = panel(page).locator('.wm-files-folder', { hasText: 'Notes' });
  await expect(folder).toHaveCount(1);

  await dropFileOn(folder, text('first.txt', 'one'));
  await waitForOpen(app, 'first.txt');
  expect(await app.text()).toBe('one');
  await waitForSaved(page, 'first.txt');
  // The folder opens to show it, one level in.
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, 'first')).toHaveAttribute('aria-level', '2');

  await dropFileOn(row(page, 'first'), text('second.txt', 'two'));
  await waitForOpen(app, 'second.txt');
  await waitForSaved(page, 'second.txt');
  await expect(row(page, 'second')).toHaveAttribute('aria-level', '2');

  // Below the rows: the top level.
  await dropFileOn(panel(page).locator('.wm-files-tree'), text('third.txt', 'three'));
  await waitForOpen(app, 'third.txt');
  await waitForSaved(page, 'third.txt');
  await expect(row(page, 'third')).toHaveAttribute('aria-level', '1');
});

test('several files dropped on a folder together are imported into it, without opening any', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.menu('Window', 'Files Sidebar');
  await openFilesTreeMenu(panel(page).locator('.wm-files-tree'));
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  await page.locator('.wm-files-rename').fill('Inbox');
  await page.keyboard.press('Enter');
  const folder = panel(page).locator('.wm-files-folder', { hasText: 'Inbox' });
  await expect(folder).toHaveCount(1);

  await dropFilesOn(folder, [text('one.txt', '1'), text('two.md', '# 2'), text('tool.exe', 'MZ\0\0')]);
  await expect.poll(() => status(page)).toContain('Imported documents: 2');
  await expect(folder).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, 'one')).toHaveAttribute('aria-level', '2');
  await expect(row(page, 'two')).toHaveAttribute('aria-level', '2');
  expect(await app.page.title()).toMatch(/^Welcome/);
});

test('one row of the tree is in the tab order, it follows the focus, and Left goes to the folder a row is in', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.menu('Window', 'Files Sidebar');
  await openFilesTreeMenu(panel(page).locator('.wm-files-tree'));
  await page.getByRole('menuitem', { name: 'New folder' }).click();
  await page.locator('.wm-files-rename').fill('Box');
  await page.keyboard.press('Enter');
  const folder = panel(page).locator('.wm-files-folder', { hasText: 'Box' });
  await dropFileOn(folder, text('inside.txt', 'in'));
  await waitForOpen(app, 'inside.txt');
  await waitForSaved(page, 'inside.txt');

  // One row at a time is in the tab order (the last one focused), and it moves with the focus.
  await expect(panel(page).locator('.wm-files-row[tabindex="0"]')).toHaveCount(1);
  await row(page, 'inside').focus();
  await expect(row(page, 'inside')).toHaveAttribute('tabindex', '0');
  // Left from inside a folder goes to the folder.
  await page.keyboard.press('ArrowLeft');
  await expect(folder).toBeFocused();
  await expect(folder).toHaveAttribute('tabindex', '0');
  await expect(row(page, 'inside')).toHaveAttribute('tabindex', '-1');
});

test('a document is renamed from its menu, keeping its extension', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.md', '# second')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  await app.menu('Window', 'Files Sidebar');
  await row(page, 'alpha').click({ button: 'right' });
  // Grouped: opening it, then changing it (Rename, Move, Encrypt and Delete), with a divider between.
  const menu = page.locator('.wm-popup-menu').first();
  const entries = await menu.locator(':scope > [role=menuitem], :scope > [role=separator]').evaluateAll((els) => els.map((el) => (el.getAttribute('role') === 'separator' ? '|' : (el.textContent ?? '').trim())));
  expect(entries.slice(entries.indexOf('|'))).toEqual(['|', 'Rename', 'Move…', 'Encrypt…', 'Delete']);
  expect(entries[0]).toBe('Open');
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const field = page.locator('.wm-files-rename');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('alpha');
  await field.fill('first');
  await page.keyboard.press('Enter');
  await expect(row(page, 'first')).toHaveText(/first\.txt/);
  await expect(row(page, 'alpha')).toHaveCount(0);
  await page.reload();
  await app.ready();
  await expect(row(page, 'first')).toHaveCount(1);
});

test('the open text file renamed from its menu, or from the title, is saved under the new name', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.txt', 'the second')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  // beta.txt, imported last, is the one open: a text file is saved under its text editor's name, which has to follow.
  await app.menu('Window', 'Files Sidebar');
  await row(page, 'beta').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.locator('.wm-files-rename').fill('gamma');
  await page.keyboard.press('Enter');
  await waitForSaved(page, 'gamma.txt');
  await expect(row(page, 'gamma')).toHaveCount(1);
  await expect(row(page, 'beta')).toHaveCount(0);
  // The title renames it the same way.
  const title = page.getByLabel('Document name');
  await title.fill('delta');
  await title.press('Enter');
  await waitForSaved(page, 'delta.txt');
  await page.reload();
  await app.ready();
  await expect(row(page, 'delta')).toHaveCount(1);
  await expect(row(page, 'gamma')).toHaveCount(0);
});

test('a long press with a finger opens a row\'s menu, and lifting the finger does not open the document', { tag: '@heavy' }, async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.md', '# second')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  await app.menu('Window', 'Files Sidebar');
  await expect(row(page, 'beta')).toHaveClass(/wm-files-current/);
  const box = await boxOf(row(page, 'alpha')); // the list is redrawn as the documents are read
  const at = { clientX: box.x + 20, clientY: box.y + box.height / 2, pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, composed: true };
  await row(page, 'alpha').dispatchEvent('pointerdown', at);
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await page.evaluate((init) => window.dispatchEvent(new PointerEvent('pointerup', init)), at);
  await row(page, 'alpha').dispatchEvent('click', { clientX: at.clientX, clientY: at.clientY });
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await expect(row(page, 'beta')).toHaveClass(/wm-files-current/);
});

test('a reload puts the tree back where it was scrolled to, and keeps Trash open', async ({ app, page }) => {
  await page.setViewportSize({ width: 1280, height: 500 });
  await app.goto('?doc=welcome');
  await app.menu('Window', 'Files Sidebar');
  const tree = panel(page).locator('.wm-files-tree');
  await dropFilesOn(tree, Array.from({ length: 30 }, (_, i) => text(`note ${String(i).padStart(2, '0')}.txt`, `${i}`)));
  await expect.poll(() => status(page)).toContain('Imported documents: 30');
  await expect(row(page, 'note 29')).toHaveCount(1);

  const box = (await tree.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 240);
  await expect.poll(() => tree.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  const scrolled = await tree.evaluate((el) => el.scrollTop);

  await page.reload();
  await app.ready();
  await expect.poll(() => tree.evaluate((el) => el.scrollTop)).toBe(scrolled);

  await panel(page).getByRole('button', { name: 'Trash', exact: true }).click();
  await expect(panel(page).getByRole('tree', { name: 'Trash' })).toBeVisible();
  await page.reload();
  await app.ready();
  await expect(panel(page).getByRole('tree', { name: 'Trash' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Files' }).click();
  await expect(tree).toBeVisible();
  await expect.poll(() => tree.evaluate((el) => el.scrollTop)).toBe(scrolled);
});

test('only the open document is marked: none for Welcome, and one after opening another', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('alpha.txt', 'the first'), text('beta.md', '# second')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  await app.menu('Window', 'Files Sidebar');
  await expect(row(page, 'beta')).toHaveClass(/wm-files-current/);
  await page.goto('/?doc=welcome');
  await app.ready();
  await expect(panel(page)).toBeVisible();
  await expect(row(page, 'alpha')).toHaveCount(1);
  await expect(panel(page).locator('.wm-files-current')).toHaveCount(0);
  await row(page, 'alpha').click();
  await expect(row(page, 'alpha')).toHaveClass(/wm-files-current/);
  await expect(panel(page).locator('.wm-files-current')).toHaveCount(1);
  // The pointer resting on another row is not another mark: hovering looks different from being open.
  await row(page, 'beta').hover();
  const look = (name: string) => row(page, name).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await look('beta')).not.toBe(await look('alpha'));
});
