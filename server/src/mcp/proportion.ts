// How much Markdown is safe to build here: a few characters of it can ask for far more memory than they take. Asked before a note's new
// text is read (write.ts), and before the text kept beside a document is (note.ts, ../snapshot.ts).

import type { Block } from '@golemdocs/docx';

/** Characters of Markdown read at once: some takes time that grows with the square of its length. */
export const MAX_MARKDOWN = 150_000;
/** Cells the tables of a note may come to. A row is filled up to the header's width, so a few characters could ask for millions. */
const MAX_CELLS = 5_000;
const MAX_LISTS = 500;
/** The longest paragraph with link references, times the links there could be to them. */
const MAX_REFERENCED = 10_000_000;
export const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;

/** The most cells the tables in the text could come to: in each run of lines, the widest one's times the lines. */
export function tableCells(text: string): number {
  let sum = 0;
  let widest = 1;
  let lines = 0;
  // Lines and blank ones as the app's reader has them: a lone \r ends a line, and only spaces and tabs are blank.
  for (const line of [...text.split(/\r\n?|\n/), '']) {
    if (/[^ \t]/.test(line)) {
      lines++;
      widest = Math.max(widest, line.split('|').length);
      continue;
    }
    if (widest > 1) sum += widest * lines;
    widest = 1;
    lines = 0;
  }
  return sum;
}

/** Whether building the Markdown would take memory out of proportion to its length: tables, separate lists, and a long reference used over and over. */
export function tooMuch(text: string): boolean {
  if (tableCells(text) > MAX_CELLS) return true;
  let lists = 0;
  let inList = false;
  for (const line of text.split(/\r\n?|\n/)) {
    const item = LIST_ITEM.test(line);
    if (item && !inList) lists++;
    if (item || line.trim()) inList = item || (inList && /^\s/.test(line));
  }
  if (lists > MAX_LISTS) return true;
  const longest = text.split(/\n[ \t]*\n/).reduce((most, part) => (/^[\s>]*\[[^\]]+\]:/m.test(part) ? Math.max(most, part.length) : most), 0);
  return longest * (text.split('[').length - 1) > MAX_REFERENCED;
}

/** Cells the tables of a note may come to as Markdown, where every row is filled up to the widest: a small file can ask for hundreds of millions. */
export const MAX_TABLE_CELLS = 200_000;

export function cellsIn(blocks: readonly Block[]): number {
  let cells = 0;
  for (const block of blocks) {
    if (block.kind === 'wrapper') cells += cellsIn(block.children);
    if (block.kind !== 'table') continue;
    let widest = 1;
    let rows = 0;
    for (const row of block.rows) {
      if (row.kind !== 'row') continue;
      rows++;
      let width = 0;
      for (const cell of row.cells) {
        if (cell.kind !== 'cell') continue;
        width += Math.max(1, cell.properties.gridSpan ?? 1);
        cells += cellsIn(cell.children);
      }
      widest = Math.max(widest, width);
    }
    cells += rows * widest;
  }
  return cells;
}

/** A document's extensions without the Markdown file's own text, when that is more than may be read here: then the app's spelling is used. */
export function modestSource<E extends { mdSource?: { text: string } }>(extensions: E): E {
  const text = extensions.mdSource?.text;
  if (text === undefined || (typeof text === 'string' && text.length <= MAX_MARKDOWN && !tooMuch(text))) return extensions;
  const { mdSource: _, ...rest } = extensions;
  return rest as E;
}
