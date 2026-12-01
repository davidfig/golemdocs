// The pane system from the keyboard and to a screen reader (docs/panes.md, docs/architecture/accessibility.md): each pane is a
// named region, a group's tabs a tab list, each divider a named separator the arrow keys move; F6 goes from pane to pane, and
// moving or closing a pane is said.

import type { Page } from '@playwright/test';
import { expect, test, type App } from '../fixtures';

const said = (page: Page) => page.locator('.wm-sr-only[aria-live="polite"]');
const width = async (page: Page, id: string): Promise<number> => (await page.evaluate(() => window.golem.panes.list())).find((p) => p.id === id)!.rect!.width;

/** The welcome document with Files and Search stacked in one group, then Overview, then the document. */
async function setUp(app: App): Promise<void> {
  await app.goto('?doc=welcome');
  await app.page.evaluate(() => {
    window.golem.panes.show('files');
    window.golem.panes.show('pages');
    window.golem.panes.show('search');
  });
  await app.idle();
}

test.describe('Panes', () => {
  test('each pane is a region named by its title, and a group of several panes is a tab list', async ({ app, page }) => {
    await setUp(app);
    await expect(page.getByRole('region', { name: 'Search' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Overview' })).toBeVisible();
    // The document pane names its own landmarks (the page, a player), so it is not a region of its own.
    await expect(page.getByRole('region', { name: 'Welcome to Golem Docs' })).toHaveCount(0);
    const tabs = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: 'Files', exact: true }) });
    await expect(tabs.getByRole('tab')).toHaveCount(2);
    const search = tabs.getByRole('tab', { name: 'Search', exact: true });
    await expect(search).toHaveAttribute('aria-selected', 'true');
    // The tab says which pane it shows.
    await expect(search).toHaveAttribute('aria-controls', 'wm-pane-search');
  });

  test('a click on empty space in a pane gives it the keyboard, so the arrow keys go on from there', async ({ app, page }) => {
    await setUp(app);
    await app.focus();
    const pages = page.locator('.wm-pages');
    const box = (await pages.boundingBox())!;
    // Below the thumbnails: nothing there takes the focus itself.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 20);
    const current = page.getByRole('option', { name: 'Page 1', exact: true });
    await expect(current).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'Page 2', exact: true })).toBeFocused();
  });

  test('F6 goes through the tab list and each pane in reading order; the arrow keys choose a tab, Delete closes it', async ({ app, page }) => {
    await setUp(app);
    await app.focus();
    // From the document, F6 runs past the status bar and the menus round to the panes on the left.
    const stops: string[] = [];
    for (let i = 0; i < 12 && stops.length < 3; i++) {
      await page.keyboard.press('F6');
      const where = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (el?.getAttribute('role') === 'tab') return 'tabs';
        return el?.closest<HTMLElement>('.wm-pane')?.dataset.pane ?? '';
      });
      if (where && !stops.includes(where)) stops.push(where);
    }
    expect(stops).toEqual(['tabs', 'search', 'pages']);

    // Back to the tab list: Left shows Files.
    await page.keyboard.press('Shift+F6');
    await page.keyboard.press('Shift+F6');
    await expect(page.getByRole('tab', { name: 'Search', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: 'Files', exact: true })).toBeFocused();
    await expect(page.getByRole('tab', { name: 'Files', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.wm-files')).toBeVisible();
    // Delete closes it, and a screen reader hears so; the focus stays on the tabs.
    await page.keyboard.press('Delete');
    await expect(said(page)).toHaveText('Files closed');
    await expect(page.getByRole('tab', { name: 'Files', exact: true })).toHaveCount(0);
  });

  test('a divider is a named separator: the arrow keys move it, Enter evens out the two sides', async ({ app, page }) => {
    await setUp(app);
    const divider = page.getByRole('separator', { name: 'Resize Search and Overview' });
    await expect(divider).toHaveAttribute('aria-orientation', 'vertical');
    const before = await width(page, 'search');
    await divider.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => width(page, 'search')).toBe(before + 16);
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(() => width(page, 'search')).toBeLessThan(before + 16);
    await expect(divider).toBeFocused();
    // Overview wider than Search (Search can't go under its least width), then Enter evens the two out.
    await page.getByRole('separator', { name: 'Resize Overview and Welcome to Golem Docs' }).focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(() => width(page, 'pages')).toBeGreaterThan((await width(page, 'search')) + 20);
    await divider.focus();
    await page.keyboard.press('Enter');
    await expect.poll(async () => Math.abs((await width(page, 'search')) - (await width(page, 'pages')))).toBeLessThan(2);
    const now = Number(await divider.getAttribute('aria-valuenow'));
    expect(now).toBeGreaterThanOrEqual(49);
    expect(now).toBeLessThanOrEqual(51);
  });

  test('the Window menu moves the pane with the keyboard, and the move is said', async ({ app, page }) => {
    await setUp(app);
    await page.getByRole('tab', { name: 'Overview', exact: true }).focus();
    await page.keyboard.press('Shift+F10');
    const menu = page.getByRole('menu', { name: 'Pane menu' });
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Move Pane Right' }).click();
    await expect(said(page)).toHaveText('Overview moved');
    await page.evaluate(() => window.golem.panes.focus('pages'));
    await app.run('window.nextPane');
    await expect(said(page)).toHaveText(/pane$/);
  });

  test('closing the pane that has the keyboard gives it to a pane still there', async ({ app, page }) => {
    await setUp(app);
    await page.evaluate(() => window.golem.panes.focus('pages'));
    await app.run('window.closePane');
    await expect(said(page)).toHaveText('Overview closed');
    const ids = (await page.evaluate(() => window.golem.panes.list())).map((p) => p.id);
    const active = await page.evaluate(() => window.golem.panes.active());
    expect(ids).toContain(active);
    // The keyboard went with it, so the Window menu still works on a pane.
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest<HTMLElement>('.wm-pane')?.dataset.pane ?? '')).toBe(active);
  });

  test('after a pane moves, the page reads the panes in the order they are laid out', async ({ app, page }) => {
    await setUp(app);
    // The page's order of group headers and panes, and the order the layout reads in: each group's header, then its panes.
    const inPage = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.wm-pane-header, .wm-pane')].map((el) => (el.dataset.pane ? el.dataset.pane : `header ${el.dataset.group}`)));
    const laidOut = () =>
      page.evaluate(() => {
        const order: string[] = [];
        for (const pane of window.golem.panes.list()) {
          if (!order.includes(`header ${pane.group}`)) order.push(`header ${pane.group}`);
          order.push(pane.id);
        }
        return order;
      });
    // Overview to the left of Files and Search, then Search to the far right.
    await page.evaluate(() => window.golem.panes.move('pages', { pane: 'files', edge: 'left' }));
    await app.idle();
    expect(await inPage()).toEqual(await laidOut());
    await page.evaluate(() => window.golem.panes.move('search', { window: 'right' }));
    await app.idle();
    expect(await inPage()).toEqual(await laidOut());
  });

  test('the dividers and the active tab show in Windows contrast themes', async ({ app, page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await setUp(app);
    const divider = page.locator('.wm-pane-divider:visible').first();
    const color = await divider.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(color).not.toBe('rgba(0, 0, 0, 0)');
  });
});
