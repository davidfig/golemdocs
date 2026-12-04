// Entering and editing cells (docs/spreadsheets.md, "The editor"), and the sheet commands found wanting in the QA pass of
// December 2026. The cells are drawn on the canvas, so the specs read the editor through `window.sheetEditor` (see main.ts).

import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MOD, expect, test } from '../files/fixtures';
import { dropFile, waitForOpen } from '../files/helpers';

interface SheetState {
  loaded: boolean;
  active: { row: number; col: number };
  editing: unknown;
  content: { input: string };
  copied: { r0: number; c0: number; r1: number; c1: number } | null;
  info: { name: string } | null;
  sheets: string[];
}

interface SheetHooks {
  state(): SheetState;
  pointOf(r: number, c: number): { x: number; y: number } | null;
  cell(r: number, c: number): Promise<{ input: string; display: string } | null>;
}

const state = (page: Page): Promise<SheetState> => page.evaluate(() => (window as unknown as { sheetEditor: SheetHooks }).sheetEditor.state());
const cell = (page: Page, row: number, col: number) => page.evaluate(([r, c]) => (window as unknown as { sheetEditor: SheetHooks }).sheetEditor.cell(r, c), [row, col] as const);

const workbook = () => ({ name: 'lookup.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/oracle/lookup.xlsx')), mimeType: 'application/octet-stream' });

async function open(app: Parameters<typeof waitForOpen>[0], page: Page): Promise<void> {
  await app.goto('?doc=welcome');
  await dropFile(page, workbook());
  await waitForOpen(app, 'lookup.xlsx');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
}

/** Where a cell's middle is on the page. */
async function cellPoint(page: Page, row: number, col: number): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(([r, c]) => (window as unknown as { sheetEditor: SheetHooks }).sheetEditor.pointOf(r, c), [row, col] as const);
  if (!at) throw new Error('no such cell on screen');
  const box = (await page.locator('#canvas').boundingBox())!;
  return { x: box.x + at.x, y: box.y + at.y };
}

async function clickCell(page: Page, row: number, col: number): Promise<void> {
  const at = await cellPoint(page, row, col);
  await page.mouse.click(at.x, at.y);
}

/**
 * Holds back the page's requests for a cell's contents (`{ t: 'cell' }` to the sheet worker) by `ms`, as a busy worker would:
 * the race of a double-click that comes before the clicked cell's contents.
 */
async function slowCellContents(page: Page, ms: number): Promise<void> {
  await page.evaluate((delay) => {
    const w = window as unknown as { __cellDelay?: number; __postMessage?: Worker['postMessage'] };
    w.__cellDelay = delay;
    if (w.__postMessage) return;
    const post = Worker.prototype.postMessage;
    w.__postMessage = post;
    Worker.prototype.postMessage = function (this: Worker, message: unknown, ...rest: unknown[]) {
      const m = message as { t?: string; row?: unknown } | null;
      const delay = w.__cellDelay ?? 0;
      if (delay && m && m.t === 'cell' && typeof m.row === 'number') setTimeout(() => (post as (...a: unknown[]) => void).call(this, message, ...rest), delay);
      else (post as (...a: unknown[]) => void).call(this, message, ...rest);
    } as Worker['postMessage'];
  }, ms);
}

test('a double-click before the cell’s contents have come edits that cell’s contents, never the last cell’s (QA 4.12)', async ({ app, page }) => {
  await open(app, page);
  // A sentence in one cell, and something in the cell that will be double-clicked.
  await clickCell(page, 10, 6);
  await page.keyboard.type('again and again');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cell(page, 10, 6))?.input).toBe('again and again');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('abc');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cell(page, 12, 6))?.input).toBe('abc');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content.input).toBe('again and again');

  await slowCellContents(page, 600);
  // An empty cell: what is typed is all it holds.
  const empty = await cellPoint(page, 14, 7);
  await page.mouse.dblclick(empty.x, empty.y);
  await page.keyboard.type('twice');
  await page.keyboard.press('Enter');
  // A cell with something in it, ended before its contents came: what was typed goes after them.
  const filled = await cellPoint(page, 12, 6);
  await page.mouse.dblclick(filled.x, filled.y);
  await page.keyboard.type('X');
  await page.keyboard.press('Enter');
  await slowCellContents(page, 0);
  await expect.poll(async () => (await cell(page, 14, 7))?.input, { timeout: 10_000 }).toBe('twice');
  await expect.poll(async () => (await cell(page, 12, 6))?.input, { timeout: 10_000 }).toBe('abcX');
});

