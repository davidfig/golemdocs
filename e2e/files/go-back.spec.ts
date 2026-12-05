// File › Go Back and Go Forward (navHistory.ts): the documents opened in the tab, through the toolbar's arrows, the keys
// (⌃- and ⌃⇧- on a Mac, Alt+← and Alt+→ elsewhere) and the list a right click on an arrow shows.

import type { Page } from '@playwright/test';
import { expect, test, type App } from './fixtures';
import { waitForOpen } from './helpers';

const isMac = (page: Page) => page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform));
const back = (page: Page) => page.getByRole('toolbar', { name: 'Standard' }).getByRole('button', { name: 'Go Back' });
const forward = (page: Page) => page.getByRole('toolbar', { name: 'Standard' }).getByRole('button', { name: 'Go Forward' });

/** Opens the built-in documents `docs` in turn, each a step in the history. */
async function openInTurn(app: App, ...docs: [string, string][]): Promise<void> {
  for (const [doc, name] of docs) {
    await app.page.evaluate((d) => window.golem.doc.open(d), doc);
    await waitForOpen(app, name);
  }
}

test('the arrows and the keys go back and forward through the documents opened', async ({ app, page }) => {
  await app.goto('?doc=fonts');
  await expect(back(page)).toBeDisabled();
  await expect(forward(page)).toBeDisabled();
  await openInTurn(app, ['welcome', 'Welcome to Golem Docs'], ['privacy', 'Privacy Policy']);
  await expect(back(page)).toBeEnabled();

  await back(page).click();
  await waitForOpen(app, 'Welcome to Golem Docs');
  await expect(forward(page)).toBeEnabled();

  const mac = await isMac(page);
  await app.focus();
  await page.keyboard.press(mac ? 'Control+Minus' : 'Alt+ArrowLeft');
  await waitForOpen(app, 'Fonts');
  await expect(back(page)).toBeDisabled();

  await app.focus();
  await page.keyboard.press(mac ? 'Control+Shift+Minus' : 'Alt+ArrowRight');
  await waitForOpen(app, 'Welcome to Golem Docs');
  await forward(page).click();
  await waitForOpen(app, 'Privacy Policy');
  await expect(forward(page)).toBeDisabled();

  // The File menu has them too, with their keys.
  await app.menu('File', 'Go Back');
  await waitForOpen(app, 'Welcome to Golem Docs');
});

test('a right click on Go Back lists the documents before, nearest first, to go straight to one', async ({ app, page }) => {
  await app.goto('?doc=fonts');
  await openInTurn(app, ['welcome', 'Welcome to Golem Docs'], ['privacy', 'Privacy Policy']);
  await back(page).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Go Back' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Welcome to Golem Docs', 'Fonts']);
  // The toolbar's own right-click menu (Customize Toolbars) stays shut.
  await expect(page.getByRole('dialog', { name: 'Customize Toolbars' })).toHaveCount(0);
  await menu.getByRole('menuitem', { name: 'Fonts' }).click();
  await waitForOpen(app, 'Fonts');
  // Forward now has both, nearest first.
  await forward(page).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Go Forward' }).getByRole('menuitem')).toHaveText(['Welcome to Golem Docs', 'Privacy Policy']);
  await page.keyboard.press('Escape');
});

test('on the Documents screen, Go Back closes it and goes back to the document under it', async ({ app, page }) => {
  await app.goto('?doc=fonts');
  await openInTurn(app, ['welcome', 'Welcome to Golem Docs']);
  await app.menu('File', 'Open…');
  const screen = page.getByRole('region', { name: 'Documents' });
  await expect(screen).toBeVisible();
  // The screen covers the menus: the key is how to go back from it. Its own step is not a document: Back closes it and shows the
  // one under it, and the next Back the one before that.
  await page.keyboard.press((await isMac(page)) ? 'Control+Minus' : 'Alt+ArrowLeft');
  await expect(screen).toBeHidden();
  await waitForOpen(app, 'Welcome to Golem Docs');
  await back(page).click();
  await waitForOpen(app, 'Fonts');
});
