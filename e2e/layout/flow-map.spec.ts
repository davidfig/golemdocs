import type { Page } from '@playwright/test';
import { expect, test, type App } from '../fixtures';

/** The Overview pane, shown: in Flow it holds the map. */
async function openPanel(app: App): Promise<void> {
  await app.page.evaluate(() => window.golem.panes.show('pages'));
  await app.idle();
  await expect(app.page.getByRole('tab', { name: 'Overview', exact: true })).toBeVisible();
}

const cameraY = (page: Page) => page.evaluate(() => (window as unknown as { camera: { y: number } }).camera.y);

/**
 * Watches the map from the start: after every change to it, how many of the pictures on screen there are and how many have nothing
 * drawn on them (`window.mapSamples`).
 */
async function watchMapPictures(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const drawn = new WeakSet<HTMLCanvasElement>();
    const width = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')!;
    Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
      configurable: true,
      get() {
        return width.get!.call(this);
      },
      set(value: number) {
        drawn.delete(this);
        width.set!.call(this, value);
      },
    });
    const put = CanvasRenderingContext2D.prototype.putImageData;
    CanvasRenderingContext2D.prototype.putImageData = function (this: CanvasRenderingContext2D, ...args: Parameters<typeof put>) {
      drawn.add(this.canvas);
      return put.apply(this, args);
    } as typeof put;
    const samples: [shown: number, blank: number][] = [];
    (window as unknown as { mapSamples: typeof samples }).mapSamples = samples;
    const check = () => {
      const map = document.querySelector<HTMLElement>('.wm-flowmap:not([hidden])');
      if (!map || map.hidden) return;
      const r = map.getBoundingClientRect();
      const shown = [...map.querySelectorAll<HTMLCanvasElement>('canvas.wm-flowmap-piece')].filter((c) => {
        const b = c.getBoundingClientRect();
        return b.bottom > r.top && b.top < r.bottom;
      });
      samples.push([shown.length, shown.filter((c) => !drawn.has(c)).length]);
    };
    const watch = setInterval(() => {
      const map = document.querySelector('.wm-flowmap:not([hidden])');
      if (!map) return;
      clearInterval(watch);
      new MutationObserver(check).observe(map, { attributes: true, childList: true, subtree: true });
    }, 5);
  });
}

/** The samples `watchMapPictures` took, from the `from`th on: any where more pictures on screen were blank than in the one before. */
async function wentBlank(page: Page, from = 0): Promise<[number, number][]> {
  const samples = (await page.evaluate(() => (window as unknown as { mapSamples: [number, number][] }).mapSamples)).slice(from);
  return samples.filter(([, blank], i) => i > 0 && blank > samples[i - 1][1]);
}

