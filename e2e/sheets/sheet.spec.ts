// The spreadsheet editor (docs/spreadsheets.md): a workbook opens in it, cells are typed into, rows are inserted, sheets are added,
// and the workbook downloads as .xlsx with the changes; opening it again from this browser maps its memory image. The cells are
// drawn on the canvas, so the specs read the editor through `window.sheetEditor` (see main.ts) and click where it says cells are.

import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MOD, expect, test } from '../files/fixtures';
import { dropFile, readZip, waitForOpen } from '../files/helpers';
import { PdfDocument, extractText } from '../../pdf/src/index.ts';
import { pngPixels } from '../layout/helpers';
import { choose } from '../shell/helpers';

interface SheetState {
  fromImage: boolean;
  loaded: boolean;
  sheet: number;
  active: { row: number; col: number };
  editing: unknown;
  content: { input: string; display: string; isFormula: boolean; look?: { bold: boolean } };
  info: { name: string; rows: number; cols: number } | null;
  sheets: string[];
  canUndo: boolean;
  canRedo: boolean;
  emoji: { glyphs: number; ready: boolean };
}

const state = (page: Page): Promise<SheetState> => page.evaluate(() => (window as unknown as { sheetEditor: { state(): SheetState } }).sheetEditor.state());

const workbook = () => ({ name: 'lookup.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/oracle/lookup.xlsx')), mimeType: 'application/octet-stream' });

async function open(app: Parameters<typeof waitForOpen>[0], page: Page): Promise<void> {
  await app.goto('?doc=welcome');
  await dropFile(page, workbook());
  await waitForOpen(app, 'lookup.xlsx');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
}

/** Clicks the middle of a cell. */
async function clickCell(page: Page, row: number, col: number): Promise<void> {
  const at = await page.evaluate(([r, c]) => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } | null } }).sheetEditor.pointOf(r, c), [row, col] as const);
  if (!at) throw new Error('no such cell on screen');
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.click(box.x + at.x, box.y + at.y);
}

test('a workbook opens in the spreadsheet editor, with its sheets', async ({ app, page }) => {
  await open(app, page);
  const s = await state(page);
  expect(s.sheets).toEqual(['Cases', 'Data']);
  expect(s.info?.name).toBe('Cases');
  await expect(page.getByRole('tab', { name: 'Data' })).toBeVisible();
  await expect(page.getByRole('menubar').getByRole('menuitem', { name: 'Sheet' })).toBeVisible();
  // The formula bar shows the active cell's contents.
  await expect(page.getByRole('textbox', { name: 'Formula bar' })).toHaveValue('formula');
});

test('dragging a cell selection past the bottom of the view scrolls the sheet', async ({ app, page }) => {
  await open(app, page);
  const pointOf = (r: number, c: number) => page.evaluate(([row, col]) => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } | null } }).sheetEditor.pointOf(row, col), [r, c] as const);
  const first = (await pointOf(0, 0))!;
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.move(box.x + first.x, box.y + first.y);
  await page.mouse.down();
  await page.mouse.move(box.x + first.x, box.y + box.height + 30, { steps: 5 });
  // The pointer stays put below the view, and the rows keep coming up.
  await expect.poll(async () => (await pointOf(0, 0))?.y ?? -Infinity, { timeout: 10_000 }).toBeLessThan(first.y - 100);
  await page.mouse.up();
});

test('typing into a cell keeps the value, Enter moves down, and undo takes it back', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 4);
  await expect.poll(async () => (await state(page)).active).toEqual({ row: 1, col: 4 });
  await page.keyboard.type('12.5%');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).active).toEqual({ row: 2, col: 4 });
  // Back up with the arrow key (a second click this soon at the same spot would be a double click, which edits the cell).
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content).toMatchObject({ input: '12.5%', display: '12.50%', isFormula: false });
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(async () => (await state(page)).content.input).toBe('');
});

test('a formula cell shows its formula in the formula bar', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 1);
  await expect.poll(async () => (await state(page)).content).toMatchObject({ input: '=VLOOKUP("apple",Data!C1:D5,2,FALSE)', display: '10', isFormula: true });
});

test('a formula typed calculates, spills, and recalculates when what it reads changes', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 5);
  await page.keyboard.type('4');
  await page.keyboard.press('Enter');
  await page.keyboard.type('=F2*10');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content).toMatchObject({ input: '=F2*10', display: '40', isFormula: true });
  // A dynamic array fills the cells below it.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('=SEQUENCE(3)');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).content.display).toBe('2');
  // Changing F2 changes F3.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).content).toMatchObject({ input: '=F2*10', display: '70', isFormula: true });
});

test('cells are formatted with the app’s formatting commands and Format › Number Format', { tag: '@heavy' }, async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 5);
  await page.keyboard.type('0.25');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press(`${MOD}+b`);
  await expect.poll(async () => (await state(page)).content.look?.bold).toBe(true);
  await app.menu('Format', 'Number Format', 'Percentage');
  await expect.poll(async () => (await state(page)).content.display).toBe('25.00%');
  await app.menu('Format', 'Number Format', 'Decrease Decimal');
  await expect.poll(async () => (await state(page)).content.display).toBe('25.0%');
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(async () => (await state(page)).content.display).toBe('25.00%');
  // The Sheet toolbar does the same: more decimals, then currency.
  await page.getByRole('button', { name: 'Increase Decimal' }).click();
  await expect.poll(async () => (await state(page)).content.display).toBe('25.000%');
  await page.getByRole('button', { name: 'Currency' }).click();
  await expect.poll(async () => (await state(page)).content.display).toBe('$0.25');
});

test('a format on a whole column or row is kept for cells filled later, the later one wins where they cross, and it is saved', async ({ app, page }) => {
  await open(app, page);
  const go = async (row: number, col: number) => {
    await clickCell(page, row, col);
    await expect.poll(async () => (await state(page)).active).toEqual({ row, col });
  };
  // The column, by its header, then currency; an empty column, so nothing in it holds the format.
  const header = await page.evaluate(() => {
    const e = (window as unknown as { sheetEditor: { columnEdge(c: number): { y: number }; pointOf(r: number, c: number): { x: number } } }).sheetEditor;
    return { x: e.pointOf(0, 6).x, y: e.columnEdge(6).y };
  });
  const canvas = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.click(canvas.x + header.x, canvas.y + header.y);
  await expect.poll(async () => (await state(page)).active).toEqual({ row: 0, col: 6 });
  await app.menu('Format', 'Number Format', 'Currency');
  await go(8, 6);
  await page.keyboard.type('1234.5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content.display).toBe('$1,234.50');
  // Bold on a whole row (Shift+Space): the toolbar shows it on an empty cell of the row, and the crossing cell has both.
  await clickCell(page, 12, 5);
  await page.keyboard.press('Shift+Space');
  await page.keyboard.press(`${MOD}+b`);
  await go(12, 7);
  await expect(page.getByRole('button', { name: 'Bold' }).first()).toHaveAttribute('aria-pressed', 'true');
  await go(12, 6);
  await page.keyboard.type('5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content).toMatchObject({ display: '$5.00', look: { bold: true } });
  // The value undone and done again keeps the format.
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(async () => (await state(page)).content.input).toBe('');
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect.poll(async () => (await state(page)).content.display).toBe('$5.00');

  const file = await app.download(() => app.menu('File', 'Download'));
  const xml = readZip(file.bytes).find((p) => p.name === 'xl/worksheets/sheet1.xml')!.bytes.toString('utf8');
  expect(xml).toMatch(/<col min="7" max="7" [^>]*style="\d+"/);
  expect(xml).toMatch(/<row r="13" s="\d+" customFormat="1"/);
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'again.xlsx', buffer: Buffer.from(file.bytes), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'again.xlsx');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
  await go(16, 6);
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content.display).toBe('$7.00');
});

