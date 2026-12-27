// The Mac app (a stand-in shell here) can hide the row above the toolbars (Tools › Options): the menus are the system's, the
// document's pane names it in a header of its own, with the save indicator and the account, and whatever is at the window's top
// left keeps clear of its close, minimize and zoom buttons. docs/architecture/desktop.md, "Title bar".

import type { Page } from '@playwright/test';
import { expect, test, type App } from '../fixtures';

/** The room the window's buttons take at the left (MAC_WINDOW_BUTTONS). */
const BUTTONS = 78;

async function macShell(page: Page, hidden: boolean): Promise<void> {
  await page.addInitScript((hide) => {
    localStorage.setItem('word.vaultAsked', '1'); // no first-launch question about the vault folder
    if (hide) localStorage.setItem('golem.macHideTitleRow', 'on');
    Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
    // A screen bigger than the window, as a real one is (headless Chromium makes them the same): a window as big as its screen
    // is in the Mac's own full screen (fillsScreen).
    Object.defineProperty(screen, 'width', { configurable: true, get: () => 1920 });
    Object.defineProperty(screen, 'height', { configurable: true, get: () => 1080 });
    // The rows the page asks the shell to centre the window's buttons in (window_buttons_center).
    const rows: (number | null)[] = [];
    (window as unknown as { buttonRows: typeof rows }).buttonRows = rows;
    const invoke = async (command: string, args?: { height: number | null }) => {
      if (command === 'window_buttons_center') rows.push(args!.height);
      return null;
    };
    const listen = async () => () => {};
    (window as unknown as { __TAURI__: unknown }).__TAURI__ = { core: { invoke }, event: { listen } };
  }, hidden);
}

/** A new document, from the command (the menus in the window are hidden with the row). */
async function newDocument(app: App): Promise<void> {
  await app.goto('?doc=welcome');
  await app.run('file.new');
  await expect.poll(() => app.page.evaluate(() => window.golem.state().document)).not.toMatch(/Welcome/);
  await app.idle();
}

const header = (page: Page) => page.locator('.wm-pane-header:not([hidden])', { has: page.getByRole('tab', { name: /Welcome to Golem Docs/ }) });

test('hidden, the document pane is named in its header, which holds the save indicator and the account', async ({ app, page }) => {
  await macShell(page, true);
  await app.goto('?doc=welcome');
  await expect(page.locator('.wm-menubar')).toBeHidden();
  await expect(page.getByLabel('Document name')).toBeHidden();
  await expect(header(page)).toBeVisible();
  await expect(header(page).locator('.wm-sync')).toBeVisible();
  await expect(header(page).locator('.wm-account')).toHaveCount(1);
  // The first toolbar is now at the window's top: it starts after the window's buttons, and drags the window.
  const first = page.locator('.wm-toolbar:not([hidden])').first();
  expect((await first.boundingBox())!.x).toBeGreaterThanOrEqual(BUTTONS);
  await expect(first).toHaveAttribute('data-tauri-drag-region', '');
});

test('hidden, full screen leaves nothing but the document: no pane header', async ({ app, page }) => {
  await macShell(page, true);
  await app.goto('?doc=welcome');
  await expect(header(page)).toBeVisible();
  await app.run('view.fullScreen');
  await app.idle();
  await expect(page.locator('.wm-pane-header:not([hidden])')).toHaveCount(0);
  await app.run('view.fullScreen');
  await app.idle();
  await expect(header(page)).toBeVisible();
  await expect(header(page).locator('.wm-sync')).toBeVisible();
});

test("hidden, the Mac's own full screen (the green button) drops the bar's name, save indicator and account too", async ({ app, page }) => {
  await macShell(page, true);
  await app.goto('?doc=welcome');
  await expect(header(page).locator('.wm-sync')).toBeVisible();
  // The page is not told about the Mac's full screen: the window just grows to fill the screen.
  const fill = (on: boolean) =>
    page.evaluate((on) => {
      const size = on ? { width: innerWidth, height: innerHeight } : { width: 1920, height: 1080 };
      Object.defineProperty(screen, 'width', { configurable: true, get: () => size.width });
      Object.defineProperty(screen, 'height', { configurable: true, get: () => size.height });
      window.dispatchEvent(new Event('resize'));
    }, on);
  await fill(true);
  await app.idle();
  await expect(page.locator('.wm-pane-header:not([hidden])')).toHaveCount(0);
  await fill(false);
  await app.idle();
  await expect(header(page).locator('.wm-sync')).toBeVisible();
});

