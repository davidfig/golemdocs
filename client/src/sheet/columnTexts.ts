// The texts a column's width is fitted to (double-click on its header's edge, a date typed, a CSV file opened, a pivot
// laid out): for each style, the few longest texts its cells show, so the page measures a handful rather than every cell.

import { Kind } from './model/column.ts';
import type { Workbook } from './model/workbook.ts';
import type { Worksheet } from './model/worksheet.ts';
import { displayText } from './format/display.ts';

export interface ColumnTextsOptions {
  /** Only numbers and dates (what shows as #### when the column is too narrow). */
  numbers?: boolean;
  /** Only these rows (inclusive): the cells an edit wrote, a pivot's rows, the first rows of a file just opened. */
  r0?: number;
  r1?: number;
}

/** For each style in a column, its few longest shown texts (by characters): what fitting the column's width must measure. */
export function columnTexts(book: Workbook, sheet: Worksheet, col: number, how: ColumnTextsOptions = {}): [string, number][] {
  const byStyle = new Map<number, string[]>();
  const from = Math.max(0, how.r0 ?? 0);
  const to = Math.min(sheet.grid.rows, how.r1 === undefined ? sheet.grid.rows : how.r1 + 1);
  // Only the merges across this column, looked at for each cell.
  const merges = sheet.merges.filter((m) => m.c0 !== m.c1 && m.c0 <= col && m.c1 >= col && m.r1 >= from && m.r0 < to);
  sheet.grid.columns[col]?.forEach(from, to, (row, kind, value, style) => {
    if (kind === Kind.Empty || kind === Kind.Blank || (how.numbers && kind !== Kind.Number)) return;
    // Merged cells don't count, as in Excel.
    if (merges.some((m) => m.r0 <= row && m.r1 >= row)) return;
    const text = displayText(book, kind, value, style).text;
    let list = byStyle.get(style);
    if (!list) byStyle.set(style, (list = []));
    list.push(text);
    if (list.length > 64) {
      list.sort((a, b) => b.length - a.length);
      list.length = 8;
    }
  });
  const out: [string, number][] = [];
  for (const [style, list] of byStyle) for (const text of list.sort((a, b) => b.length - a.length).slice(0, 8)) out.push([text, style]);
  return out;
}
