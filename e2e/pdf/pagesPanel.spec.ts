import { expect, MOD, test, type App } from '../fixtures';
import { editMode, makePdf, modeButton, openPdf, pageBoxes, pageCount, selectBetween, showPage } from './helpers';

const item = (app: App, index: number) => app.page.locator('.wm-pages-item').nth(index);
const panel = (app: App) => app.page.locator('.wm-pages');

const threePages = () =>
  makePdf({
    pages: [
      [{ text: 'Alpha page', x: 40, y: 240, size: 18 }],
      [{ text: 'Bravo page', x: 40, y: 240, size: 18 }],
      [{ text: 'Charlie page', x: 40, y: 240, size: 18 }],
    ],
  });

const threePagesFile = () => ({ name: 'three.pdf', mimeType: 'application/pdf', buffer: Buffer.from(threePages()) });

/** The text of each page, read by selecting across it in Fill In mode (where a drag selects text; from the far corner, as the palette sits over the near one). */
async function pageTexts(app: App): Promise<string[]> {
  await modeButton(app.page, 'Fill In').click();
  const boxes = await pageBoxes(app.page);
  const out: string[] = [];
  for (let i = 0; i < boxes.length; i++) {
    await showPage(app.page, i);
    out.push((await selectBetween(app.page, i, [boxes[i].width - 2 - i * 8, boxes[i].height - 2 - i * 8], [15, 15])).trim());
  }
  await editMode(app.page);
  return out;
}

