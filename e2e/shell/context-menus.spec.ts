// Right-click menus read like the menu bar (QA 6.16): the same words for the same commands, and the document's menu offers
// Synonyms only for a word that is really under the pointer.

import { expect, test } from '../fixtures';
import { clickAt, DOC, lineGaps } from '../editing/helpers';

test('right-clicking below the text offers no Synonyms; right-clicking a word does', async ({ app, page }) => {
  const text = 'The quick fox.';
  await app.blank();
  await app.editor.focus();
  await page.keyboard.insertText(text);
  await expect.poll(() => app.text()).toBe(text);
  await app.press(`${DOC}+Home`);
  const gaps = await lineGaps(app, text.length);
  const popup = page.getByRole('menu', { name: 'Edit' }).first();
  // Well below the only line, on the empty page.
  await clickAt(app, { x: gaps[4].x, y: gaps[0].y + 200 }, { button: 'right' });
  await expect(popup.getByRole('menuitem', { name: 'Paste', exact: true })).toBeVisible();
  await expect(popup.getByRole('menuitem', { name: 'Synonyms', exact: true })).toHaveCount(0);
  await expect(popup.getByRole('menuitem', { name: 'Thesaurus', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await clickAt(app, { x: (gaps[4].x + gaps[9].x) / 2, y: gaps[0].y }, { button: 'right' });
  await expect(popup.getByRole('menuitem', { name: 'Synonyms', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('a document’s menu in Files says Rename… as File › Rename… does', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await page.evaluate(async () => {
    const library = (window as unknown as { library: { entries: { name: string }[] } }).library;
    if (!library.entries.some((e) => e.name === 'Menu words.md')) await window.golem.vault.store('Menu words.md', 'Some text');
    window.golem.panes.show('files');
  });
  await app.idle();
  const row = page.locator('.wm-files .wm-files-file', { hasText: 'Menu words' });
  await row.click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'Rename…', exact: true })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Rename', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
});
