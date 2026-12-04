import { expect, test } from '../fixtures';
import { openFilesTreeMenu } from './helpers';

// The list of types New makes is long: a search box at its top finds one by typing.
test.describe('Searching the types New makes', () => {
  test('the toolbar list filters as you type, and Enter makes the first type left', async ({ app, page }) => {
    await app.blank();
    await page.getByRole('button', { name: 'New options' }).click();
    const search = page.getByRole('searchbox', { name: 'Search types' });
    await expect(search).toBeFocused();
    const list = page.getByRole('listbox', { name: 'New' });
    const all = await list.getByRole('option').count();
    // Its groups are divided by lines that are only seen: a list box holds options, not separators.
    await expect(list.locator('.wm-sep').first()).toBeVisible();
    await expect(list.getByRole('separator')).toHaveCount(0);
    await page.keyboard.type('markdown');
    await expect(list.getByRole('option')).toHaveCount(1);
    // One row left: no divider beside it.
    await expect(list.locator('.wm-sep:visible')).toHaveCount(0);
    await expect(list.getByRole('option')).toHaveText('Markdown (.md)');
    expect(all).toBeGreaterThan(1);
    await page.keyboard.type('zzz');
    await expect(list.getByRole('option')).toHaveCount(0);
    await expect(list.getByText('No matches')).toBeVisible();
    await search.fill('markdown');
    await page.keyboard.press('Enter');
    await expect(page).toHaveTitle(/\.md\b/);
  });

  test('Down goes from the box to the rows, Up from the first row back to it, and Escape closes the list', async ({ app, page }) => {
    await app.blank();
    await page.getByRole('button', { name: 'New options' }).click();
    const search = page.getByRole('searchbox', { name: 'Search types' });
    await page.keyboard.type('svg');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'SVG Drawing (.svg)' })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(search).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(search).toBeHidden();
  });

  test('the right-click menu’s list of every type can be searched too', async ({ app, page }) => {
    await app.blank();
    await app.menu('Window', 'Files Sidebar');
    await openFilesTreeMenu(page.locator('.wm-files .wm-files-tree'));
    await page.locator('.wm-popup-menu').first().getByRole('menuitem', { name: 'New document' }).hover();
    const submenu = page.getByRole('menu', { name: 'New document' });
    // Grouped as New's toolbar list is, with dividers between the groups.
    await expect(submenu.getByRole('separator').first()).toBeVisible();
    await submenu.getByRole('searchbox', { name: 'Search types' }).fill('csv');
    await expect(submenu.getByRole('menuitem')).toHaveCount(1);
    await expect(submenu.getByRole('menuitem')).toHaveText('CSV (Comma-Separated) (.csv)');
    // The pointer passing back over New document leaves the submenu as it was, search and all.
    await page.locator('.wm-popup-menu').first().getByRole('menuitem', { name: 'New document' }).hover({ position: { x: 10, y: 5 } });
    await expect(submenu.getByRole('searchbox', { name: 'Search types' })).toHaveValue('csv');
    await expect(submenu.getByRole('menuitem')).toHaveCount(1);
  });
});
