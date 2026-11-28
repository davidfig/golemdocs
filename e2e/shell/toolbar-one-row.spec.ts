// View › Toolbars › Show on One Row (on by default): Standard and Formatting share one row, and what doesn't fit is
// behind one "…" at its end. Tools › Options › View repeats the toolbar settings.

import type { Page } from '@playwright/test';
import { expect, pickChoice, test } from '../fixtures';
import { choose } from './helpers';

const row = (page: Page) => page.locator('.wm-toolbars');
const standard = (page: Page) => page.getByRole('toolbar', { name: 'Standard' }).first();
const formatting = (page: Page) => page.getByRole('toolbar', { name: 'Formatting' }).first();
const more = (page: Page) => row(page).getByRole('button', { name: 'More buttons' }).filter({ visible: true });
const panel = (page: Page) => page.locator('.wm-overflow.wm-popup');
const top = (page: Page, which: 'Standard' | 'Formatting') => (which === 'Standard' ? standard(page) : formatting(page)).evaluate((el) => el.getBoundingClientRect().top);
const onOneRow = async (page: Page) => (await top(page, 'Formatting')) === (await top(page, 'Standard'));

test.describe('Toolbars on one row', () => {
  test.use({ viewport: { width: 1000, height: 700 }, oneRowDefault: true });

  test('is on by default, with the rest behind "…"; turned off, it wraps and stays off', async ({ app, page }) => {
    await app.blank();
    expect(await onOneRow(page)).toBe(true);
    await expect(more(page)).toHaveCount(1);
    expect(await row(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const oneRow = await row(page).evaluate((el) => el.offsetHeight);

    await choose(app, 'View', 'Toolbars', 'Show on One Row');
    await expect(more(page)).toHaveCount(0);
    expect(await top(page, 'Formatting')).toBeGreaterThan(await top(page, 'Standard'));
    expect(await row(page).evaluate((el) => el.offsetHeight)).toBeGreaterThan(oneRow);
    expect(await page.evaluate(() => localStorage.getItem('word.toolbarsOneRow'))).toBe('off');

    await page.reload();
    await app.ready();
    await expect(more(page)).toHaveCount(0);
    await choose(app, 'View', 'Toolbars', 'Show on One Row');
    await expect(more(page)).toHaveCount(1);
    expect(await onOneRow(page)).toBe(true);
  });

  test('a button behind "…" works, and Escape closes the panel', async ({ app, page }) => {
    await app.blank();
    await app.type('Milk');
    await more(page).click();
    await expect(more(page)).toHaveAttribute('aria-expanded', 'true');
    const bullets = panel(page).getByRole('button', { name: 'Bullets', exact: true });
    await expect(bullets).toBeVisible();
    await bullets.click();
    await expect.poll(async () => (await app.outline())?.[0]?.kind).toBe('item');
    // The panel stays open for another button, as on a phone, until Escape.
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toHaveCount(0);
    await expect(more(page)).toHaveAttribute('aria-expanded', 'false');
  });

  test('a text box behind "…" (the font size, say) can be clicked into and typed in', async ({ app, page }) => {
    await page.setViewportSize({ width: 760, height: 700 });
    await app.blank();
    await more(page).click();
    const box = panel(page).locator('input[role=combobox]:not([readonly])').filter({ visible: true }).first();
    await box.click();
    await expect(box).toBeFocused();
    await box.fill('');
    await page.keyboard.type('14');
    await expect(box).toHaveValue(/14/);
    await expect(panel(page)).toBeVisible();
  });

  test('a window wide enough shows every button and no "…"', async ({ app, page }) => {
    await page.setViewportSize({ width: 1600, height: 800 });
    await app.blank();
    await expect(formatting(page)).toBeVisible();
    await expect(more(page)).toHaveCount(0);
    expect(await onOneRow(page)).toBe(true);
  });

  test('Tools › Options › View has the same toolbar settings', async ({ app, page }) => {
    await app.blank();
    await choose(app, 'Tools', 'Options…');
    const dialog = page.getByRole('dialog', { name: 'Options' });
    await dialog.getByRole('tab', { name: 'View' }).click();
    const oneRow = dialog.getByRole('checkbox', { name: 'Show on One Row' });
    await expect(oneRow).toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: 'Show Toolbars' })).toBeChecked();
    await expect(dialog.getByRole('checkbox', { name: 'Formatting', exact: true })).toBeChecked();
    await oneRow.uncheck();
    await expect(more(page)).toHaveCount(0);
    expect(await top(page, 'Formatting')).toBeGreaterThan(await top(page, 'Standard'));
    await dialog.getByRole('checkbox', { name: 'Formatting', exact: true }).uncheck();
    await expect(formatting(page)).toBeHidden();
    await expect(dialog).toBeVisible();
  });

  test('Customize opened from Tools › Options gives the keyboard back to Options, whose checkboxes follow what it changed', async ({ app, page }) => {
    await app.blank();
    await choose(app, 'Tools', 'Options…');
    const dialog = page.getByRole('dialog', { name: 'Options' });
    await dialog.getByRole('tab', { name: 'View' }).click();
    const formattingCheck = dialog.getByRole('checkbox', { name: 'Formatting', exact: true });
    await expect(formattingCheck).toBeChecked();
    const customizeButton = dialog.getByRole('button', { name: /^Customize/ });
    await customizeButton.click();
    const customize = page.locator('dialog.wm-customize');
    await pickChoice(customize.getByRole('button', { name: 'Toolbar', exact: true }), 'Formatting');
    await customize.getByRole('checkbox', { name: /Show this toolbar/ }).uncheck();
    await customize.locator('.wm-dialog-buttons').getByRole('button', { name: 'Close' }).click();
    await expect(customize).toHaveCount(0);
    await expect(customizeButton).toBeFocused();
    await expect(formattingCheck).not.toBeChecked();
  });
});