test('with no toolbars, the header in the top left corner keeps clear of the window buttons and drags the window', async ({ app, page }) => {
  await macShell(page, true);
  await app.goto('?doc=welcome');
  await app.run('view.toolbars');
  await app.idle();
  const corner = page.locator('.wm-pane-header:not([hidden])').filter({ has: page.locator('.wm-pane-tab') });
  const topLeft = await corner.evaluateAll((els) =>
    els
      .map((el) => ({ rect: el.getBoundingClientRect(), tabs: el.querySelector('.wm-pane-tabs')!.getBoundingClientRect(), drag: el.hasAttribute('data-tauri-drag-region') }))
      .find((h) => h.rect.top < 1 && h.rect.left < 1),
  );
  expect(topLeft).toBeTruthy();
  expect(topLeft!.tabs.left).toBeGreaterThanOrEqual(78);
  expect(topLeft!.drag).toBe(true);
});

test('turned off in Options, the row comes back with the save indicator and the account', async ({ app, page }) => {
  await macShell(page, true);
  await app.goto('?doc=welcome');
  await app.run('tools.options');
  const dialog = page.getByRole('dialog', { name: 'Options' });
  await dialog.getByRole('tab', { name: 'View' }).click();
  const hide = dialog.getByRole('checkbox', { name: /Hide the title bar/ });
  await expect(hide).toBeChecked();
  // Menus in the window need the row: that choice waits while it is hidden.
  await expect(dialog.getByRole('checkbox', { name: /Also show the menus in the window/ })).toBeDisabled();
  await hide.uncheck();
  await expect(dialog.getByRole('checkbox', { name: /Also show the menus in the window/ })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Document name')).toBeVisible();
  await expect(page.locator('.wm-doctitle-meta .wm-sync')).toHaveCount(1);
  await expect(page.locator('.wm-corner .wm-account')).toHaveCount(1);
  await expect(page.locator('.wm-pane-window .wm-sync')).toHaveCount(0);
  // Alone in the window, the document needs no header again.
  await expect(header(page)).toHaveCount(0);
});

test('shown (the default), the row names the document and the document pane has no header', async ({ app, page }) => {
  await macShell(page, false);
  await app.goto('?doc=welcome');
  await expect(page.getByLabel('Document name')).toBeVisible();
  await expect(page.locator('.wm-corner .wm-account')).toHaveCount(1);
  await expect(header(page)).toHaveCount(0);
});

test('View › Title Bar hides and shows the row, and is ticked while it shows', async ({ app, page }) => {
  await macShell(page, false);
  await app.goto('?doc=welcome');
  await expect.poll(() => page.evaluate(() => window.golem.commands.list('view.titleBar')[0]?.checked)).toBe(true);
  await app.run('view.titleBar');
  await app.idle();
  await expect(page.getByLabel('Document name')).toBeHidden();
  await expect(header(page).locator('.wm-sync')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.golem.commands.list('view.titleBar')[0]?.checked)).toBe(false);
  await app.run('view.titleBar');
  await app.idle();
  await expect(page.getByLabel('Document name')).toBeVisible();
});

test('hidden, the window buttons are centred in what is at the top: the first toolbar, else the pane headers; shown, macOS places them', async ({ app, page }) => {
  await macShell(page, true);
  await app.goto('?doc=welcome');
  const last = () => page.evaluate(() => (window as unknown as { buttonRows: (number | null)[] }).buttonRows.at(-1));
  const first = page.locator('.wm-toolbar:not([hidden])').first();
  const box = (await first.boundingBox())!;
  await expect.poll(last).toBe(Math.round(2 * (box.y + box.height / 2)));
  await app.run('view.toolbars');
  await app.idle();
  // A pane header is 28px: centred above its 1px border, like its title.
  await expect.poll(last).toBe(27);
  await app.run('view.titleBar');
  await app.idle();
  await expect.poll(last).toBe(null);
});