test('Format › Format Cells sets a number format from its categories, and right-clicking a column header offers the number formats', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 5);
  await page.keyboard.type('1234.5');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content.display).toBe('1234.5');
  await app.menu('Format', 'Format Cells…');
  const dialog = page.getByRole('dialog', { name: 'Format Cells' });
  await expect(dialog).toBeVisible();
  // The categories are a list box: Currency, picked with the keyboard, shows its choices and a sample of the cell.
  const categories = dialog.getByRole('listbox', { name: 'Category' });
  await expect(categories).toBeFocused();
  await categories.press('ArrowDown');
  await categories.press('ArrowDown');
  await expect(dialog.getByRole('option', { name: 'Currency', selected: true })).toBeVisible();
  await expect(dialog.getByLabel('Sample')).toHaveText('$1,234.50');
  const decimals = dialog.getByRole('spinbutton', { name: 'Decimal places' });
  await decimals.fill('0');
  await expect(dialog.getByLabel('Sample')).toHaveText('$1,235');
  await expect(dialog.getByRole('listbox', { name: 'Negative numbers' }).getByRole('option')).toHaveText(['-$1,234', '$1,234 in red', '($1,234)', '($1,234) in red']);
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await state(page)).content.display).toBe('$1,235');
  // Opened again, it shows the cell's format; Escape leaves it as it was.
  await app.menu('Format', 'Format Cells…');
  await expect(dialog.getByRole('option', { name: 'Currency', selected: true })).toBeVisible();
  await expect(dialog.getByRole('spinbutton', { name: 'Decimal places' })).toHaveValue('0');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  // The column header's menu: Number Format › Number with Commas, for the whole column.
  const header = await page.evaluate(() => {
    const s = (window as unknown as { sheetEditor: { columnEdge(c: number): { y: number }; pointOf(r: number, c: number): { x: number } } }).sheetEditor;
    return { x: s.pointOf(0, 5).x, y: s.columnEdge(5).y };
  });
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.click(box.x + header.x, box.y + header.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Number Format' }).click();
  await page.getByRole('menuitem', { name: 'Number with Commas' }).click();
  await expect.poll(async () => (await state(page)).active).toEqual({ row: 0, col: 5 });
  await clickCell(page, 1, 5);
  await expect.poll(async () => (await state(page)).content.display).toBe('1,234.50');
});

test('double-clicking a column header’s edge fits the column to its text', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 5);
  await page.keyboard.type('a much longer piece of text than fits');
  await page.keyboard.press('Enter');
  const edge = () => page.evaluate(() => (window as unknown as { sheetEditor: { columnEdge(c: number): { x: number; y: number; width: number } } }).sheetEditor.columnEdge(5));
  const before = await edge();
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.dblclick(box.x + before.x, box.y + before.y);
  await expect.poll(async () => (await edge()).width).toBeGreaterThan(before.width * 2);
});

test('with Dark Pages the column letters and row numbers turn dark too', async ({ app, page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await open(app, page);
  // The share of light pixels (> 128) along the middle of the column letters, across the first few columns.
  const lightHeadings = async () => {
    const at = await page.evaluate(() => (window as unknown as { sheetEditor: { columnEdge(c: number): { x: number; y: number } } }).sheetEditor.columnEdge(3));
    const img = pngPixels(await page.locator('#canvas').screenshot());
    const scale = img.width / (await page.locator('#canvas').boundingBox())!.width;
    const y = Math.round(at.y * scale);
    let light = 0;
    let total = 0;
    for (let x = Math.round(img.width * 0.05); x < at.x * scale; x++, total++) {
      const i = (y * img.width + x) * 4;
      if ((img.data[i] + img.data[i + 1] + img.data[i + 2]) / 3 > 128) light++;
    }
    return light / total;
  };
  await expect.poll(lightHeadings).toBeGreaterThan(0.8);
  await choose(app, 'View', 'Color Scheme', 'Dark Pages');
  await expect.poll(lightHeadings).toBeLessThan(0.2);
});

test('Sort and Replace from the menus', async ({ app, page }) => {
  await open(app, page);
  // Column C of the Data sheet holds fruit names; sort them, then replace one.
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Data');
  await clickCell(page, 0, 2);
  await app.menu('Sheet', 'Sort Z to A');
  await expect.poll(async () => (await state(page)).content.input).toBe('date');
  await app.menu('Edit', 'Replace');
  await page.getByRole('textbox', { name: 'Find in workbook' }).fill('date');
  await page.getByRole('textbox', { name: 'Replace with' }).fill('fig');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await expect.poll(async () => (await state(page)).content.input).toBe('fig');
});

test('dragging the fill handle carries a series on', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 5);
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await page.keyboard.type('2');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  const point = (r: number, c: number) => page.evaluate(([row, col]) => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } } }).sheetEditor.pointOf(row, col), [r, c] as const);
  const box = (await page.locator('#canvas').boundingBox())!;
  // The handle is at the corner of F3, halfway to the middle of G4.
  const [f3, g4, f6] = [await point(2, 5), await point(3, 6), await point(5, 5)];
  await page.mouse.move(box.x + (f3.x + g4.x) / 2, box.y + (f3.y + g4.y) / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + f6.x, box.y + f6.y, { steps: 5 });
  await page.mouse.up();
  await clickCell(page, 5, 5);
  await expect.poll(async () => (await state(page)).content.input).toBe('5');
});

test('Sheet › Filter puts buttons on the header row, and its card hides the rows not ticked', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 0, 0);
  await app.menu('Sheet', 'Filter');
  await expect.poll(async () => ((await state(page)) as unknown as { filter: { range: { r0: number } } | null }).filter?.range.r0).toBe(0);
  // The button sits at the right of the header cell: click a little left of the cell's right edge.
  const at = await page.evaluate(() => {
    const s = (window as unknown as { sheetEditor: { columnEdge(c: number): { x: number }; pointOf(r: number, c: number): { y: number } } }).sheetEditor;
    return { x: s.columnEdge(0).x - 8, y: s.pointOf(0, 0).y };
  });
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.click(box.x + at.x, box.y + at.y);
  const card = page.getByRole('dialog', { name: 'Filter' });
  await expect(card).toBeVisible();
  await card.getByRole('checkbox', { name: '(Select All)' }).uncheck();
  await card.getByRole('checkbox', { name: '=VLOOKUP("apple",Data!C1:D5,2,FALSE)', exact: true }).check();
  await card.getByRole('button', { name: 'OK' }).click();
  await expect.poll(async () => ((await state(page)) as unknown as { hiddenRows: number }).hiddenRows).toBeGreaterThan(10);
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(async () => ((await state(page)) as unknown as { hiddenRows: number }).hiddenRows).toBe(0);
});

test('Sheet › Group groups rows; the outline’s box collapses them and its level buttons show them again', async ({ app, page }) => {
  await open(app, page);
  const outline = async () => (await state(page)) as unknown as { hiddenRows: number; outline: { rows: [number, number, boolean][] } | null };
  await clickCell(page, 1, 0);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await app.menu('Sheet', 'Group', 'Group Rows');
  await expect.poll(async () => (await outline()).outline?.rows.map(([row, level]) => [row, level])).toEqual([[1, 1], [2, 1], [3, 1]]);
  // The group's box is in the gutter left of the row headers, at the row after the group.
  const box = (await page.locator('#canvas').boundingBox())!;
  const rowY = (r: number) => page.evaluate((row) => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { y: number } } }).sheetEditor.pointOf(row, 0).y, r);
  const headers = (await rowY(0)) - 20;
  await page.mouse.click(box.x + 6, box.y + (await rowY(4)));
  await expect.poll(async () => (await outline()).hiddenRows).toBe(3);
  // The level buttons, beside the column headers: 2 shows every row again; 1 hides the group's.
  await page.mouse.click(box.x + 20, box.y + headers);
  await expect.poll(async () => (await outline()).hiddenRows).toBe(0);
  await page.mouse.click(box.x + 6, box.y + headers);
  await expect.poll(async () => (await outline()).hiddenRows).toBe(3);
  await app.menu('Sheet', 'Group', 'Ungroup Rows');
  await expect.poll(async () => (await outline()).outline).toBe(null);
});

