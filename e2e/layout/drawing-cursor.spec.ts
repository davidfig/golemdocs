// The mouse cursor over a drawing being edited: the tool's own, the same in a drawing of its own and in one inside a document, however
// the tool is picked and whatever is pressed after. Read as the person sees it: the computed cursor of the element under the pointer.

import type { Page } from '@playwright/test';
import { badgedCursor, PENCIL_CURSOR } from '../../client/src/ui/cursors';
import { cloudDocs, encryptOpenDocument, expectText, newPerson, roomPair } from '../collab/helpers';
import { importFile } from '../files/helpers';
import { expect, MOD, test, type App } from '../fixtures';
import { caretOf, screenPoint } from './helpers';

const TOOLS = [
  { name: 'Rectangle', key: 'm', cursor: badgedCursor('rectangle') },
  { name: 'Ellipse', key: 'l', cursor: badgedCursor('ellipse') },
  { name: 'Shapes', key: 's', cursor: badgedCursor('shape') },
  { name: 'Line', key: '\\', cursor: badgedCursor('line') },
  { name: 'Pen', key: 'p', cursor: badgedCursor('pen') },
  { name: 'Pencil', key: 'n', cursor: PENCIL_CURSOR },
  { name: 'Nudge', key: 'b', cursor: badgedCursor('nudge') },
  { name: 'Text', key: 't', cursor: 'text' },
  { name: 'Canvas', key: 'c', cursor: badgedCursor('canvas') },
  { name: 'Select', key: 'v', cursor: 'default' },
] as const;

type Point = { x: number; y: number };

/** The cursor the person sees at a point. */
const cursorAt = (page: Page, at: Point): Promise<string> => page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, at);

/** A cursor as the browser writes it once computed. */
const computed = (page: Page, cursor: string): Promise<string> =>
  page.evaluate((value) => {
    const probe = document.createElement('i');
    probe.style.cursor = value;
    document.body.append(probe);
    const out = getComputedStyle(probe).cursor;
    probe.remove();
    return out;
  }, cursor);

/** The middle of the lit drawing (the rest of the page is dimmed, so not opaque), clear of its edges. */
async function drawingMiddle(page: Page): Promise<Point> {
  await expect(page.getByRole('tree', { name: 'Layers' })).toBeVisible({ timeout: 30_000 });
  const middle = (): Promise<Point | null> =>
    page.evaluate(() => {
      const canvas = document.querySelector('.wm-vector-canvas') as HTMLCanvasElement | null;
      if (!canvas?.width) return null;
      const { width, height } = canvas;
      const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
      let [x0, y0, x1, y1] = [width, height, 0, 0];
      for (let y = 0; y < height; y += 4)
        for (let x = 0; x < width; x += 4)
          if (data[(y * width + x) * 4 + 3]! > 200) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      if (x1 <= x0) return null;
      const box = canvas.getBoundingClientRect();
      const ratio = width / box.width;
      return { x: box.x + (x0 + x1) / 2 / ratio, y: box.y + (y0 + y1) / 2 / ratio };
    });
  // The side panes come and go as the drawing opens, which moves it: once it stays where it is.
  let last = '';
  let still = 0;
  await expect
    .poll(async () => {
      const now = JSON.stringify(await middle());
      still = now !== 'null' && now === last ? still + 1 : 0;
      last = now;
      return still;
    }, { intervals: [100] })
    .toBeGreaterThanOrEqual(4);
  return JSON.parse(last) as Point;
}

/** Long enough for what the page asks the layout worker about the point under the pointer to come back, and set the cursor. */
const answered = (page: Page): Promise<void> => page.waitForTimeout(120);