test.describe('Overview', () => {
  // These are about the sidebar, which is open by default when the window has room: start from that, not from the suite's closed one.
  test.use({ sidebarDefault: true });

  test.describe('by default', () => {
    test('it is closed by default on a narrow window', async ({ app, page }) => {
      // The menu bar is a drawer on a narrow window, so just open a document.
      await page.setViewportSize({ width: 600, height: 800 });
      await app.goto('?doc=welcome');
      await expect(panel(app)).toBeHidden();
    });

    test('it is open by default when the window has room, until chosen otherwise', async ({ app, page }) => {
      await app.blank();
      await expect(panel(app)).toBeVisible();
      await app.menu('Window', 'Overview');
      await expect(panel(app)).toBeHidden();
      await page.reload();
      await app.ready();
      await expect(panel(app)).toBeHidden();
    });
  });

  test('Window › Overview pulls the panel out beside the document, with a thumbnail per page', async ({ app }) => {
    await openPdf(app, threePages());
    // Open by default when the window has room.
    await expect(panel(app)).toBeVisible();
    await expect(app.page.locator('.wm-pages-item')).toHaveCount(3);
    const beside = (await app.canvas.boundingBox())!.width;
    await app.menu('Window', 'Overview');
    await expect(panel(app)).toBeHidden();
    expect((await app.canvas.boundingBox())!.width).toBeGreaterThan(beside);
    await app.menu('Window', 'Overview');
    await expect(panel(app)).toBeVisible();
    // The thumbnails are drawn (a page is white; text makes some pixels dark).
    await expect
      .poll(() =>
        item(app, 0).locator('canvas').evaluate((c: HTMLCanvasElement) => {
          const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
          for (let i = 0; i < data.length; i += 4) if (data[i] < 200) return true;
          return false;
        }),
      )
      .toBe(true);
  });

  test('the choice is kept, and Alt+P toggles it', async ({ app }) => {
    await openPdf(app, threePages());
    await expect(panel(app)).toBeVisible();
    await app.page.keyboard.press('Alt+KeyP');
    await expect(panel(app)).toBeHidden();
    await app.page.reload();
    await app.ready();
    await expect(panel(app)).toBeHidden();
    await app.page.keyboard.press('Alt+KeyP');
    await expect(panel(app)).toBeVisible();
    await app.page.reload();
    await app.ready();
    await expect(panel(app)).toBeVisible();
    await app.page.getByRole('button', { name: 'Close Overview' }).click();
    await expect(panel(app)).toBeHidden();
  });

  test('opening another document keeps the panel open, emptied, instead of closing and reopening it', async ({ app }) => {
    await app.goto('?doc=welcome');
    await expect(panel(app)).toBeVisible();
    await expect(app.page.locator('.wm-pages-item')).not.toHaveCount(0);
    await app.page.evaluate(() => {
      const w = window as unknown as { __panelHidden: boolean };
      w.__panelHidden = false;
      const el = document.querySelector<HTMLElement>('.wm-pages')!;
      new MutationObserver(() => {
        if (el.hidden) w.__panelHidden = true;
      }).observe(el, { attributes: true, attributeFilter: ['hidden'] });
    });
    const chooser = app.page.waitForEvent('filechooser');
    await app.menu('File', 'Import…');
    await (await chooser).setFiles(threePagesFile());
    await expect(app.page.locator('.wm-pages-item')).toHaveCount(3, { timeout: 30_000 });
    expect(await app.page.evaluate(() => (window as unknown as { __panelHidden: boolean }).__panelHidden)).toBe(false);
  });

  test('dragging the divider beside it resizes it, and the thumbnails with it', async ({ app }) => {
    await app.goto('?doc=welcome');
    await expect(panel(app)).toBeVisible();
    const thumb = app.page.locator('.wm-pages-thumb').first();
    const before = (await thumb.boundingBox())!.width;
    // The Overview starts to the right of the document: its divider is on its left, and dragging it left widens it.
    const edge = (await app.page.getByRole('separator', { name: 'Resize Welcome to Golem Docs and Overview' }).boundingBox())!;
    await app.page.mouse.move(edge.x + edge.width / 2, edge.y + 100);
    await app.page.mouse.down();
    await app.page.mouse.move(edge.x + edge.width / 2 - 100, edge.y + 100, { steps: 4 });
    await app.page.mouse.up();
    await expect.poll(async () => Math.round((await thumb.boundingBox())!.width)).toBe(Math.round(before + 100));
    // Drawn again at the new size, not stretched.
    await expect.poll(() => thumb.evaluate((c: HTMLCanvasElement) => c.width / devicePixelRatio)).toBeGreaterThan(before + 90);
  });

  test('clicking a page goes to it, and the page in view is marked', async ({ app }) => {
    await openPdf(app, threePages());
    await expect(panel(app)).toBeVisible(); // open by default
    await expect(item(app, 0)).toHaveClass(/wm-pages-current/);
    await item(app, 2).click();
    await expect(item(app, 2)).toHaveClass(/wm-pages-current/);
    await expect(item(app, 0)).not.toHaveClass(/wm-pages-current/);
  });

  test('pages are dragged into order and deleted in Fill In mode, and stay so in Edit PDF', { tag: '@heavy' }, async ({ app }) => {
    await openPdf(app, threePages());
    await expect(panel(app)).toBeVisible(); // open by default
    // A PDF opens in Fill In: the pages can be rearranged without switching modes.
    await expect(item(app, 0)).toHaveAttribute('draggable', 'true');

    // Alpha dragged below Charlie.
    const last = (await item(app, 2).boundingBox())!;
    await item(app, 0).dragTo(item(app, 2), { targetPosition: { x: last.width / 2, y: last.height - 4 } });
    await expect.poll(() => pageTexts(app)).toEqual(['Bravo page', 'Charlie page', 'Alpha page']);

    // Delete the first (Bravo) with its button.
    await item(app, 0).hover();
    await item(app, 0).getByRole('button', { name: 'Delete page 1' }).click();
    await expect.poll(() => pageCount(app.page)).toBe(2);
    await expect(app.page.locator('.wm-pages-item')).toHaveCount(2);
    expect(await pageTexts(app)).toEqual(['Charlie page', 'Alpha page']);

    // Undo brings it back, panel and all.
    await app.page.keyboard.press(`${MOD}+z`);
    await expect.poll(() => pageCount(app.page)).toBe(3);
    await expect(app.page.locator('.wm-pages-item')).toHaveCount(3);
  });

  test('the Delete key deletes the focused page in Fill In mode, and the last page cannot be deleted', async ({ app }) => {
    await openPdf(app, threePages());
    await expect(panel(app)).toBeVisible(); // open by default
    await item(app, 1).focus();
    await app.page.keyboard.press('Delete');
    await expect.poll(() => pageCount(app.page)).toBe(2);
    await item(app, 0).focus();
    await app.page.keyboard.press('Delete');
    await expect.poll(() => pageCount(app.page)).toBe(1);
    await expect(app.page.locator('.wm-pages-delete').first()).toBeHidden();
    await item(app, 0).focus();
    await app.page.keyboard.press('Delete');
    expect(await pageCount(app.page)).toBe(1);
  });

  test.describe('with the default', () => {
    test('a Word document gets thumbnails and navigation, and can still be edited with the panel open', async ({ app }) => {
      await app.blank();
      await app.type('one');
      await app.press(`${MOD}+Enter`);
      await app.type('two');
      await expect(panel(app)).toBeVisible();
      await expect(app.page.locator('.wm-pages-item')).toHaveCount(2);
      await expect(app.page.locator('.wm-pages-delete').first()).toBeHidden();
      await expect(item(app, 0)).toHaveAttribute('draggable', 'false');
      await app.focus();
      await app.page.keyboard.type(' more');
      expect(await app.text()).toContain('two more');
      await item(app, 0).click();
      await expect(item(app, 0)).toHaveClass(/wm-pages-current/);
    });

    test('a long book has items only for the pages scrolled to, and the keyboard and screen readers still reach every page', async ({ app }) => {
      test.setTimeout(120_000);
      await app.goto('?doc=war-and-peace');
      await app.page.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded === true, null, { timeout: 100_000 });
      await app.page.evaluate(() => (window as unknown as { golem: { waitIdle(ms: number): Promise<void> } }).golem.waitIdle(100_000));
      const total = await app.page.evaluate(() => (window as unknown as { pages: unknown[] }).pages.length);
      expect(total).toBeGreaterThan(500);
      const list = app.page.getByRole('listbox', { name: 'Pages' });
      await expect(list).toBeVisible();
      // A few dozen items, not one per page, each saying which page of how many it is.
      const options = list.getByRole('option');
      expect(await options.count()).toBeLessThan(60);
      await expect(options.first()).toHaveAttribute('aria-setsize', String(total));
      await expect(options.first()).toHaveAttribute('aria-posinset', '1');
      // End and Home reach the last and first pages, making their items.
      await options.first().focus();
      await app.page.keyboard.press('End');
      const last = list.getByRole('option', { name: `Page ${total}`, exact: true });
      await expect(last).toBeFocused();
      await expect(last).toHaveAttribute('aria-posinset', String(total));
      expect(await options.count()).toBeLessThan(60);
      await app.page.keyboard.press('Home');
      await expect(list.getByRole('option', { name: 'Page 1', exact: true })).toBeFocused();
      // Scrolled halfway down by hand: the pages there get items, in order, with their thumbnails drawn.
      await list.hover();
      await list.evaluate((el) => (el.scrollTop = el.scrollHeight / 2));
      const middle = Math.round(total / 2);
      await expect.poll(async () => Number(await options.nth(1).getAttribute('aria-posinset'))).toBeGreaterThan(middle - 30);
      const numbers = await options.evaluateAll((els) => els.map((e) => Number(e.getAttribute('aria-posinset'))));
      expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
      expect(numbers.some((n) => Math.abs(n - middle) < 10)).toBe(true);
      await expect.poll(() => options.nth(2).locator('canvas').evaluate((c: HTMLCanvasElement) => c.width)).toBeGreaterThan(1);
    });
  });
});
