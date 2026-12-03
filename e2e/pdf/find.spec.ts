// Edit › Find in a PDF: matches are selected and gone to, one after another and round again, and there is nothing to replace.

import { expect, test } from '../fixtures';
import { makePdf, openPdf } from './helpers';

const sample = () =>
  makePdf({
    pages: [
      [
        { text: 'The quick brown fox', x: 40, y: 240, size: 18 },
        { text: 'jumps over the lazy dog', x: 40, y: 200, size: 18 },
      ],
      [{ text: 'A lazy afternoon', x: 40, y: 240, size: 18 }],
    ],
  });

/** The page the selection is on, from 0. */
const selectedPage = (app: import('../fixtures').App) =>
  app.page.evaluate(() => {
    const w = window as unknown as { selectionState: { focus: { page: number } | null }; pages: { id: number }[] };
    const focus = w.selectionState.focus;
    return focus ? w.pages.findIndex((p) => p.id === focus.page) : -1;
  });

test.describe('Find in a PDF', () => {
  test('Find Next and Enter select each match in turn, across pages and round to the first; a word not there says so', async ({ app }) => {
    await openPdf(app, sample());
    await app.press('ControlOrMeta+f');
    const dialog = app.page.getByRole('dialog', { name: 'Find and Replace' });
    await expect(dialog).toBeVisible();
    const field = dialog.getByRole('textbox', { name: 'Find what' });
    await field.fill('lazy');
    await expect.poll(() => app.selectedText()).toBe('lazy');
    expect(await selectedPage(app)).toBe(0);
    await dialog.getByRole('button', { name: 'Find Next' }).click();
    await expect.poll(() => selectedPage(app)).toBe(1);
    expect(await app.selectedText()).toBe('lazy');
    // Enter in the field goes on, round to the first page.
    await field.press('Enter');
    await expect.poll(() => selectedPage(app)).toBe(0);
    // Back again with Find Previous.
    await dialog.getByRole('button', { name: 'Find Previous' }).click();
    await expect.poll(() => selectedPage(app)).toBe(1);
    // A match may run from one line to the next.
    await field.fill('fox jumps');
    await expect.poll(() => app.selectedText()).toBe('fox\njumps');
    await field.fill('zebra');
    await dialog.getByRole('button', { name: 'Find Next' }).click();
    await expect(dialog.getByRole('status').first()).toHaveText(/no matches|not found/i);
  });

  test('there is no Replace: not in the Edit menu, not as a tab, and its shortcut opens Find', async ({ app }) => {
    await openPdf(app, sample());
    await app.menubar.getByRole('menuitem', { name: /^Edit$/ }).click();
    await expect(app.page.getByRole('menu').getByRole('menuitem', { name: /^Find/ })).toBeVisible();
    await expect(app.page.getByRole('menu').getByRole('menuitem', { name: /^Replace/ })).toHaveCount(0);
    await app.page.keyboard.press('Escape');
    await app.menu('Edit', 'Find…');
    const dialog = app.page.getByRole('dialog', { name: 'Find and Replace' });
    await expect(dialog.getByRole('tab', { name: 'Find' })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.getByRole('tab', { name: 'Replace' })).toBeHidden();
    await expect(dialog.getByRole('button', { name: 'Replace All' })).toBeHidden();
    await dialog.getByRole('textbox', { name: 'Find what' }).press('ControlOrMeta+h');
    await expect(dialog.getByRole('tab', { name: 'Find' })).toHaveAttribute('aria-selected', 'true');
    await expect(dialog.getByRole('textbox', { name: 'Replace with' })).toBeHidden();
  });
});