test('the same text typed into the next cell before its contents have come is still entered (QA 4.12)', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 10, 6);
  await page.keyboard.type('same again');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cell(page, 10, 6))?.input).toBe('same again');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content.input).toBe('same again');
  await slowCellContents(page, 600);
  await page.keyboard.press('ArrowDown');
  // The editor's last contents are G11's; G12's have not come.
  await page.keyboard.type('same again');
  await page.keyboard.press('Enter');
  await slowCellContents(page, 0);
  await expect.poll(async () => (await cell(page, 11, 6))?.input, { timeout: 10_000 }).toBe('same again');
});

test('Sheet › Rename Sheet turns the tab into a name field, and the name typed renames the sheet, without a page error (QA 4.01, 4.02)', async ({ app, page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await open(app, page);
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Data');
  await app.menu('Sheet', 'Rename Sheet');
  const field = page.getByRole('textbox', { name: 'Rename Sheet' });
  await expect(field).toBeFocused();
  await page.keyboard.type('Figures');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).sheets).toEqual(['Cases', 'Figures']);
  await expect(field).toHaveCount(0);
  // Nothing went into a cell.
  expect((await cell(page, 0, 0))?.input).not.toContain('Figures');
  // And from the tab: a double-click, then Enter.
  await page.getByRole('tab', { name: 'Figures' }).dblclick();
  await expect(field).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Numbers');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).sheets).toEqual(['Cases', 'Numbers']);
  expect(errors).toEqual([]);
});

test('Enter after typing across a row with Tab goes to the next row of the column the row began in (QA 4.06)', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 10, 6);
  for (const text of ['a', 'b']) {
    await page.keyboard.type(text);
    await page.keyboard.press('Tab');
  }
  await page.keyboard.type('c');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).active).toEqual({ row: 11, col: 6 });
  await expect.poll(async () => (await cell(page, 10, 8))?.input).toBe('c');
  // Tab without typing, then Enter, does the same; an arrow in between forgets where the run began.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).active).toEqual({ row: 12, col: 6 });
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).active).toEqual({ row: 13, col: 8 });
});

test('the copied range’s dashed edge goes with the next edit, and is not drawn on another sheet (QA 4.08)', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 1);
  await page.keyboard.press(`${MOD}+c`);
  await expect.poll(async () => (await state(page)).copied).toEqual({ r0: 1, c0: 1, r1: 1, c1: 1 });
  // Another sheet does not show it, and coming back does; the copy can still be pasted there.
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Data');
  expect((await state(page)).copied).toBeNull();
  await page.getByRole('tab', { name: 'Cases' }).click();
  await expect.poll(async () => (await state(page)).copied).toEqual({ r0: 1, c0: 1, r1: 1, c1: 1 });
  // Typing into a cell ends it.
  await clickCell(page, 10, 6);
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).copied).toBeNull();
});

const columnWidth = (page: Page, col: number) =>
  page.evaluate((c) => (window as unknown as { sheetEditor: { columnEdge(c: number): { width: number } | null } }).sheetEditor.columnEdge(c)?.width ?? 0, col);

test('a date typed into a column of the default width widens it to fit, a wider value later widens it again, each undone with its typing; TODAY() shows a date (QA 4.07)', async ({ app, page }) => {
  await open(app, page);
  const before = await columnWidth(page, 8);
  await clickCell(page, 12, 8);
  // (This workbook's default width is wide enough for a date alone; a date and time is not.)
  await page.keyboard.type('2026-12-03 18:30');
  await page.keyboard.press('Enter');
  await expect.poll(() => columnWidth(page, 8)).toBeGreaterThan(before);
  // A wider value typed later widens the column the app widened again, as in Excel.
  const fitted = await columnWidth(page, 8);
  await page.keyboard.type('$1,234,567,890.00');
  await page.keyboard.press('Enter');
  await expect.poll(() => columnWidth(page, 8)).toBeGreaterThan(fitted);
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => columnWidth(page, 8)).toBe(fitted);
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(async () => (await cell(page, 12, 8))?.input).toBe('');
  expect(await columnWidth(page, 8)).toBe(before);
  // TODAY() takes a date format: what is shown has slashes, not a serial number.
  await clickCell(page, 14, 9);
  await page.keyboard.type('=TODAY()');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cell(page, 14, 9))?.display).toMatch(/^\d{1,2}\/\d{1,2}\/\d{4}$/);
});