test('hidden, a text file’s extension shows once, on the chip and not on its tab', async ({ app, page }) => {
  await macShell(page, true);
  await app.goto('?doc=welcome');
  await page.evaluate(async () => window.golem.doc.open(`local:${await window.golem.vault.store('main.py', 'print(1)')}`));
  const doc = page.locator('.wm-pane-header:not([hidden])', { has: page.locator('.wm-format-chip') });
  await expect(doc.getByRole('tab', { selected: true })).toHaveText('main');
  await expect(doc.locator('.wm-format-chip')).toContainText('.py');
});

test('hidden, the format chip follows the name to the document tab, whose name leaves out the extension', async ({ app, page }) => {
  await macShell(page, true);
  await newDocument(app);
  const name = await page.evaluate(() => window.golem.state().document);
  const stem = name.replace(/\.[^.]+$/, '');
  const doc = page.locator('.wm-pane-header:not([hidden])', { has: page.locator('.wm-format-chip') });
  await expect(doc).toHaveCount(1);
  // Right after the tabs, as it is right after the name in the row.
  expect(await doc.locator('.wm-format-chip').evaluate((el) => el.previousElementSibling?.classList.contains('wm-pane-tabs'))).toBe(true);
  await expect(doc.getByRole('tab', { selected: true })).toHaveText(stem);
  await expect(doc.locator('.wm-format-chip')).toContainText('.docx');
  // It still switches the type.
  await doc.locator('.wm-format-chip').click();
  await page.getByRole('option', { name: /^Markdown/ }).click();
  await expect.poll(() => page.evaluate(() => window.golem.state().kind)).toBe('md');
  await expect(doc.locator('.wm-format-chip')).toContainText('.md');
  // Full screen shows nothing but the document; out of it, the chip is back on the tab.
  await app.run('view.fullScreen');
  await app.idle();
  await expect(page.locator('.wm-format-chip')).toBeHidden();
  await app.run('view.fullScreen');
  await app.idle();
  await expect(doc.locator('.wm-format-chip')).toBeVisible();
  // The row shown again takes it back, and the tab (were it shown) has its whole name again.
  await app.run('view.titleBar');
  await app.idle();
  await expect(page.locator('.wm-doctitle-meta .wm-format-chip')).toHaveCount(1);
  await expect(page.locator('.wm-pane-header .wm-format-chip')).toHaveCount(0);
});

test("hidden, a document tab's menu has Convert To", async ({ app, page }) => {
  await macShell(page, true);
  await newDocument(app);
  const tab = page.locator('.wm-pane-header:not([hidden])', { has: page.locator('.wm-format-chip') }).getByRole('tab', { selected: true });
  await tab.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Convert To' }).click();
  await page.getByRole('menuitem', { name: /^Markdown/ }).click();
  await expect.poll(() => page.evaluate(() => window.golem.state().kind)).toBe('md');
});

test('hidden, with nothing open: the header names no document and shows no format or save state, only the account; a new document has them again', async ({ app, page }) => {
  await macShell(page, true);
  await newDocument(app);
  const headers = page.locator('.wm-pane-header:not([hidden])');
  await expect(headers.locator('.wm-format-chip')).toBeVisible();
  await app.run('file.close');
  await expect(page.locator('.wm-nothing-open')).toBeVisible();
  await app.idle();
  await expect(headers.locator('.wm-format-chip:visible')).toHaveCount(0);
  await expect(headers.locator('.wm-sync:visible')).toHaveCount(0);
  await expect(headers.locator('.wm-pane-tab:visible', { hasText: 'Document' })).toHaveCount(0);
  await expect(headers.locator('.wm-account')).toHaveCount(1);
  await app.run('file.new');
  await expect(page.locator('.wm-nothing-open')).toBeHidden();
  await expect(headers.locator('.wm-format-chip')).toBeVisible();
  await expect(headers.locator('.wm-sync')).toBeVisible();
  await expect(headers.locator('.wm-pane-tab:visible', { hasText: 'Document' })).toHaveCount(1);
});