test('a table made with Insert › Table has filter buttons of its own, and a formula typed in a new column fills it', async ({ app, page }) => {
  await open(app, page);
  // C1:C27 is empty beside the A:B block: a header there makes it part of the table.
  await clickCell(page, 0, 2);
  await page.keyboard.type('Twice');
  await page.keyboard.press('Enter');
  await clickCell(page, 0, 0);
  await app.menu('Insert', 'Table');
  await expect.poll(async () => ((await state(page)) as unknown as { tableFilters: { table: string }[] | null }).tableFilters?.map((f) => f.table)).toEqual(['Table1']);
  await clickCell(page, 3, 2);
  await page.keyboard.type('=LEN(A4)');
  await page.keyboard.press('Enter');
  await clickCell(page, 20, 2);
  await expect.poll(async () => (await state(page)).content.input).toBe('=LEN(A21)');
  // The button on the table's first header cell; tick one value only.
  const at = await page.evaluate(() => {
    const s = (window as unknown as { sheetEditor: { columnEdge(c: number): { x: number }; pointOf(r: number, c: number): { y: number } } }).sheetEditor;
    return { x: s.columnEdge(1).x - 8, y: s.pointOf(0, 1).y };
  });
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.click(box.x + at.x, box.y + at.y);
  const card = page.getByRole('dialog', { name: 'Filter' });
  await expect(card).toBeVisible();
  await card.getByRole('checkbox', { name: '(Select All)' }).uncheck();
  await card.getByRole('checkbox', { name: 'five', exact: true }).check();
  await card.getByRole('button', { name: 'OK' }).click();
  await expect.poll(async () => ((await state(page)) as unknown as { hiddenRows: number }).hiddenRows).toBe(24);
});

test('Insert lists what a sheet can insert, and Ctrl+T makes a table of the block around the cell', async ({ app, page }) => {
  await open(app, page);
  await app.menubar.getByRole('menuitem', { name: 'Insert', exact: true }).click();
  const menu = page.getByRole('menu').last();
  for (const name of ['Rows and Columns', 'New Sheet', 'Date and Time', 'Symbol', 'Table', 'PivotTable', 'Chart', 'Sparklines', 'Function', 'New Note', 'Insert Page Break', 'Hyperlink']) {
    await expect(menu.getByRole('menuitem', { name: new RegExp(`^${name}(…|\\s|$)`) })).toBeVisible();
  }
  // A word processor's entries are not offered.
  await expect(menu.getByRole('menuitem', { name: /^Footnote/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Insert Table moved to Insert: the Sheet menu no longer lists it.
  await app.menubar.getByRole('menuitem', { name: 'Sheet', exact: true }).click();
  await expect(page.getByRole('menu').last().getByRole('menuitem', { name: /^Insert Table/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Ctrl+T: the Control key on a Mac too (a browser elsewhere keeps Ctrl+T for a new tab, so only the desktop app has it there).
  test.skip(process.platform !== 'darwin', 'Ctrl+T reaches the page only on a Mac in a browser');
  await clickCell(page, 0, 0);
  await page.keyboard.press('Control+t');
  await expect.poll(async () => ((await state(page)) as unknown as { tableFilters: { table: string }[] | null }).tableFilters?.map((f) => f.table)).toEqual(['Table1']);
});

test('Insert › Hyperlink links a cell; the card over it opens the link, and a link into the workbook goes to its cell', async ({ app, page }) => {
  await open(app, page);
  const links = async () => ((await state(page)) as unknown as { links: { ref: { r0: number; c0: number }; address: string }[] | null }).links;
  // An empty cell: the link shows its address.
  await clickCell(page, 0, 4);
  await app.menu('Insert', 'Hyperlink');
  const form = page.getByRole('dialog', { name: 'Insert Hyperlink' });
  await form.getByRole('textbox', { name: 'Address' }).fill('#Data!B3');
  await form.getByRole('button', { name: 'OK' }).click();
  await expect.poll(links).toEqual([{ ref: { r0: 0, c0: 4, r1: 0, c1: 4 }, address: '#Data!B3' }]);
  await expect.poll(async () => (await state(page)).content.display).toBe('#Data!B3');
  // Resting the pointer on it shows the link; Open link goes to the cell on the other sheet.
  const at = await page.evaluate(() => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } } }).sheetEditor.pointOf(0, 4));
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.move(box.x + at.x, box.y + at.y);
  // Over a cell that has a link, the card is for editing it.
  const edit = page.getByRole('dialog', { name: 'Edit Hyperlink' });
  await edit.getByRole('button', { name: 'Open link' }).click();
  await expect.poll(async () => { const s = await state(page); return [s.info?.name, s.active]; }).toEqual(['Data', { row: 2, col: 1 }]);
  // ⌘K on the cell again, from the keyboard: Remove Link takes it off.
  await page.getByRole('tab', { name: 'Cases' }).click();
  await clickCell(page, 0, 4);
  await page.keyboard.press(`${MOD}+k`);
  await edit.getByRole('button', { name: 'Remove Link' }).click();
  await expect.poll(links).toBeNull();
});

test('Insert › Function finds a function by name or what it does and starts the formula; the hint under it follows the argument', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 5, 4);
  await page.keyboard.press('Shift+F3');
  const dialog = page.getByRole('dialog', { name: 'Insert Function' });
  // The dialog takes what is typed at once.
  await page.keyboard.type('round');
  const list = dialog.getByRole('listbox', { name: 'Functions' });
  await expect(list.getByRole('option').first()).toHaveText('ROUND');
  await expect(dialog.getByText('Rounds a number to a given number of digits.')).toBeVisible();
  // A word from a description finds functions too.
  await dialog.getByRole('searchbox', { name: 'Search for a function' }).fill('standard deviation');
  await expect(list.getByRole('option', { name: 'STDEV.S', exact: true })).toBeVisible();
  await dialog.getByRole('searchbox', { name: 'Search for a function' }).fill('round');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await page.keyboard.type('A2, ');
  const hint = page.locator('.wm-formula-hint');
  await expect(hint).toHaveText('ROUND(number, num_digits)');
  await expect(hint.locator('b')).toHaveText('num_digits');
  await page.keyboard.type('1)');
  await expect(hint).toBeHidden();
  await page.keyboard.press('Enter');
  await clickCell(page, 5, 4);
  await expect.poll(async () => (await state(page)).content.input).toBe('=ROUND(A2, 1)');
});

test('a workbook’s pictures and shapes are drawn over its cells; one is picked, moved and kept where it was put', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'drawings.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/drawings-handmade.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'drawings.xlsx');
  type Hooks = { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } | null; state(): { drawings: { count: number } | null; drawingBoxes: number[][] } } };
  const drawings = () => page.evaluate(() => (window as unknown as Hooks).sheetEditor.state().drawingBoxes);
  await expect.poll(async () => (await drawings()).length).toBe(2);
  // The shape's middle (G20 is inside it): a press picks it, a drag moves it two columns right.
  const at = await page.evaluate(() => (window as unknown as Hooks).sheetEditor.pointOf(19, 6)!);
  const box = (await page.locator('#canvas').boundingBox())!;
  const [, before] = await drawings();
  await page.mouse.move(box.x + at.x, box.y + at.y);
  await page.mouse.down();
  await page.mouse.move(box.x + at.x + 60, box.y + at.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await drawings())[1][0] - before[0])).toBe(45);
  // Saved and opened again, it is where it was put.
  const file = await app.download(() => app.menu('File', 'Download'));
  const drawing = readZip(file.bytes).find((p) => p.name === 'xl/drawings/drawing1.xml')!.bytes.toString('utf8');
  const shape = /<xdr:twoCellAnchor>(?:(?!<\/xdr:twoCellAnchor>)[\s\S])*Quarterly sales/.exec(drawing)![0];
  // Moved 45 points right (from F into G), its corners in the file followed it.
  expect(shape).toMatch(/<xdr:from><xdr:col>6<\/xdr:col>/);
});

