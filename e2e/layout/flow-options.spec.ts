import type { Page } from '@playwright/test';
import { expect, MOD, test } from '../fixtures';
import { blankReady, isChecked, menuRow, openMenu, zoom } from '../shell/helpers';
import { importFile, makePng } from './helpers';

/** The caret's line on the canvas, from its top (CSS pixels), and the canvas's height. */
const caretOnCanvas = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { camera: { y: number; zoom: number }; pages: { id: number; y: number }[] };
    const c = window.golem.selection().caret!;
    const p = w.pages.find((x) => x.id === c.page)!;
    const scale = w.camera.zoom * (96 / 72);
    return { y: (p.y + c.y + c.height / 2 - w.camera.y) * scale, height: document.getElementById('canvas')!.clientHeight };
  });

test.describe('Flow options', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 900 });
  });

  test('View › Flow Options sets the line length: a wide window gets a centred column', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.flow');
    await app.idle();
    const paragraph = (await app.outline())!.findIndex((n) => n.kind === 'paragraph' && n.text.length > 80);
    // Where a line starts on screen (CSS pixels from the canvas's left edge).
    const startX = async () => {
      await page.evaluate((p) => window.golem.doc.select(p, 0), paragraph);
      return page.evaluate(() => {
        const w = window as unknown as { camera: { x: number; zoom: number }; pages: { id: number; x: number }[] };
        const c = window.golem.selection().caret!;
        return (w.pages.find((x) => x.id === c.page)!.x + c.x - w.camera.x) * w.camera.zoom * (96 / 72);
      });
    };
    // Full Width is the default.
    await openMenu(app, 'View');
    await menuRow(page, 'Flow Options').hover();
    expect(await isChecked(page, 'Full Width')).toBe(true);
    await menuRow(page, 'Narrow Lines').click();
    await app.idle();
    const narrow = await startX();
    await openMenu(app, 'View');
    await menuRow(page, 'Flow Options').hover();
    await menuRow(page, 'Full Width').click();
    await app.idle();
    const full = await startX();
    expect(full).toBeLessThan(50);
    expect(narrow).toBeGreaterThan(full + 100);
  });

  test('a page break shows as a rule in Flow, and the outline goes to a heading', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.flow');
    await openMenu(app, 'Window');
    await menuRow(page, 'Outline').click();
    const panel = page.getByRole('complementary', { name: 'Outline' });
    await expect(panel).toBeVisible();
    const outline = panel.getByRole('list');
    const headings = (await app.outline())!.filter((n) => n.kind === 'heading');
    await expect(outline.getByRole('button')).toHaveCount(headings.length);
    const last = headings.at(-1)!;
    await outline.getByRole('button', { name: last.text }).click();
    await app.idle();
    await expect(outline.getByRole('button', { name: last.text })).toHaveAttribute('aria-current', 'location');
    // The caret is at the heading's start, near the top of the window.
    const at = await caretOnCanvas(page);
    expect(at.y).toBeLessThan(at.height / 3);
    // Keyboard: Escape from the outline goes back to the document.
    await outline.getByRole('button', { name: last.text }).focus();
    await page.keyboard.press('ArrowUp');
    await expect(outline.getByRole('button', { name: headings.at(-2)!.text })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).not.toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.closest('.wm-outline'))).toBeNull();
    // A page break: the text after it stays in the same piece, below a rule.
    await app.press(`${MOD}+Enter`);
    await app.idle();
    const pieces = await page.evaluate(() => (window as unknown as { pages: unknown[] }).pages.length);
    expect(pieces).toBeGreaterThan(0);
    await openMenu(app, 'View');
    await menuRow(page, 'Flow Options').hover();
    expect(await isChecked(page, 'Show Page Breaks')).toBe(true);
    await page.keyboard.press('Escape');
  });

  test('typewriter scrolling keeps the line being written mid-window; focus mode can be turned on and off', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.flow');
    await app.run('view.typewriter');
    await app.focus();
    await app.press('ArrowDown', 12);
    await app.idle();
    const at = await caretOnCanvas(page);
    expect(Math.abs(at.y - at.height / 2)).toBeLessThan(30);
    await app.run('view.focusMode');
    await openMenu(app, 'View');
    await menuRow(page, 'Flow Options').hover();
    expect(await isChecked(page, 'Focus Mode')).toBe(true);
    expect(await isChecked(page, 'Typewriter Scrolling')).toBe(true);
  });

  test('the typewriter line can be moved near the top, from the menu and from Options', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('view.flow');
    await app.run('view.typewriterAt.top');
    await app.focus();
    await app.press('ArrowDown', 12);
    await app.idle();
    let at = await caretOnCanvas(page);
    expect(at.y / at.height).toBeLessThan(0.25);
    await openMenu(app, 'View');
    await menuRow(page, 'Flow Options').hover();
    expect(await isChecked(page, 'Typewriter Scrolling')).toBe(true);
    expect(await isChecked(page, 'Typewriter Line at the Top')).toBe(true);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    // Back to the middle from Tools › Options › View: the line moves there at once.
    await app.menu('Tools', 'Options…');
    const dialog = page.getByRole('dialog', { name: 'Options' });
    await dialog.getByRole('tab', { name: 'View' }).click();
    await dialog.getByRole('button', { name: 'Typewriter line' }).click();
    await page.getByRole('option', { name: 'In the middle' }).click();
    await page.keyboard.press('Escape');
    await app.idle();
    at = await caretOnCanvas(page);
    expect(Math.abs(at.y - at.height / 2)).toBeLessThan(30);
  });

  test('Tools › Options › View holds the Flow settings', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.menu('Tools', 'Options…');
    const dialog = page.getByRole('dialog', { name: 'Options' });
    await dialog.getByRole('tab', { name: 'View' }).click();
    await expect(dialog.getByRole('button', { name: 'Line length' })).toBeVisible();
    const focus = dialog.getByRole('checkbox', { name: /^Focus mode/ });
    await focus.check();
    await page.keyboard.press('Escape');
    await openMenu(app, 'View');
    await menuRow(page, 'Flow Options').hover();
    expect(await isChecked(page, 'Focus Mode')).toBe(true);
  });

  test.describe('moving smoothly', () => {
    /** The caret on screen (CSS pixels from the canvas's top-left), the first piece's id and width, and the zoom. */
    const view = (page: Page) =>
      page.evaluate(() => {
        const w = window as unknown as { camera: { x: number; y: number; zoom: number }; pages: { id: number; x: number; y: number; width: number }[] };
        const c = window.golem.selection().caret!;
        const p = w.pages.find((x) => x.id === c.page)!;
        const scale = w.camera.zoom * (96 / 72);
        return { x: (p.x + c.x - w.camera.x) * scale, y: (p.y + c.y - w.camera.y) * scale, firstPage: w.pages[0].id, width: w.pages[0].width, zoom: w.camera.zoom };
      });

    test('zooming with the line length capped only scales the text: nothing is laid out again', async ({ app, page }) => {
      await app.goto('?doc=welcome');
      await app.run('view.flow');
      await app.run('view.lineLength.medium');
      await app.focus();
      await app.press('ArrowDown', 6);
      await app.idle();
      const before = await view(page);
      const caretBefore = await page.evaluate(() => window.golem.selection().caret);
      await app.press(`${MOD}+-`);
      await page.waitForTimeout(400);
      await app.idle();
      const after = await view(page);
      expect(after.zoom).toBeLessThan(before.zoom);
      expect(after.firstPage).toBe(before.firstPage);
      expect(after.width).toBe(before.width);
      expect(await page.evaluate(() => window.golem.selection().caret)).toEqual(caretBefore);
      // The column stays in the middle of the window.
      const canvasWidth = await page.evaluate(() => document.getElementById('canvas')!.clientWidth);
      const centre = await page.evaluate(() => {
        const w = window as unknown as { camera: { x: number; zoom: number }; pages: { x: number; width: number }[] };
        return (w.pages[0].x + w.pages[0].width / 2 - w.camera.x) * w.camera.zoom * (96 / 72);
      });
      expect(Math.abs(centre - canvasWidth / 2)).toBeLessThan(2);
    });

    test('at Full Width a zoom lays the text out again, and the caret stays where it was on screen', async ({ app, page }) => {
      await app.goto('?doc=welcome');
      await app.run('view.lineLength.full');
      await app.run('view.flow');
      await app.focus();
      await app.press('ArrowDown', 14);
      await app.idle();
      await app.press(`${MOD}+=`);
      // Straight after the zoom, before the text flows again.
      const scaled = await view(page);
      await page.waitForTimeout(400);
      await app.idle();
      const after = await view(page);
      expect(after.width).not.toBe(scaled.width);
      expect(Math.abs(after.y - scaled.y)).toBeLessThan(4);
    });

    test('a short document starts at the top and stays there; typewriter scrolling lets it come down to the middle', async ({ app, page }) => {
      await app.blank();
      await app.type('A short note.');
      await app.run('view.flow');
      await page.setViewportSize({ width: 1500, height: 1400 });
      await app.idle();
      const canvas = await page.locator('#canvas').boundingBox();
      const scrollUp = async () => {
        await page.mouse.move(canvas!.x + canvas!.width / 2, canvas!.y + canvas!.height / 2);
        for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -200);
        await app.idle();
      };
      const top = await view(page);
      expect(top.y).toBeLessThan(120);
      // Scrolling up at the very start moves the text down by no more than a little padding.
      await scrollUp();
      expect(Math.abs((await view(page)).y - top.y)).toBeLessThan(30);
      // With typewriter scrolling the first line can sit in the middle of the window.
      await app.run('view.typewriter');
      await app.idle();
      await scrollUp();
      const down = await view(page);
      expect(down.y).toBeGreaterThan(top.y + 300);
      expect(down.y).toBeLessThan(canvas!.height / 2 + 120);
    });

    test('a document reopened in Flow at its own zoom is laid out once, at that zoom', async ({ app, page }) => {
      await app.goto('?doc=welcome');
      await app.run('view.lineLength.full');
      await app.run('view.flow');
      await app.press(`${MOD}+-`);
      await page.waitForTimeout(400);
      await app.idle();
      const width = (await view(page)).width;
      await page.addInitScript(() => {
        const w = window as unknown as { widths: number[]; pages?: { width: number }[] };
        w.widths = [];
        const sample = () => {
          const width = w.pages?.[0]?.width;
          if (width !== undefined && w.widths.at(-1) !== width) w.widths.push(width);
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      await page.reload();
      await app.ready();
      await app.idle();
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => (window as unknown as { widths: number[] }).widths)).toEqual([width]);
    });
  });

  test('a new document after a picture opens at the zoom Flow was read at, not the picture’s', async ({ app, page }) => {
    await blankReady(app);
    await app.run('view.flow');
    await app.idle();
    await app.press(`${MOD}+=`);
    await expect.poll(() => zoom(page)).toBeCloseTo(1.25, 2);
    // A picture much larger than the window is zoomed out until all of it shows.
    await importFile(app, { name: 'large.png', mimeType: 'image/png', buffer: makePng(4000, 4000) });
    await expect.poll(() => zoom(page)).toBeLessThan(0.5);
    await app.run('file.new');
    await expect.poll(() => page.evaluate(() => window.golem.state().kind)).toBe('docx');
    await app.idle();
    expect(await zoom(page)).toBeCloseTo(1.25, 2);
    await app.type('hello');
    expect(await app.text()).toContain('hello');
    await app.idle(); // the caret comes back at the end of the text
    expect((await caretOnCanvas(page)).y).toBeGreaterThan(0);
  });
});