/** Every tool, picked on the toolbar and by its key, shows its own cursor: at once, when the pointer moves, and when a key is pressed. */
async function expectToolCursors(app: App): Promise<void> {
  const { page } = app;
  const at = await drawingMiddle(page);
  const wrong: string[] = [];
  const check = async (when: string, cursor: string): Promise<void> => {
    await answered(page);
    const seen = await cursorAt(page, at);
    if (seen !== (await computed(page, cursor))) wrong.push(`${when}: ${seen.slice(0, 12)}`);
  };
  // Just opened, with nothing picked yet: the Select tool's arrow.
  await page.mouse.move(at.x, at.y);
  await check('just opened', 'default');
  for (const { name, cursor } of TOOLS) {
    await app.toolbarButton(new RegExp(`^${name}$`)).first().click();
    await check(`${name} by toolbar, before moving`, cursor);
    await page.mouse.move(at.x - 6, at.y - 6);
    await page.mouse.move(at.x, at.y);
    await check(`${name} by toolbar, moved`, cursor);
    await page.keyboard.press('Shift');
    await check(`${name} by toolbar, a key pressed`, cursor);
  }
  for (const { name, key, cursor } of TOOLS) {
    await page.keyboard.press(key);
    await check(`${name} by key, before moving`, cursor);
    await page.mouse.move(at.x + 6, at.y + 6);
    await page.mouse.move(at.x, at.y);
    await check(`${name} by key, moved`, cursor);
  }
  expect(wrong).toEqual([]);
}

/** A place in the laid-out document, in points of its page. */
type Place = { page: number; x: number; y: number };

/** Writes a first line and an empty one under it (where a drawing goes in). Where the first line's last letters are. */
async function introLine(app: App): Promise<Place> {
  await app.type('Intro line.');
  await expect.poll(() => app.text()).toContain('Intro line.');
  await app.idle();
  const caret = (await caretOf(app.page))!;
  const index = await app.page.evaluate((id) => (window as unknown as { pages: { id: number }[] }).pages.findIndex((p) => p.id === id), caret.page);
  await app.press('Enter');
  await app.idle();
  return { page: index, x: caret.x - 8, y: caret.y + caret.height / 2 };
}

const inDrawing = (page: Page) => expect(page.getByRole('tree', { name: 'Layers' })).toBeVisible({ timeout: 30_000 });

/** Moves the pointer to a point, and says what cursor the person then sees. */
async function cursorOver(page: Page, at: Point): Promise<string> {
  await page.mouse.move(at.x - 3, at.y);
  await page.mouse.move(at.x, at.y);
  await answered(page);
  return cursorAt(page, at);
}

/** Just below the lit drawing's bottom edge. */
async function belowDrawing(page: Page, middle: Point): Promise<Point> {
  const bottom = await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.wm-vector-canvas') as HTMLCanvasElement;
    const box = canvas.getBoundingClientRect();
    const ratio = canvas.width / box.width;
    const column = canvas.getContext('2d')!.getImageData(Math.round((x - box.x) * ratio), 0, 1, canvas.height).data;
    let row = Math.round((y - box.y) * ratio);
    while (row < canvas.height && column[row * 4 + 3]! > 200) row++;
    return box.y + row / ratio;
  }, middle);
  return { x: middle.x, y: bottom + 8 };
}

/** Outside the drawing, where a press leaves it, the arrow shows; back inside, the tool's cursor again. */
async function expectArrowOutside(app: App, intro: Place): Promise<void> {
  const { page } = app;
  const middle = await drawingMiddle(page);
  const pen = await computed(page, badgedCursor('pen'));
  await page.keyboard.press('p');
  const text = await screenPoint(page, intro.page, intro.x, intro.y);
  const below = await belowDrawing(page, middle);
  const seen = {
    inside: await cursorOver(page, middle),
    overText: await cursorOver(page, text),
    back: await cursorOver(page, middle),
    below: await cursorOver(page, below),
    keyOutside: await page.keyboard.press('p').then(() => answered(page)).then(() => cursorAt(page, below)),
    backAgain: await cursorOver(page, middle),
  };
  expect(seen).toEqual({ inside: pen, overText: 'default', back: pen, below: 'default', keyOutside: 'default', backAgain: pen });
  // A line begun inside keeps the tool's cursor while it is drawn, wherever the pointer goes.
  await page.keyboard.press('n');
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 10, middle.y + 10);
  await page.mouse.move(below.x, below.y);
  await answered(page);
  const drawing = await cursorAt(page, below);
  await page.mouse.up();
  expect(drawing).toBe(await computed(page, PENCIL_CURSOR));
  await page.keyboard.press('ControlOrMeta+z');
}

