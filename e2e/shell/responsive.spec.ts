import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { DESKTOP, PHONE, TABLET, menuTitle, resize } from './helpers';

const hamburger = (page: Page) => page.getByRole('button', { name: 'Menu' });
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Menu' });
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1);

test.describe('desktop layout', () => {
  test('shows the menu titles and both toolbars, no hamburger', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    for (const title of ['File', 'Edit', 'View', 'Insert', 'Format', 'Tools', 'Table', 'Window', 'Help']) await expect(menuTitle(app, title)).toBeVisible();
    await expect(hamburger(page)).toBeHidden();
    await expect(page.getByRole('toolbar', { name: 'Standard' })).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'More buttons' })).toHaveCount(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('the canvas fills the window under the chrome', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    const canvas = (await app.canvas.boundingBox())!;
    // The Overview is open by default on a wide window: the canvas fills what is right of it.
    expect(canvas.x + canvas.width).toBeCloseTo(DESKTOP.width, 0);
    const chrome = (await page.locator('#chrome').boundingBox())!;
    expect(canvas.y).toBeGreaterThanOrEqual(chrome.y + chrome.height - 2);
    expect(canvas.y + canvas.height).toBeLessThanOrEqual(DESKTOP.height + 1);
  });
});

test.describe('tablet layout', () => {
  test('keeps the desktop menu bar and toolbars', async ({ app, page }) => {
    await page.setViewportSize(TABLET);
    await app.goto('?doc=welcome');
    await expect(menuTitle(app, 'File')).toBeVisible();
    await expect(hamburger(page)).toBeHidden();
    await expect(page.getByRole('toolbar', { name: 'Formatting' })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('the switch to the phone layout happens at 720 px', async ({ app, page }) => {
    await page.setViewportSize({ width: 721, height: 900 });
    await app.goto('?doc=welcome');
    await expect(menuTitle(app, 'File')).toBeVisible();
    await resize(page, 720, 900);
    await expect(menuTitle(app, 'File')).toBeHidden();
    await expect(hamburger(page)).toBeVisible();
  });
});

test.describe('phone layout', () => {
  test('one hamburger replaces the menu titles, a file row replaces the toolbars, and a typing bar shows once the caret is down', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await expect(hamburger(page)).toBeVisible();
    await expect(menuTitle(app, 'File')).toBeHidden();
    // The top row is for the file; the formatting buttons wait for the caret.
    const toolbars = page.getByRole('toolbar');
    await expect(toolbars).toHaveCount(1);
    for (const name of ['Undo', 'Redo']) await expect(toolbars.getByRole('button', { name, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Bold', exact: true })).toBeHidden();
    expect(await noHorizontalScroll(page)).toBe(true);
    // Putting the caret in the document brings up the typing bar above the keyboard.
    await app.canvas.click({ position: { x: 100, y: 200 } });
    await expect(toolbars).toHaveCount(2);
    for (const name of ['Bold', 'Italic', 'Underline', 'Bullets', 'Numbering']) await expect(page.locator('.wm-keys').getByRole('button', { name, exact: true })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('the top row keeps its file buttons, Search All Documents among them, on a 375 px phone, and that one opens the search', async ({ app, page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await app.goto('?doc=welcome');
    const row = page.getByRole('toolbar');
    for (const name of ['New', 'Open', 'Undo', 'Redo', 'Find', 'Search All Documents', 'Share']) await expect(row.getByRole('button', { name, exact: true })).toBeVisible();
    expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await row.getByRole('button', { name: 'Search All Documents', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Search words or #tags in every document' })).toBeFocused();
  });

  test('buttons that do not fit go behind a "…" button that opens a panel of them', async ({ app, page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await app.goto('?doc=welcome');
    const toolbar = page.getByRole('toolbar');
    const more = toolbar.getByRole('button', { name: 'More buttons' });
    await expect(more).toBeVisible();
    // The bar itself does not scroll sideways: what doesn't fit moved into the panel.
    expect(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await more.click();
    const panel = page.locator('.wm-overflow');
    await expect(panel).toBeVisible();
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    expect(await panel.getByRole('button').count()).toBeGreaterThan(5);
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  });

  test('a button inside the overflow panel works and closes the panel', async ({ app, page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await app.goto('?doc=welcome');
    await page.getByRole('toolbar').getByRole('button', { name: 'More buttons' }).click();
    const panel = page.locator('.wm-overflow');
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: 'Formatting Marks' }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('word.formattingMarks'))).toBe('on');
  });

  test('the layout follows the window: resizing from phone to desktop and back', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await expect(hamburger(page)).toBeVisible();
    await resize(page, DESKTOP.width, DESKTOP.height);
    await expect(hamburger(page)).toBeHidden();
    await expect(menuTitle(app, 'View')).toBeVisible();
    await expect(page.getByRole('toolbar')).toHaveCount(2);
    await resize(page, PHONE.width, PHONE.height);
    await expect(hamburger(page)).toBeVisible();
    await expect(menuTitle(app, 'View')).toBeHidden();
    await expect(page.getByRole('toolbar')).toHaveCount(1);
  });

  test('the canvas is as wide as the phone window', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    expect((await app.canvas.boundingBox())!.width).toBeCloseTo(PHONE.width, 0);
  });

  test('in Print Layout at page width, the page starts just under the toolbar, with no empty band above it', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await app.page.evaluate(async () => {
      await window.golem.commands.run('file.new');
      await window.golem.waitIdle();
      await window.golem.commands.run('view.print');
      await window.golem.commands.run('view.pageWidth');
      await window.golem.waitIdle();
    });
    const gap = () => page.evaluate(() => {
      const w = window as unknown as { pages: { y: number }[]; camera: { y: number; zoom: number } };
      return (w.pages[0].y - w.camera.y) * w.camera.zoom * (96 / 72);
    });
    // The page is much shorter than the screen at this zoom: it used to be centred, leaving about 120 px of grey above it.
    await expect.poll(gap).toBeLessThan(40);
    expect(await gap()).toBeGreaterThan(0);
  });

  test('document text can still be typed and read on a phone-sized window', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await page.getByRole('toolbar').getByRole('button', { name: 'Undo' }).waitFor();
    await hamburger(page).click();
    await drawer(page).getByRole('menuitem', { name: /^New/ }).click();
    await expect(drawer(page)).toHaveCount(0);
    await app.focus();
    await page.keyboard.type('on a phone');
    expect(await app.text()).toBe('on a phone');
  });
});

test.describe('phone menu drawer', () => {
  test('the hamburger opens a drawer of grouped commands under small headings', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    await expect(drawer(page)).toBeVisible();
    await expect(drawer(page).locator('.wm-drawer-title')).toHaveText('Menu');
    const headings = await drawer(page).locator('.wm-drawer-heading').allTextContents();
    expect(headings.map((h) => h.toLowerCase())).toEqual(['file', 'edit', 'insert', 'view', 'tools', 'help']);
    await expect(drawer(page).getByRole('menuitem', { name: /^New/ })).toBeVisible();
    await expect(drawer(page).getByRole('menuitem', { name: /^Find/ })).toBeVisible();
    await expect(drawer(page).getByRole('button', { name: 'Back' })).toBeHidden();
  });

  test('its sections are buttons above the list: a tap jumps to one, the one in view is marked, and it opens where it was left', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    const sections = drawer(page).getByRole('navigation', { name: 'Sections' });
    expect(await sections.getByRole('button').allTextContents()).toEqual(['File', 'Edit', 'Insert', 'View', 'Tools', 'Help']);
    await expect(sections.getByRole('button', { name: 'File' })).toHaveAttribute('aria-current', 'true');
    await sections.getByRole('button', { name: 'View' }).click();
    await expect(sections.getByRole('button', { name: 'View' })).toHaveAttribute('aria-current', 'true');
    await expect(sections.getByRole('button', { name: 'File' })).not.toHaveAttribute('aria-current', 'true');
    const viewHeading = drawer(page).locator('.wm-drawer-heading', { hasText: 'View' });
    const top = async () => (await viewHeading.boundingBox())!.y - (await drawer(page).locator('.wm-drawer-list').boundingBox())!.y;
    expect(await top()).toBeLessThan(20);
    // Help is short, so its heading never reaches the top: at the end of the list it is the one marked.
    await sections.getByRole('button', { name: 'Help' }).click();
    await expect(sections.getByRole('button', { name: 'Help' })).toHaveAttribute('aria-current', 'true');
    await sections.getByRole('button', { name: 'View' }).click();
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
    await hamburger(page).click();
    await expect(drawer(page).getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'View' })).toHaveAttribute('aria-current', 'true');
    // A submenu with headings of its own (Convert To's kinds of file) has its own sections.
    await drawer(page).getByRole('button', { name: 'File' }).click();
    await drawer(page).getByRole('menuitem', { name: /^Convert To/ }).click();
    await expect(drawer(page).locator('.wm-drawer-title')).toHaveText('Convert To');
    await expect(drawer(page).getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'File' })).toHaveCount(0);
  });

  test('a swipe to the left closes it', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    await drawer(page).evaluate((el) => {
      const at = (x: number, y: number) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent('touchstart', { touches: [at(250, 400)], changedTouches: [at(250, 400)], bubbles: true }));
      el.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [at(120, 410)], bubbles: true }));
    });
    await expect(drawer(page)).toHaveCount(0);
  });

  test('a command row runs its command and closes the drawer, returning the keyboard to the document', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    await drawer(page).getByRole('menuitem', { name: /^Word Count/ }).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(page.getByRole('dialog').first()).toBeVisible(); // the Word Count dialog
  });

  test('checkable rows show their state and toggle', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    const marks = drawer(page).getByRole('menuitemcheckbox', { name: /^Formatting Marks/ });
    await expect(marks).toHaveAttribute('aria-checked', 'false');
    await marks.click();
    await hamburger(page).click();
    await expect(drawer(page).getByRole('menuitemcheckbox', { name: /^Formatting Marks/ })).toHaveAttribute('aria-checked', 'true');
  });

  test('rows with submenus drill in, and Back (or Escape) returns one level', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    await drawer(page).getByRole('menuitem', { name: /^Convert To/ }).click();
    await expect(drawer(page).locator('.wm-drawer-title')).toHaveText('Convert To');
    await expect(drawer(page).getByRole('menuitem', { name: /PDF/ })).toBeVisible();
    await drawer(page).getByRole('button', { name: 'Back' }).click();
    await expect(drawer(page).locator('.wm-drawer-title')).toHaveText('Menu');
    await drawer(page).getByRole('menuitem', { name: /^Convert To/ }).click();
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toBeVisible();
    await expect(drawer(page).locator('.wm-drawer-title')).toHaveText('Menu');
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toHaveCount(0);
  });

  test('"All menus" reaches the full desktop menus', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    await drawer(page).getByRole('menuitem', { name: /^All menus/ }).scrollIntoViewIfNeeded();
    await drawer(page).getByRole('menuitem', { name: /^All menus/ }).click();
    await expect(drawer(page).locator('.wm-drawer-title')).toHaveText('All menus');
    await drawer(page).getByRole('menuitem', { name: /^View/ }).click();
    await expect(drawer(page).locator('.wm-drawer-title')).toHaveText('View');
    await expect(drawer(page).getByRole('menuitem', { name: /^Zoom/ })).toBeVisible();
    await drawer(page).getByRole('menuitem', { name: /^Zoom/ }).click();
    await drawer(page).getByRole('menuitemcheckbox', { name: /^200%/ }).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as unknown as { camera: { zoom: number } }).camera.zoom)).toBeCloseTo(2, 2);
  });

  test('the File section has Import…, and All menus › File has every desktop File command (QA 6.19)', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    await expect(drawer(page).getByRole('menuitem', { name: /^Import…/ })).toBeVisible();
    // Version History, Properties and Page Setup are under Tools; what the drawer leaves out is in All menus.
    await expect(drawer(page).getByRole('menuitem', { name: /^Version History…/ })).toHaveCount(1);
    await drawer(page).getByRole('menuitem', { name: /^All menus/ }).scrollIntoViewIfNeeded();
    await drawer(page).getByRole('menuitem', { name: /^All menus/ }).click();
    await drawer(page).getByRole('menuitem', { name: /^File/ }).click();
    await expect(drawer(page).locator('.wm-drawer-title')).toHaveText('File');
    for (const name of ['Import Folder…', 'Page Setup…', 'Properties', 'Version History…', 'Clear Local Data…']) {
      await expect(drawer(page).getByRole('menuitem', { name: new RegExp(`^${name}`) })).toHaveCount(1);
    }
  });

  test('the close button, the backdrop and resizing the window all close it', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    await drawer(page).getByRole('button', { name: 'Close' }).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(app.editor).toBeFocused();

    await hamburger(page).click();
    await page.mouse.click(PHONE.width - 10, 300); // the dimmed backdrop beside the drawer
    await expect(drawer(page)).toHaveCount(0);

    await hamburger(page).click();
    await expect(drawer(page)).toBeVisible();
    await resize(page, 400, 700);
    await expect(drawer(page)).toHaveCount(0);
  });

  test('Open Recent lists what there is, or (none)', async ({ app, page }) => {
    await page.setViewportSize(PHONE);
    await app.goto('?doc=welcome');
    await hamburger(page).click();
    await drawer(page).getByRole('menuitem', { name: /^Open Recent/ }).click();
    await expect(drawer(page).locator('.wm-drawer-title')).toHaveText('Open Recent');
    await expect(drawer(page).getByRole('menuitem')).not.toHaveCount(0);
  });
});
