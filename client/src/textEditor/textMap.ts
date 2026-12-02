// A text file's map in the Overview pane (ui/flowMap.ts): the file cut into blocks of rows, each drawn as a code editor's minimap
// draws it, every character a small mark in its colour (its syntax colour, or the log level of its line), the spaces left blank.
// The blocks are in the view's own space (points down the rows, wrapped as the view wraps them), so the map's box is the view.
// Nothing here touches the page or the GPU: the view hands it its rows, and the map puts the pixels on its own canvases.

import { darkPageColor } from '../webgl/program.ts';
import type { MapPiece } from '../ui/flowMapLayout.ts';
import { forEachCell, type Row } from './lines.ts';

/** Entries (lines, or the matching ones) in a block of the map. */
export const MAP_BLOCK = 256;
/** Cells across the map: a row of this many characters spans its width, so most lines take a third of it, as in a code editor. */
export const MAP_COLUMNS = 160;

/** What the map needs of the view: how many entries it lists, and where each starts, in points (the rows wrapped as it wraps them). */
export interface MapRows {
  readonly count: number;
  top(entry: number): number;
}

/** The blocks of the map: `MAP_BLOCK` entries each, `width` points wide (MAP_COLUMNS cells). Each block's id is its number. */
export function textMapPieces(rows: MapRows, width: number): MapPiece[] {
  const pieces: MapPiece[] = [];
  for (let first = 0, id = 0; first < rows.count; first += MAP_BLOCK, id++) {
    const y = rows.top(first);
    const end = rows.top(Math.min(rows.count, first + MAP_BLOCK));
    if (end > y) pieces.push({ id, y, width, height: end - y });
  }
  return pieces;
}

/**
 * A row to draw: which row of the block it is (its line's place as the view has it: a line not laid out yet has an estimated
 * height, so a wrapped one may take fewer rows than it was given), the line's text and the part of it on this row, its line's
 * colour and its characters' own (syntax) colours.
 */
export interface MapRow {
  readonly at: number;
  readonly text: string;
  readonly row: Row;
  /** Packed colour (packColor: red in the low byte) of the whole line. */
  readonly color: number;
  /** Packed colours of the line's characters (0: the line's own), or null. */
  readonly colors: Uint32Array | null;
}

/** The colours the map is drawn in: the page's and the text's, as on the canvas. */
export interface MapColors {
  dark: boolean;
  /** The system's contrast colours (0xRRGGBB), or null. */
  forced: { page: number; text: number } | null;
}

/**
 * Draws a block: `rows` from its top, each `rowPx` pixels tall, each cell `cellPx` wide, into `w` by `h` RGBA pixels. A character is
 * a mark two thirds of its row's height, so the lines stay apart, and spaces are left as the page.
 */
export function drawMapRows(rows: readonly MapRow[], w: number, h: number, rowPx: number, cellPx: number, colors: MapColors): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(w * h * 4);
  const page = colors.forced ? colors.forced.page : colors.dark ? darkPageColor(0xffffff) : 0xffffff;
  fill(out, 0, out.length, page);
  const mark = Math.max(1, rowPx * 0.66);
  for (const { at, text, row, color, colors: own } of rows) {
    const top = at * rowPx;
    if (top >= h) break;
    const y0 = Math.floor(top + (rowPx - mark) / 2);
    const y1 = Math.min(h, Math.max(y0 + 1, Math.round(top + (rowPx + mark) / 2)));
    forEachCell(text, row, (index, cp, cell, width) => {
      if (cp <= 32 || cp === 0xa0 || cp === 0x3000) return;
      const x0 = Math.floor(cell * cellPx);
      const x1 = Math.min(w, Math.max(x0 + 1, Math.round((cell + width) * cellPx)));
      if (x0 >= w) return;
      const rgb = colors.forced ? colors.forced.text : shown(own?.[index] || color, colors.dark);
      for (let y = y0; y < y1; y++) fill(out, (y * w + x0) * 4, (y * w + x1) * 4, rgb, 0.75);
    });
  }
  return out;
}

/** A packed colour (red in the low byte) as 0xRRGGBB, as Dark Pages shows it when `dark`. */
function shown(packed: number, dark: boolean): number {
  const rgb = ((packed & 0xff) << 16) | (packed & 0xff00) | ((packed >> 16) & 0xff);
  return dark ? darkPageColor(rgb) : rgb;
}

/** Paints `rgb` over bytes [from, to) of RGBA pixels, at `alpha` over what is there. */
function fill(out: Uint8ClampedArray, from: number, to: number, rgb: number, alpha = 1): void {
  const r = (rgb >> 16) & 255;
  const g = (rgb >> 8) & 255;
  const b = rgb & 255;
  for (let i = from; i < to; i += 4) {
    out[i] = out[i] + (r - out[i]) * alpha;
    out[i + 1] = out[i + 1] + (g - out[i + 1]) * alpha;
    out[i + 2] = out[i + 2] + (b - out[i + 2]) * alpha;
    out[i + 3] = 255;
  }
}