test('a workbook’s pictures and shapes are in its Print Preview', async ({ app, page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __opened: string[] }).__opened = [];
    window.open = ((url?: string | URL) => {
      (window as unknown as { __opened: string[] }).__opened.push(String(url));
      return {} as Window;
    }) as typeof window.open;
  });
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'drawings.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/drawings-handmade.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'drawings.xlsx');
  await expect.poll(async () => (await state(page)).loaded).toBe(true);
  await app.menu('File', 'Print Preview');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length), { timeout: 20_000 }).toBe(1);
  const text = await page.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch((window as unknown as { __opened: string[] }).__opened[0])).arrayBuffer());
    let out = '';
    for (const b of bytes) out += String.fromCharCode(b);
    return out;
  });
  // The picture and the shape, each an image (their see-through parts a soft mask, itself an image).
  const images = text.match(/\/Subtype\s*\/Image/g) ?? [];
  expect(images.length).toBeGreaterThanOrEqual(2);
});

test('a cell with a HYPERLINK formula is followed with Ctrl/⌘-click, as a link is', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 0, 4);
  await page.keyboard.type('=HYPERLINK("#Data!B3","Go")');
  await page.keyboard.press('Enter');
  // Back to it from the keyboard (a second click there so soon would be a double click, which edits the cell).
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content.display).toBe('Go');
  const at = await page.evaluate(() => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } } }).sheetEditor.pointOf(0, 4));
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.keyboard.down(MOD);
  await page.mouse.click(box.x + at.x, box.y + at.y);
  await page.keyboard.up(MOD);
  await expect.poll(async () => { const s = await state(page); return [s.info?.name, s.active]; }).toEqual(['Data', { row: 2, col: 1 }]);
});

test('Insert › Text Box, Shapes and Picture put them at the active cell; they are saved in the drawing, and undone', async ({ app, page }) => {
  await open(app, page);
  type Hooks = { sheetEditor: { state(): { drawingBoxes: number[][] } } };
  const count = async () => (await page.evaluate(() => (window as unknown as Hooks).sheetEditor.state().drawingBoxes)).length;
  // A text box takes the typing at once.
  await clickCell(page, 2, 5);
  await app.menu('Insert', 'Text Box');
  await expect.poll(count).toBe(1);
  await page.keyboard.type('Totals heree');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  // A shape from the shapes' menu.
  await clickCell(page, 8, 5);
  await app.menu('Insert', 'Shapes');
  await page.getByRole('menuitem', { name: 'Rounded Rectangle' }).click();
  await expect.poll(count).toBe(2);
  await page.keyboard.press('Escape');
  // A picture from a file.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNQaHAAIgYIBQAYDgOB5/Xb2wAAAABJRU5ErkJggg==', 'base64');
  await clickCell(page, 14, 5);
  const chooser = page.waitForEvent('filechooser');
  await app.menu('Insert', 'Picture');
  await (await chooser).setFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png });
  await expect.poll(count).toBe(3);
  const file = await app.download(() => app.menu('File', 'Download'));
  const parts = readZip(file.bytes);
  const drawing = parts.find((p) => /^xl\/drawings\/drawing\d+\.xml$/.test(p.name))!.bytes.toString('utf8');
  expect(drawing).toContain('Totals here');
  expect(drawing).toContain('txBox="1"');
  expect(drawing).toContain('prst="roundRect"');
  expect(drawing).toMatch(/<a:blip r:embed="rId\d+"/);
  expect(parts.some((p) => /^xl\/media\/image\d+\.png$/.test(p.name))).toBe(true);
  // Undone, the picture goes.
  await page.keyboard.press('Escape');
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(count).toBe(2);
  // From the cells, the keyboard reaches the drawings (there are no charts here), Delete takes one away, and the menu key
  // opens the other's menu, where Delete Shape does the same.
  const picked = () => page.evaluate(() => (window as unknown as { sheetEditor: { state(): { drawingsPicked: number } } }).sheetEditor.state().drawingsPicked);
  await page.keyboard.press(`${MOD}+Alt+5`);
  await expect.poll(picked).toBe(1);
  await page.keyboard.press('Delete');
  await expect.poll(count).toBe(1);
  await page.keyboard.press(`${MOD}+Alt+5`);
  await expect.poll(picked).toBe(1);
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Delete Shape' }).click();
  await expect.poll(count).toBe(0);
});

test('a workbook’s charts are drawn over its cells, and follow their data', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'charts.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/charts.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'charts.xlsx');
  const charts = async () => ((await state(page)) as unknown as { charts: string[][] }).charts;
  await expect.poll(async () => (await charts()).map((c) => c[0])).toEqual(['Sales by month', 'Stacked', 'Trend', 'North', 'South', 'Area', 'North against South']);
  // A value far past the others stretches the first chart's axis.
  await clickCell(page, 1, 1);
  await page.keyboard.type('90');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await charts())[0]).toContain('100');
  // Select Data, from the chart's menu: the West series taken away.
  const first = ((await state(page)) as unknown as { chartBoxes: number[][] }).chartBoxes[0];
  const middle = await page.evaluate(([x, y]) => (window as unknown as { sheetEditor: { screenOf(x: number, y: number): { x: number; y: number } } }).sheetEditor.screenOf(x, y), [first[0] + first[2] / 2, first[1] + first[3] / 2] as const);
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.click(box.x + middle.x, box.y + middle.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Select Data' }).click();
  const dialog = page.getByRole('dialog', { name: 'Select Data' });
  await expect(dialog.getByRole('textbox', { name: 'Values' }).first()).toHaveValue('=Sales!$B$2:$B$7');
  await dialog.getByRole('button', { name: 'Remove Series' }).nth(2).click();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect.poll(async () => (await charts())[0]).not.toContain('West');
  expect((await charts())[0]).toContain('South');
});

test('Sheet › PivotTable › Refresh lays a pivot table out again from its changed source', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'pivots.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/pivots-excel.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'pivots.xlsx');
  await expect.poll(async () => (await state(page)).loaded).toBe(true);
  // A sale of glue in the South, in place of the first one.
  await clickCell(page, 1, 0);
  await page.keyboard.type('South');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Glue');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: 'Pivot' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Pivot');
  await app.menu('Sheet', 'PivotTable', 'Refresh');
  await clickCell(page, 7, 0);
  await expect.poll(async () => (await state(page)).content.input).toBe('South');
  await clickCell(page, 3, 4);
  await expect.poll(async () => (await state(page)).content.input).toBe('Glue');
});

test('Insert › PivotTable makes a pivot on a new sheet from the field list; its menu changes its fields', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'pivots.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/pivots-excel.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'pivots.xlsx');
  await expect.poll(async () => (await state(page)).loaded).toBe(true);
  await clickCell(page, 0, 0);
  await app.menu('Insert', 'PivotTable');
  const dialog = page.getByRole('dialog', { name: 'PivotTable Fields' });
  const area = (field: number, to: string) => async () => {
    await dialog.getByRole('button', { name: 'Area' }).nth(field).click();
    await page.getByRole('option', { name: to, exact: true }).click();
  };
  await area(0, 'Rows')();
  await area(3, 'Values')();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Sheet3');
  await clickCell(page, 3, 0);
  await expect.poll(async () => (await state(page)).content.input).toBe('East');
  await clickCell(page, 6, 1);
  await expect.poll(async () => (await state(page)).content.input).toBe('1055');
  // Its menu: products across.
  const box = (await page.locator('#canvas').boundingBox())!;
  const at = await page.evaluate(() => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } } }).sheetEditor.pointOf(3, 0));
  await page.mouse.click(box.x + at.x, box.y + at.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'PivotTable Fields' }).click();
  await area(1, 'Columns')();
  await dialog.getByRole('button', { name: 'OK' }).click();
  // The closing dialog gives the keyboard back to the cells a moment later: it would take it from the Name box.
  await expect(page.getByRole('textbox', { name: 'Spreadsheet' })).toBeFocused();
  // By name: the pivot's columns widen to fit it just after, which would move a click.
  const nameBox = page.getByRole('textbox', { name: 'Name box' });
  await nameBox.fill('B4');
  await nameBox.press('Enter');
  await expect.poll(async () => (await state(page)).content.input).toBe('Pens');
});