/** Leaves the drawing with the pen in hand; over the text the cursor is the text one again. */
async function expectTextCursorAfterLeaving(app: App, intro: Place, by: 'Done' | 'Escape' | 'a press outside'): Promise<void> {
  const { page } = app;
  const middle = await drawingMiddle(page);
  await page.keyboard.press('p');
  expect(await cursorOver(page, middle)).toBe(await computed(page, badgedCursor('pen')));
  if (by === 'Done') await page.getByRole('status').filter({ hasText: /Editing a drawing in/ }).getByRole('button', { name: 'Done' }).click();
  else if (by === 'Escape') await app.press('Escape', 2); // the tool, then the drawing
  else {
    const at = await belowDrawing(page, middle);
    await page.mouse.click(at.x, at.y);
  }
  await expect(page.getByRole('tree', { name: 'Layers' })).toBeHidden();
  await app.idle();
  expect(await cursorOver(page, await screenPoint(page, intro.page, intro.x, intro.y))).toBe('text');
}

async function openNote(app: App): Promise<void> {
  await app.goto('?doc=welcome');
  await importFile(app, { name: 'Note.md', mimeType: 'text/markdown', buffer: Buffer.from('\n') });
  await app.ready();
  await app.focus();
}

test.describe('the cursor over a drawing is its tool’s', () => {
  test('in a drawing of its own', async ({ app }) => {
    await app.goto('?doc=welcome');
    await importFile(app, { name: 'own.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"/>') });
    await expectToolCursors(app);
  });

  for (const kind of ['a Markdown note', 'a Word document'] as const) {
    const insertDrawing = async (app: App): Promise<Place> => {
      // Tall enough that the page below the drawing is in the window.
      await app.page.setViewportSize({ width: 1280, height: 1300 });
      if (kind === 'a Word document') await app.blank();
      else await openNote(app);
      const intro = await introLine(app);
      await app.menu('Insert', 'Drawing');
      await inDrawing(app.page);
      return intro;
    };

    test(`in a drawing in ${kind}`, async ({ app }) => {
      await insertDrawing(app);
      await expectToolCursors(app);
    });

    test(`outside a drawing in ${kind}, where a press leaves it, the arrow`, async ({ app }) => {
      await expectArrowOutside(app, await insertDrawing(app));
    });

    for (const by of ['Done', 'Escape', 'a press outside'] as const)
      test(`after leaving a drawing in ${kind} by ${by}, the text’s`, async ({ app }) => {
        await expectTextCursorAfterLeaving(app, await insertDrawing(app), by);
      });
  }

  test('in a drawing in an encrypted note', async ({ browser }) => {
    const { page, app, context } = await newPerson(browser, 'drawing-cursor');
    await openNote(app);
    await app.type('kept private');
    await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBeGreaterThan(0);
    await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
    await encryptOpenDocument(page, app);
    await expect.poll(async () => (await cloudDocs(page)).some((d) => d.name.startsWith('gde1.')), { timeout: 30_000 }).toBe(true);
    await app.ready();
    await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
    await app.idle(); // it opens again as an encrypted one, and a menu opened meanwhile is grey
    await app.menu('Insert', 'Drawing');
    await expectToolCursors(app);
    await context.close();
  });

  test('the page’s own, once another device has deleted the drawing being edited, and the tool’s again if it comes back', async ({ browser }) => {
    const { a, b, context } = await roomPair(browser, 'Hello');
    await expectText(b, 'Hello');
    const drawings = (app: App) => app.page.evaluate(() => (window as unknown as { pages: { images: { svg?: string }[] }[] }).pages.flatMap((p) => p.images).filter((i) => i.svg).length);
    await a.menu('Insert', 'Drawing');
    await inDrawing(a.page);
    await expect.poll(() => drawings(b), { timeout: 30_000 }).toBe(1);
    const middle = await drawingMiddle(a.page);
    const pen = await computed(a.page, badgedCursor('pen'));
    await a.page.keyboard.press('p');
    expect(await cursorOver(a.page, middle)).toBe(pen);
    await b.focus();
    await b.press(`${MOD}+a`);
    await b.press('Delete');
    await expect.poll(() => drawings(a), { timeout: 30_000 }).toBe(0);
    await a.idle();
    expect(await cursorOver(a.page, middle)).toBe('text');
    await b.press(`${MOD}+z`);
    await expect.poll(() => drawings(a), { timeout: 30_000 }).toBe(1);
    await a.idle();
    expect(await cursorOver(a.page, await drawingMiddle(a.page))).toBe(pen);
    await context.close();
  });
});
