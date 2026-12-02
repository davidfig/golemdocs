// A workbook's map in the Overview pane (ui/flowMap.ts, and SheetEditorView's map methods): the colours of the pictures the sheet
// worker draws for it (tiles.ts, drawCells), turned into what the pane shows.

import { darkPageColor, type ForcedColors } from '../webgl/program.ts';

/**
 * The worker's picture of a piece of the map as the Overview pane shows it: past the sheet's end (transparent) the page, and with
 * Dark Pages each colour as the canvas shows it (the lightness flipped, the hue kept). In the system's contrast colours, light
 * colours become its page colour and the rest its text colour, as the canvas draws them (DARK_PAGES_GLSL's pageColor).
 */
export function mapColors(rgba: Uint8Array, dark: boolean, forced: ForcedColors | null = null): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(rgba.length);
  const seen = new Map<number, number>();
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    let rgb = (Math.round(rgba[i] * a + 255 * (1 - a)) << 16) | (Math.round(rgba[i + 1] * a + 255 * (1 - a)) << 8) | Math.round(rgba[i + 2] * a + 255 * (1 - a));
    if (forced) {
      const luma = (0.2126 * (rgb >> 16) + 0.7152 * ((rgb >> 8) & 255) + 0.0722 * (rgb & 255)) / 255;
      rgb = luma > 0.6 ? forced.page : forced.text;
    } else if (dark) {
      let flipped = seen.get(rgb);
      if (flipped === undefined) {
        flipped = darkPageColor(rgb);
        if (seen.size < 4096) seen.set(rgb, flipped);
      }
      rgb = flipped;
    }
    out[i] = rgb >> 16;
    out[i + 1] = (rgb >> 8) & 255;
    out[i + 2] = rgb & 255;
    out[i + 3] = 255;
  }
  return out;
}