test('a pivot’s Row Labels button sorts and filters a field; the field list sets its layout', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'pivots.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/pivots-excel.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'pivots.xlsx');
  await expect.poll(async () => (await state(page)).loaded).toBe(true);
  await page.getByRole('tab', { name: 'Pivot' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Pivot');
  // ByRegion's Row Labels (H4): regions and products share the column, so its card chooses the field first.
  const at = await page.evaluate(() => {
    const s = (window as unknown as { sheetEditor: { columnEdge(c: number): { x: number }; pointOf(r: number, c: number): { y: number } } }).sheetEditor;
    return { x: s.columnEdge(7).x - 8, y: s.pointOf(3, 7).y };
  });
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.click(box.x + at.x, box.y + at.y);
  const card = page.getByRole('dialog', { name: 'Filter' });
  await expect(card.getByRole('checkbox', { name: 'North', exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Field' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await expect(card.getByRole('checkbox', { name: 'Ink', exact: true })).toBeVisible();
  await card.getByRole('checkbox', { name: 'Ink', exact: true }).uncheck();
  await card.getByRole('button', { name: 'OK' }).click();
  // East, Pens, then Paper where Ink was.
  await clickCell(page, 6, 7);
  await expect.poll(async () => (await state(page)).content.input).toBe('Paper');
  // Sorted Z to A: Paper, then Pens, under East.
  await page.mouse.click(box.x + at.x, box.y + at.y);
  await card.getByRole('button', { name: 'Field' }).click();
  await page.getByRole('option', { name: 'Product', exact: true }).click();
  await card.getByRole('button', { name: 'Sort Z to A' }).click();
  await clickCell(page, 5, 7);
  await expect.poll(async () => (await state(page)).content.input).toBe('Pens');
  // The field list: the outline layout puts products in a column of their own, headed by their name.
  await app.menu('Sheet', 'PivotTable', 'PivotTable Fields');
  const dialog = page.getByRole('dialog', { name: 'PivotTable Fields' });
  await dialog.getByRole('button', { name: 'Report Layout' }).click();
  await page.getByRole('option', { name: 'Outline Form', exact: true }).click();
  await dialog.getByRole('button', { name: 'OK' }).click();
  await clickCell(page, 3, 8);
  await expect.poll(async () => (await state(page)).content.input).toBe('Product');
});

test('Sheet › What-If Analysis › Goal Seek finds the input that brings a formula to a value, kept with OK', async ({ app, page }) => {
  await open(app, page);
  // Empty cells out of the way: D26 holds 5, E26 its square plus 3.
  await clickCell(page, 25, 3);
  await page.keyboard.type('5');
  await page.keyboard.press('Tab');
  await page.keyboard.type('=D26^2+3');
  await page.keyboard.press('Enter');
  await clickCell(page, 25, 4);
  await app.menu('Sheet', 'What-If Analysis', 'Goal Seek…');
  const dialog = page.getByRole('dialog', { name: 'Goal Seek' });
  await expect(dialog.getByRole('textbox', { name: 'Set cell' })).toHaveValue('E26');
  await dialog.getByRole('textbox', { name: 'To value' }).fill('103');
  await dialog.getByRole('textbox', { name: 'By changing cell' }).fill('D26');
  await dialog.getByRole('button', { name: 'OK' }).click();
  const status = page.getByRole('dialog').filter({ hasText: 'found a solution' });
  await expect(status).toContainText('Current value: 103');
  await status.getByRole('button', { name: 'OK' }).click();
  await clickCell(page, 25, 3);
  await expect.poll(async () => Math.round(+(await state(page)).content.input * 1e6) / 1e6).toBe(10);
  await clickCell(page, 25, 4);
  await expect.poll(async () => Math.round(+(await state(page)).content.display)).toBe(103);
});

test('Sheet › What-If Analysis › Data Table fills a block with its formula for each pair of inputs', async ({ app, page }) => {
  await open(app, page);
  // D20 adds up its inputs (I20, I21); 1, 2, 3 across for I21, 10, 20, 30 down for I20.
  const type = async (row: number, col: number, text: string) => {
    await clickCell(page, row, col);
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  };
  await type(19, 8, '5');
  await type(20, 8, '7');
  await type(19, 3, '=I20*100+I21');
  for (const [i, v] of ['1', '2', '3'].entries()) await type(19, 4 + i, v);
  for (const [i, v] of ['10', '20', '30'].entries()) await type(20 + i, 3, v);
  await clickCell(page, 19, 3);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await app.menu('Sheet', 'What-If Analysis', 'Data Table…');
  const dialog = page.getByRole('dialog', { name: 'Data Table' });
  await dialog.getByRole('textbox', { name: 'Row input cell' }).fill('I21');
  await dialog.getByRole('textbox', { name: 'Column input cell' }).fill('I20');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await clickCell(page, 20, 4);
  await expect.poll(async () => (await state(page)).content.display).toBe('1001');
  await clickCell(page, 22, 6);
  await expect.poll(async () => (await state(page)).content.display).toBe('3003');
  // It follows its formula.
  await type(19, 3, '=I20*10+I21');
  await clickCell(page, 22, 6);
  await expect.poll(async () => (await state(page)).content.display).toBe('303');
});

test('Sheet › What-If Analysis › Scenario Manager shows a scenario, adds one, and makes a summary', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'scenarios.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/scenarios.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'scenarios.xlsx');
  await expect.poll(async () => (await state(page)).loaded).toBe(true);
  await app.menu('Sheet', 'What-If Analysis', 'Scenario Manager…');
  const manager = page.getByRole('dialog', { name: 'Scenario Manager' });
  await manager.getByRole('option', { name: 'Worst' }).click();
  await manager.getByRole('button', { name: 'Show' }).click();
  // Another: a price of 11, the units as they are now (60, Worst's).
  await manager.getByRole('button', { name: 'Add…' }).click();
  const adding = page.getByRole('dialog', { name: 'Add Scenario' });
  await adding.getByRole('textbox', { name: 'Scenario name' }).fill('Mid');
  await adding.getByRole('textbox', { name: 'Changing cells' }).fill('B1,B2');
  await adding.getByRole('textbox', { name: 'Comment' }).click();
  await expect(adding.getByRole('textbox', { name: 'B2' })).toHaveValue('60');
  await adding.getByRole('textbox', { name: 'B1' }).fill('11');
  await adding.getByRole('button', { name: 'OK' }).click();
  await expect(manager.getByRole('option', { name: 'Mid' })).toBeVisible();
  await manager.locator('.wm-dialog-buttons').getByRole('button', { name: 'Close' }).click();
  await clickCell(page, 0, 1);
  await expect.poll(async () => (await state(page)).content.input).toBe('8');
  // The summary: a new sheet, Best's revenue (12 × 150) under its name.
  await app.menu('Sheet', 'What-If Analysis', 'Scenario Manager…');
  await manager.getByRole('button', { name: 'Summary…' }).click();
  const summary = page.getByRole('dialog', { name: 'Scenario Summary' });
  await summary.getByRole('textbox', { name: 'Result cells' }).fill('B3:B4');
  await summary.getByRole('button', { name: 'OK' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Scenario Summary');
  await clickCell(page, 7, 4);
  await expect.poll(async () => (await state(page)).content.input).toBe('1800');
  await clickCell(page, 7, 6);
  await expect.poll(async () => (await state(page)).content.input).toBe('660');
});

test('Sheet › What-If Analysis › Solver solves the model saved in a workbook, a constraint added again, and keeps the solution', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'solver.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/solver.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'solver.xlsx');
  await expect.poll(async () => (await state(page)).loaded).toBe(true);
  await app.menu('Sheet', 'What-If Analysis', 'Solver…');
  const dialog = page.getByRole('dialog', { name: 'Solver', exact: true });
  await expect(dialog.getByRole('textbox', { name: 'Set objective' })).toHaveValue('B4');
  await expect(dialog.getByRole('textbox', { name: 'By changing cells' })).toHaveValue('B1:B2');
  // The constraint taken away and added again.
  await dialog.getByRole('option', { name: 'C1:C3 <= D1:D3' }).click();
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog.getByRole('option')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add…' }).click();
  const adding = page.getByRole('dialog', { name: 'Add Constraint' });
  await adding.getByRole('textbox', { name: 'Cell reference' }).fill('C1:C3');
  await adding.getByRole('textbox', { name: 'Constraint' }).fill('D1:D3');
  await adding.getByRole('button', { name: 'OK' }).click();
  await expect(dialog.getByRole('option', { name: 'C1:C3 <= D1:D3' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Solve' }).click();
  const results = page.getByRole('dialog', { name: 'Solver Results' });
  await expect(results).toContainText('Solver found a solution');
  await results.getByRole('button', { name: 'Keep Solver Solution' }).click();
  await clickCell(page, 3, 1);
  await expect.poll(async () => (await state(page)).content.display).toBe('36');
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(async () => (await state(page)).content.display).toBe('0');
});

test('File › Print Preview prints the active sheet as its page setup says, and the workbook stays in the grid', async ({ app, page }) => {
  // window.open is stubbed: the test reads the PDF the preview would open.
  await page.addInitScript(() => {
    (window as unknown as { __opened: string[] }).__opened = [];
    window.open = ((url?: string | URL) => {
      (window as unknown as { __opened: string[] }).__opened.push(String(url));
      return {} as Window;
    }) as typeof window.open;
  });
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'print.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/print.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'print.xlsx');
  await expect.poll(async () => (await state(page)).loaded).toBe(true);
  await page.getByRole('tab', { name: 'Breaks' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Breaks');
  await app.menu('File', 'Print Preview');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length), { timeout: 20_000 }).toBe(1);
  const base64 = await page.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch((window as unknown as { __opened: string[] }).__opened[0])).arrayBuffer());
    let out = '';
    for (const b of bytes) out += String.fromCharCode(b);
    return btoa(out);
  });
  const pdf = PdfDocument.load(new Uint8Array(Buffer.from(base64, 'base64')));
  // Breaks prints on four pages (a break after row 20 and after column C), its header on each.
  expect(pdf.pageCount).toBe(4);
  expect(extractText(pdf.pages[3]).items.map((t) => t.text).join(' ')).toContain('Page 4 of 4');
  expect((await state(page)).info?.name).toBe('Breaks');
});

test('File › Page Setup turns a sheet on its side and repeats its first row; Set Print Area prints only the selection', async ({ app, page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __opened: string[] }).__opened = [];
    window.open = ((url?: string | URL) => {
      (window as unknown as { __opened: string[] }).__opened.push(String(url));
      return {} as Window;
    }) as typeof window.open;
  });
  const preview = async () => {
    const before = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length);
    await app.menu('File', 'Print Preview');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length), { timeout: 20_000 }).toBe(before + 1);
    const base64 = await page.evaluate(async () => {
      const opened = (window as unknown as { __opened: string[] }).__opened;
      const bytes = new Uint8Array(await (await fetch(opened[opened.length - 1])).arrayBuffer());
      let out = '';
      for (const b of bytes) out += String.fromCharCode(b);
      return btoa(out);
    });
    return PdfDocument.load(new Uint8Array(Buffer.from(base64, 'base64')));
  };
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'print.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/print.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'print.xlsx');
  await expect.poll(async () => (await state(page)).loaded).toBe(true);
  await app.menu('File', 'Page Setup…');
  const dialog = page.getByRole('dialog', { name: 'Page Setup' });
  await dialog.getByRole('radio', { name: 'Landscape' }).click();
  await dialog.getByRole('tab', { name: 'Sheet' }).click();
  await dialog.getByRole('textbox', { name: 'Rows to repeat at top' }).fill('1:1');
  await dialog.getByRole('button', { name: 'OK' }).click();
  let pdf = await preview();
  expect(pdf.pages[0].mediaBox.slice(2)).toEqual([792, 612]);
  // The second page starts with row 1 again.
  expect(extractText(pdf.pages[1]).items[0].text).toBe('R1C1');
  // Only A1:B3.
  await clickCell(page, 0, 0);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowRight');
  await app.menu('Sheet', 'Print Area', 'Set Print Area');
  pdf = await preview();
  expect(pdf.pageCount).toBe(1);
  expect(extractText(pdf.pages[0]).items.map((t) => t.text).join(' ')).toBe('R1C1 R1C2 R2C1 R2C2 R3C1 R3C2');
});