test('a CSV’s date column is wide enough for its dates when it opens (QA 4.11)', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const text = 'id,name,date\r\n1,ann,2026-01-02\r\n2,bob,2026-11-30\r\n';
  await dropFile(page, { name: 'dated.csv', buffer: Buffer.from(text), mimeType: 'text/csv' });
  await waitForOpen(app, 'dated.csv');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
  const id = await columnWidth(page, 0);
  await expect.poll(() => columnWidth(page, 2)).toBeGreaterThan(id);
  // Fitting it is not a change to the file: there is nothing to undo.
  expect((await page.evaluate(() => (window as unknown as { sheetEditor: { state(): { canUndo: boolean } } }).sheetEditor.state().canUndo))).toBe(false);
});

test('a pivot table’s columns fit its labels once it is refreshed (QA 4.09)', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'pivots.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/pivots.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'pivots.xlsx');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
  await page.getByRole('tab', { name: 'Pivot' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Pivot');
  const before = await Promise.all([0, 1, 2].map((c) => columnWidth(page, c)));
  await app.menu('Sheet', 'PivotTable', 'Refresh');
  // "Row Labels", "Sum of Amount" and "Grand Total" are wider than a column of the default width.
  await expect.poll(async () => (await Promise.all([0, 1, 2].map((c) => columnWidth(page, c)))).some((w, i) => w > before[i])).toBe(true);
  const widths = await Promise.all([0, 1, 2].map((c) => columnWidth(page, c)));
  widths.forEach((w, i) => expect(w).toBeGreaterThanOrEqual(before[i]));
});

test('a circular reference shows 0, stays 0 as the sheet recalculates, and is warned of (QA 4.04)', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 8, 6);
  await page.keyboard.type('=G9+1');
  await page.keyboard.press('Enter');
  await expect(page.getByText('The formula in G9 refers to its own cell').first()).toBeVisible();
  await expect.poll(async () => (await cell(page, 8, 6))?.display).toBe('0');
  // Other edits recalculate the sheet: it does not count up.
  for (const text of ['1', '2']) {
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  }
  await app.menu('Sheet', 'Sort A to Z');
  await expect.poll(async () => (await cell(page, 8, 6))?.display).toBe('0');
});

test('a formula that does not read is refused and stays in the cell to be put right (QA 4.05)', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 10, 6);
  await page.keyboard.type('=SUM(');
  await page.keyboard.press('Enter');
  await expect(page.getByText('There’s a problem with this formula').first()).toBeVisible();
  expect((await state(page)).editing).not.toBeNull();
  expect((await cell(page, 10, 6))?.input).toBe('');
  // Put right, it goes in.
  await page.keyboard.type('1,2)');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cell(page, 10, 6))?.display).toBe('3');
  // Text that starts with = after an apostrophe is text.
  await page.keyboard.type("'=1+");
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cell(page, 11, 6))?.display).toBe('=1+');
});

test('a workbook offers none of a document’s views, ruler or formatting marks, which do nothing to its cells (QA 4.14)', async ({ app, page }) => {
  await open(app, page);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'View', exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Status Bar/ }).or(menu.getByRole('menuitem', { name: /^Zoom/ })).first()).toBeVisible();
  for (const name of [/^Ruler/, /^Formatting Marks/, /^Flow/, /^Page Grid/, /^Print Layout/]) await expect(menu.getByRole('menuitemradio', { name }).or(menu.getByRole('menuitemcheckbox', { name }))).toHaveCount(0);
  await page.keyboard.press('Escape');
  await app.menu('View', 'Status Bar');
  const footer = page.locator('#footer');
  await expect(footer.getByRole('button', { name: 'Flow', exact: true })).toHaveCount(0);
  await expect(footer.getByRole('button', { name: 'Page Grid', exact: true })).toHaveCount(0);
});

test('the Sheet menu fits a laptop’s window, its long runs in submenus (QA 4.15)', async ({ app, page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(app, page);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  const menu = page.getByRole('menu').first();
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(900);
  // Nothing in it scrolls out of sight.
  expect(await menu.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await page.keyboard.press('Escape');
  // A command in a submenu runs as before.
  await clickCell(page, 2, 0);
  await app.menu('Sheet', 'Freeze', 'Freeze Top Row');
  await app.menu('Sheet', 'Hide and Unhide', 'Hide Columns');
  await expect.poll(() => columnWidth(page, 0)).toBe(0);
});