test.describe("Flow's map", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
  });

  test('in Flow the Overview shows the document as a map, with its headings written over it', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.flow');
    await app.idle();
    await openPanel(app);
    const map = page.getByRole('scrollbar', { name: 'Document overview' });
    await expect(map).toBeVisible();
    // The pieces are drawn, and the first heading is written over them.
    await expect(page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-piece').first()).toBeVisible();
    await expect(page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-label').first()).toHaveText('Welcome to Golem Docs');
    await expect(page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-view')).toBeVisible();
    // The list of pages is out of sight while the map shows, and back in Print Layout.
    await expect(page.getByRole('listbox', { name: 'Pages' })).toBeHidden();
    await app.run('view.print');
    await app.idle();
    await expect(page.getByRole('listbox', { name: 'Pages' })).toBeVisible();
    await expect(map).toBeHidden();
  });

  test('typing leaves the pictures on screen as they are until they are drawn again', async ({ app, page }) => {
    await watchMapPictures(page);
    await app.goto('?doc=welcome');
    await app.run('view.flow');
    await app.idle();
    await openPanel(app);
    await expect(page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-piece').first()).toBeVisible();
    await page.waitForTimeout(500); // every picture drawn
    const from = await page.evaluate(() => (window as unknown as { mapSamples: unknown[] }).mapSamples.length);
    // Each keystroke lays the paragraph's piece out again: its picture is kept until the typing pauses, never cleared.
    await page.evaluate(() => window.golem.doc.select(1, 0));
    await app.idle();
    for (const ch of 'Typing here.') {
      await page.keyboard.type(ch);
      await page.waitForTimeout(40);
    }
    await app.idle();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { mapSamples: unknown[] }).mapSamples.length)).toBeGreaterThan(from);
    expect(await wentBlank(page, from)).toEqual([]);
  });

  test('a press on the map scrolls the document there, and a heading\'s label goes to the heading', { tag: '@heavy' }, async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.flow');
    await app.idle();
    await openPanel(app);
    const map = page.getByRole('scrollbar', { name: 'Document overview' });
    const box = (await page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-track').boundingBox())!;
    // Near the end of the map, at its right edge (past the labels, which are only as wide as their text).
    const panel = (await map.boundingBox())!;
    await page.mouse.click(panel.x + panel.width - 4, box.y + box.height - 8);
    await app.idle();
    await expect.poll(() => cameraY(page)).toBeGreaterThan(100);
    await expect(map).not.toHaveAttribute('aria-valuenow', '0');
    // The last label: its heading comes to the top of the view.
    await page.keyboard.press('Home');
    await app.idle();
    const label = page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-label').last();
    const text = (await label.textContent())!;
    await label.click();
    await app.idle();
    expect(await cameraY(page)).toBeGreaterThan(100);
    // Where the heading is on screen: its paragraph's caret, from the top of the view (CSS pixels).
    const paragraph = (await app.outline())!.find((n) => n.kind === 'heading' && n.text === text)!.paragraph;
    await page.evaluate((p) => window.golem.doc.select(p, 0), paragraph);
    await app.idle();
    const top = await page.evaluate(() => {
      const w = window as unknown as { camera: { y: number; zoom: number }; pages: { id: number; y: number }[] };
      const c = window.golem.selection().caret as unknown as { page: number; y: number };
      return (w.pages.find((x) => x.id === c.page)!.y + c.y - w.camera.y) * w.camera.zoom * (96 / 72);
    });
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThan(120);
  });

  test('while a long book is laid out, no picture on screen goes blank', { tag: '@heavy' }, async ({ app, page }) => {
    test.setTimeout(120_000);
    // Opens in Flow, and watches the map from the start.
    await page.addInitScript(() => localStorage.setItem('word.viewMode', 'flow'));
    await watchMapPictures(page);
    const load = async () => {
      await page.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded === true, null, { timeout: 100_000 });
      await page.evaluate(() => (window as unknown as { golem: { waitIdle(ms: number): Promise<void> } }).golem.waitIdle(100_000));
    };
    await page.goto('/?doc=war-and-peace');
    await load();
    await openPanel(app); // kept through the reload, with the rest of the layout
    // Half way through the book, then opened again: the book is laid out from its start while the view is brought back to the
    // place being read, so the newest pieces keep arriving on screen.
    const map = page.getByRole('scrollbar', { name: 'Document overview' });
    const panel = (await map.boundingBox())!;
    await page.mouse.click(panel.x + panel.width - 4, panel.y + panel.height / 2);
    await app.idle();
    await page.waitForTimeout(1500); // the place being read is kept
    await page.reload();
    await load();
    await expect(map).toBeVisible();
    const samples = await page.evaluate(() => (window as unknown as { mapSamples: [number, number][] }).mapSamples);
    // Pictures are only ever added: the number of blank ones on screen never goes up, and none is left at the end.
    expect(samples.length).toBeGreaterThan(0);
    expect(await wentBlank(page)).toEqual([]);
    expect(samples.at(-1)![1]).toBe(0);
  });

  test('a long book has pictures only for the part of the map in view', { tag: '@heavy' }, async ({ app, page }) => {
    test.setTimeout(120_000);
    await app.goto('?doc=war-and-peace');
    await page.waitForFunction(() => (window as unknown as { loaded: boolean }).loaded === true, null, { timeout: 100_000 });
    await app.run('view.flow');
    await page.evaluate(() => (window as unknown as { golem: { waitIdle(ms: number): Promise<void> } }).golem.waitIdle(100_000));
    await openPanel(app);
    const pieces = await page.evaluate(() => (window as unknown as { pages: unknown[] }).pages.length);
    expect(pieces).toBeGreaterThan(300);
    await expect(page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-piece').first()).toBeVisible();
    expect(await page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-piece').count()).toBeLessThan(20);
    expect(await page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-label').count()).toBeLessThan(120);
    // Half way down the panel: the document goes about half way through, and the map follows with new pictures.
    const panel = (await page.getByRole('scrollbar', { name: 'Document overview' }).boundingBox())!;
    await page.mouse.click(panel.x + panel.width - 4, panel.y + panel.height / 2);
    await app.idle();
    const now = Number(await page.getByRole('scrollbar', { name: 'Document overview' }).getAttribute('aria-valuenow'));
    expect(now).toBeGreaterThan(35);
    expect(now).toBeLessThan(65);
    expect(await page.locator('.wm-flowmap:not([hidden]) .wm-flowmap-piece').count()).toBeLessThan(20);
  });
});