test('sparklines are drawn in their cells and follow their data', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'sparklines.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/sparklines-excel.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'sparklines.xlsx');
  const drawn = async () => ((await state(page)) as unknown as { sparklines: number }).sparklines;
  await expect.poll(drawn).toBeGreaterThan(0);
  const before = await drawn();
  await clickCell(page, 1, 3);
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  await expect.poll(drawn).not.toBe(before);
  // Insert › Sparklines › Clear Sparklines on the first row's three, then a column sparkline of its values in H2.
  const withThree = await drawn();
  await clickCell(page, 1, 7);
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await app.menu('Insert', 'Sparklines', 'Clear Sparklines');
  await expect.poll(drawn).toBeLessThan(withThree);
  const cleared = await drawn();
  await clickCell(page, 1, 1);
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
  await app.menu('Insert', 'Sparklines', 'Column');
  await expect.poll(drawn).toBeGreaterThan(cleared);
});

test('Insert › Chart makes a chart beside the data; it is picked, changed from its menu, dragged and deleted', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'charts.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/charts.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'charts.xlsx');
  const look = async () => (await state(page)) as unknown as { charts: string[][]; chart: number | null };
  await expect.poll(async () => (await look()).charts.length).toBe(7);
  await clickCell(page, 0, 0);
  await app.menu('Insert', 'Chart', 'Line');
  await expect.poll(async () => (await look()).charts.length).toBe(8);
  await expect.poll(async () => (await look()).chart).toBe(7);
  // Its menu turns it into a pie (the first series' months).
  const box = (await page.locator('#canvas').boundingBox())!;
  const middle = await page.evaluate(() => {
    const s = (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } } }).sheetEditor;
    return s.pointOf(8, 8);
  });
  await page.mouse.click(box.x + middle.x, box.y + middle.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Chart Type' }).click();
  await page.getByRole('menuitem', { name: 'Pie' }).click();
  await expect.poll(async () => (await look()).charts[7]).toContain('Jan');
  // Dragged down, then deleted.
  await page.mouse.move(box.x + middle.x, box.y + middle.y);
  await page.mouse.down();
  await page.mouse.move(box.x + middle.x + 40, box.y + middle.y + 120, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await look()).chart).toBe(7);
  // Its bottom right handle, dragged out, makes it bigger.
  const boxes = async () => ((await state(page)) as unknown as { chartBoxes: number[][] }).chartBoxes;
  await expect.poll(async () => (await boxes())[7][1]).toBeGreaterThan(30);
  const [x0, y0, w0, h0] = (await boxes())[7];
  const toScreen = await page.evaluate(([x, y]) => (window as unknown as { sheetEditor: { screenOf(x: number, y: number): { x: number; y: number } } }).sheetEditor.screenOf(x, y), [x0 + w0, y0 + h0] as const);
  await page.mouse.move(box.x + toScreen.x, box.y + toScreen.y);
  await page.mouse.down();
  await page.mouse.move(box.x + toScreen.x + 80, box.y + toScreen.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await boxes())[7][2]).toBeGreaterThan(w0 + 40);
  expect((await boxes())[7][3]).toBeGreaterThan(h0 + 30);
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await look()).charts.length).toBe(7);
});

