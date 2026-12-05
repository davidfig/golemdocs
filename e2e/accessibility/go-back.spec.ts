// Go Back's list of documents from the keyboard alone (ui/toolbar.ts `historyButton`): F6 to the toolbar, Shift+F10 on the
// button opens the list as a menu, the arrows move through it and Enter goes there.

import { test, expect } from '../fixtures';

test('Go Back’s list opens with Shift+F10, is a named menu of documents, and Enter goes to the one picked', async ({ app, page }) => {
  await app.goto('?doc=fonts');
  for (const doc of ['welcome', 'privacy']) {
    await page.evaluate((d) => window.golem.doc.open(d), doc);
    await app.idle();
  }
  await expect(page).toHaveTitle(/^Privacy Policy/);
  const back = page.getByRole('toolbar', { name: 'Standard' }).getByRole('button', { name: 'Go Back' });
  await expect(back).toHaveAttribute('aria-haspopup', 'menu');
  await app.focus();
  await app.press('F6');
  await app.press('F6');
  await expect(back).toBeFocused();
  await app.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Go Back' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Welcome to Golem Docs', 'Fonts']);
  await expect(menu.getByRole('menuitem', { name: 'Welcome to Golem Docs' })).toBeFocused();
  await app.press('ArrowDown');
  await app.press('Enter');
  await expect(page).toHaveTitle(/^Fonts/);
  await expect(menu).toHaveCount(0);
});