test('a list validation offers its choices from an arrow, and a value a rule refuses is not entered', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'validation.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/validation.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'validation.xlsx');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
  await clickCell(page, 1, 1);
  await expect.poll(async () => (await state(page)).content.input).toBe('Open');
  // The arrow sits just right of the cell, at its bottom.
  const at = await page.evaluate(() => {
    const s = (window as unknown as { sheetEditor: { columnEdge(c: number): { x: number }; pointOf(r: number, c: number): { y: number } } }).sheetEditor;
    return { x: s.columnEdge(1).x + 8, y: s.pointOf(1, 1).y + 3 };
  });
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.click(box.x + at.x, box.y + at.y);
  await page.getByRole('menuitem', { name: 'Blocked' }).click();
  await expect.poll(async () => (await state(page)).content.input).toBe('Blocked');
  // A score must be a whole number from 1 to 10: 11 is refused with the rule's message, and the cell keeps its value.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('11');
  await page.keyboard.press('Enter');
  await expect(page.getByText('A score is a whole number from 1 to 10.')).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content.input).toBe('3');
});

test('resting the pointer on a cell with a note shows the note', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'notes.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/notes.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'notes.xlsx');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
  const at = await page.evaluate(() => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } } }).sheetEditor.pointOf(1, 1));
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.move(box.x + at.x, box.y + at.y);
  await expect(page.getByRole('note')).toContainText('Price before tax');
  // Leaving the cell hides it.
  await page.mouse.move(box.x + at.x, box.y + at.y + 60);
  await expect(page.getByRole('note')).toBeHidden();
});

test('Sheet › New Note types a note into a card beside the cell; Delete Note takes it away', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 2, 1);
  await app.menu('Sheet', 'New Note');
  const card = page.getByRole('dialog', { name: 'New Note' });
  await expect(card.getByRole('textbox', { name: 'Note' })).toBeFocused();
  await page.keyboard.type('Looked up');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('in Data');
  await page.keyboard.press('Enter');
  await expect(card).toBeHidden();
  // The pointer resting on the cell shows it; New Note again opens it with its text, to change.
  const at = await page.evaluate(() => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } } }).sheetEditor.pointOf(2, 1));
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.move(box.x + at.x, box.y + at.y);
  await expect(page.getByRole('note')).toContainText('Looked up\nin Data');
  await page.mouse.move(box.x + at.x, box.y + at.y + 80);
  await clickCell(page, 2, 1);
  await app.menu('Sheet', 'New Note');
  await expect(card.getByRole('textbox', { name: 'Note' })).toHaveValue('Looked up\nin Data');
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await app.menu('Sheet', 'Delete Note');
  await page.mouse.move(box.x + at.x, box.y + at.y);
  await page.waitForTimeout(600);
  await expect(page.getByRole('note')).toBeHidden();
  // The note goes in the file too.
  await page.keyboard.press(`${MOD}+z`);
  const file = await app.download(() => app.menu('File', 'Download'));
  const comments = readZip(file.bytes).find((p) => p.name.startsWith('xl/comments'));
  expect(comments?.bytes.toString('utf8')).toContain('Looked up');
});

test('Protect Sheet with a password keeps locked cells from being typed into until Unprotect Sheet', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 5);
  await app.menu('Sheet', 'Protection', 'Unlock Cells');
  await app.menu('Sheet', 'Protection', 'Protect Sheet');
  const dialog = page.getByRole('dialog', { name: 'Protect Sheet' });
  await dialog.getByRole('textbox', { name: 'Password', exact: true }).fill('pw');
  await dialog.getByRole('textbox', { name: 'Password again' }).fill('pw');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  const protection = async () => (await state(page)) as unknown as { protection: { password: boolean } | null; locked: boolean };
  await expect.poll(async () => (await protection()).protection).toEqual({ password: true });
  // A locked cell says no; the unlocked one takes what is typed.
  await clickCell(page, 1, 4);
  await expect.poll(async () => (await protection()).locked).toBe(true);
  await page.keyboard.type('7');
  await expect(page.getByText('This sheet is protected.').first()).toBeVisible();
  await clickCell(page, 1, 5);
  await page.keyboard.type('8');
  await page.keyboard.press('Enter');
  await clickCell(page, 1, 5);
  await expect.poll(async () => (await state(page)).content.input).toBe('8');
  // Unprotecting asks for the password; a wrong one is turned away.
  await app.menu('Sheet', 'Protection', 'Unprotect Sheet');
  const unprotect = page.getByRole('dialog', { name: 'Unprotect Sheet' });
  await unprotect.getByRole('textbox', { name: 'Password' }).fill('nope');
  await unprotect.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByText('That password isn’t right.').first()).toBeVisible();
  await app.menu('Sheet', 'Protection', 'Unprotect Sheet');
  await unprotect.getByRole('textbox', { name: 'Password' }).fill('pw');
  await unprotect.getByRole('button', { name: 'OK' }).click();
  await clickCell(page, 1, 4);
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await clickCell(page, 1, 4);
  await expect.poll(async () => (await state(page)).content.input).toBe('7');
});

test('copying and pasting cells in a workbook moves their formulas; Paste Values pastes only values', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 5);
  await page.keyboard.type('4');
  await page.keyboard.press('Tab');
  await page.keyboard.type('=F2*10');
  await page.keyboard.press('Enter');
  // Enter after the Tab went back to F, a row down.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await state(page)).active).toEqual({ row: 1, col: 6 });
  await page.keyboard.press(`${MOD}+c`);
  await clickCell(page, 4, 6);
  await page.keyboard.press(`${MOD}+v`);
  await expect.poll(async () => (await state(page)).content).toMatchObject({ input: '=F5*10', isFormula: true });
  await clickCell(page, 6, 6);
  await app.menu('Sheet', 'Paste Special', 'Paste Values');
  await expect.poll(async () => (await state(page)).content).toMatchObject({ input: '40', isFormula: false });
});

test('rows inserted from the Sheet menu move the cells below', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 2, 0);
  await app.menu('Sheet', 'Insert', 'Insert Rows Above');
  await clickCell(page, 3, 0);
  // The case that was in row 3 (its text in column A) is in row 4 now.
  await expect.poll(async () => (await state(page)).content.input).toBe('=VLOOKUP("APPLE",Data!C1:D5,2,FALSE)');
});

test('a new sheet comes from the + button, and tabs switch sheets', async ({ app, page }) => {
  await open(app, page);
  await page.getByRole('button', { name: 'New Sheet' }).click();
  await expect.poll(async () => (await state(page)).sheets).toEqual(['Cases', 'Sheet3', 'Data']);
  await expect.poll(async () => (await state(page)).info?.name).toBe('Sheet3');
  await page.getByRole('tab', { name: 'Data' }).click();
  await expect.poll(async () => (await state(page)).info?.name).toBe('Data');
});

test('the workbook downloads as .xlsx with what was typed', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 1, 5);
  await page.keyboard.type('typed here');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).canUndo).toBe(true);
  const file = await app.download(() => app.menu('File', 'Download'));
  expect(file.name).toBe('lookup.xlsx');
  const parts = readZip(file.bytes);
  const sheet = parts.find((p) => p.name === 'xl/worksheets/sheet1.xml');
  expect(sheet?.bytes.toString('utf8')).toContain('typed here');
  expect(parts.some((p) => p.name === 'xl/worksheets/sheet2.xml')).toBe(true);
});

test('opening it again from this browser maps its memory image', async ({ app, page }) => {
  await open(app, page);
  // The image of the file just read is kept with the saved copy; reopening the page opens that copy.
  await page.waitForTimeout(1500);
  await page.reload();
  await app.ready();
  await expect.poll(async () => (await state(page))?.info?.name, { timeout: 20_000 }).toBe('Cases');
  expect((await state(page)).fromImage).toBe(true);
});

test('text typed in a workbook that had only numbers is there each time it opens again', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { name: 'numbers.xlsx', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/data-tables-excel.xlsx')), mimeType: 'application/octet-stream' });
  await waitForOpen(app, 'numbers.xlsx');
  const reopen = async () => {
    await page.waitForTimeout(2500); // the autosave, and the image after it
    await page.reload();
    await app.ready();
    await expect.poll(async () => (await state(page))?.loaded, { timeout: 20_000 }).toBe(true);
    expect((await state(page)).fromImage).toBe(true);
  };
  // Far from the numbers, on the screen.
  const at = async (row: number, col: number) => {
    await clickCell(page, row, col);
    await expect.poll(async () => (await state(page)).active).toEqual({ row, col });
  };
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
  // From its image the workbook has no text at all; what is typed now is its first.
  await reopen();
  await at(14, 5);
  await page.keyboard.type('kept text');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await state(page)).canUndo).toBe(true);
  await reopen();
  await at(14, 5);
  await expect.poll(async () => (await state(page)).content.display).toBe('kept text');
  const file = await app.download(() => app.menu('File', 'Download'));
  expect(readZip(file.bytes).some((p) => p.bytes.toString('utf8').includes('kept text'))).toBe(true);
});

test('emoji in cells show as color glyphs, a family or a flag as one', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const text = 'Name,Mood\nAnn 👨‍👩‍👧,😀\nBob 🇫🇷,👍🏽\n';
  await dropFile(page, { name: 'moods.csv', buffer: Buffer.from(text), mimeType: 'text/csv' });
  await waitForOpen(app, 'moods.csv');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
  // Four emoji, each one glyph (the family's three people and joiners, the flag's two letters, the thumb and its tone).
  await expect.poll(async () => (await state(page)).emoji, { timeout: 20_000 }).toEqual({ glyphs: 4, ready: true });
});

test('a CSV keeps its column widths when it opens again, and still downloads as the same file', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const text = 'Name,City\r\nAnn,Paris\r\n';
  await dropFile(page, { name: 'people.csv', buffer: Buffer.from(text), mimeType: 'text/csv' });
  await waitForOpen(app, 'people.csv');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
  const edge = () => page.evaluate(() => (window as unknown as { sheetEditor: { columnEdge(c: number): { x: number; y: number; width: number } } }).sheetEditor.columnEdge(0));
  const before = await edge();
  const box = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.move(box.x + before.x, box.y + before.y);
  await page.mouse.down();
  await page.mouse.move(box.x + before.x + 120, box.y + before.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await edge()).width).toBeGreaterThan(before.width + 50);
  const width = (await edge()).width;

  const file = await app.download(() => app.menu('File', 'Download'));
  expect(file.bytes.toString('utf8')).toBe(text);

  await page.waitForTimeout(2500); // the autosave
  await page.reload();
  await app.ready();
  await expect.poll(async () => (await state(page))?.loaded, { timeout: 20_000 }).toBe(true);
  expect((await state(page)).info?.name).toBe('people');
  await expect.poll(async () => (await edge()).width).toBeCloseTo(width, 0);
  // Opened from the container, it is still the file.
  const again = await app.download(() => app.menu('File', 'Download'));
  expect(again.name).toBe('people.csv');
  expect(again.bytes.toString('utf8')).toBe(text);
});

/** The cell editor's box and font. */
const editorLook = (page: Page) =>
  page.locator('.wm-sheet-editor').evaluate((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return { width: r.width, height: r.height, right: r.right, family: s.fontFamily, size: parseFloat(s.fontSize), weight: s.fontWeight, scrollHeight: el.scrollHeight };
  });

test('the cell editor is in the cell\'s font, the size of the cell, and grows with what is typed', { tag: '@heavy' }, async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 3, 4);
  await expect.poll(async () => (await state(page)).active).toEqual({ row: 3, col: 4 });
  await page.keyboard.press(`${MOD}+b`);
  await expect.poll(async () => (await state(page)).content.look?.bold).toBe(true);
  await page.keyboard.type('a');
  // The app's own font file, which is bold itself.
  await expect.poll(async () => (await editorLook(page)).family).toMatch(/^golem-cell-/);
  const cell = await editorLook(page);
  expect(cell.weight).toBe('400');
  expect(cell.scrollHeight).toBeLessThanOrEqual(Math.ceil(cell.height));
  await page.keyboard.type('b');
  expect((await editorLook(page)).width).toBe(cell.width);
  await page.keyboard.type(' some words that are wider than the cell');
  const wide = await editorLook(page);
  expect(wide.width).toBeGreaterThan(cell.width);
  expect(wide.height).toBeCloseTo(cell.height, 1);
  await page.keyboard.insertText(' and many more words'.repeat(40));
  const tall = await editorLook(page);
  expect(tall.height).toBeGreaterThan(cell.height * 2);
  expect(tall.right).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  expect(tall.scrollHeight).toBeLessThanOrEqual(Math.ceil(tall.height) + 1);
  await page.keyboard.press('Escape');
});

test('Mod+; inserts today\'s date, into a cell or the text being typed', async ({ app, page }) => {
  await open(app, page);
  await clickCell(page, 3, 4);
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
  });
  await page.keyboard.press(`${MOD}+;`);
  await expect(page.locator('.wm-sheet-editor')).toHaveValue(today);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await state(page)).content.display).toBe(today);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('On ');
  await page.keyboard.press(`${MOD}+;`);
  await expect(page.locator('.wm-sheet-editor')).toHaveValue(`On ${today}`);
});

test('cells in every script are drawn, and a character no font has shows as a box', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  // Hebrew, Arabic, Chinese, Cyrillic, Greek, Thai, Japanese, Korean, Devanagari, Armenian, ⇒, and a Gothic letter no font has.
  const cells = ['שלום', 'مرحبا', '你好世界', 'Привет', 'Ελληνικά', 'สวัสดี', 'こんにちは', '안녕', 'नमस्ते', 'Բարեւ', '⇒', '𐌰'];
  await dropFile(page, { name: 'scripts.csv', buffer: Buffer.from(`Text\n${cells.join('\n')}\n`), mimeType: 'text/csv' });
  await waitForOpen(app, 'scripts.csv');
  await expect.poll(async () => (await state(page)).loaded, { timeout: 20_000 }).toBe(true);
  const glyphs = async () => (await page.evaluate(() => (window as unknown as { sheetEditor: { state(): { glyphs: Record<string, number> } } }).sheetEditor.state().glyphs));
  // One glyph for every character: none is left blank.
  const characters = [...`Text${cells.join('')}`].length;
  await expect.poll(async () => Object.values(await glyphs()).reduce((a, b) => a + b, 0), { timeout: 20_000 }).toBe(characters);
  const fonts = Object.keys(await glyphs());
  for (const page of ['noto-sans-hebrew', 'noto-sans-arabic', 'noto-sans-thai', 'noto-sans-devanagari', 'noto-sans-armenian', 'noto-sans-math-1']) expect(fonts).toContain(page);
  // Hangul is drawn from the Korean pages whatever the app's language.
  expect(fonts.some((f) => f.startsWith('noto-sans-kr-'))).toBe(true);
});
