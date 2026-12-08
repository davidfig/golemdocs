// The colour of a picture at a point, with the shapes drawn over it (what the eyedropper picks up), and a picture's own pixels
// (those of one frame, for an animated GIF).

import { decodeGif, isGif } from './gif.ts';
import { decodeImage, makeCanvas } from './imageCodec.ts';
import type { Point, Shape } from './imageDraw.ts';
import { EFFECT_TOOLS } from './imageDraw.ts';
import { paintLayers, shapesForFrame } from './imageLayers.ts';

const hex = (n: number): string => n.toString(16).padStart(2, '0');

/** The most bytes of frames read to find one frame of an animated GIF (each is the whole picture, four bytes a pixel). */
const FRAME_BYTES = 512 * 1024 * 1024;

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** A picture's pixels; for an animated GIF given `frame` (from 0), that frame's, as it shows. */
export async function picturePixels(bytes: Uint8Array, frame?: number): Promise<Pixels> {
  if (frame !== undefined && isGif(bytes)) {
    const gif = decodeGif(bytes, { maxBytes: FRAME_BYTES });
    const shown = gif.frames[Math.max(0, Math.min(frame, gif.frames.length - 1))];
    return { width: gif.width, height: gif.height, data: shown.rgba };
  }
  const bitmap = await decodeImage(bytes);
  try {
    const { context } = makeCanvas(bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: data.width, height: data.height, data: data.data };
  } finally {
    bitmap.close();
  }
}

/** `#rrggbb` at a point of the picture's pixels (on frame `frame` of an animated GIF), or null outside it or where it is see-through. */
export async function samplePicture(bytes: Uint8Array, shapes: readonly Shape[], at: Point, frame?: number): Promise<string | null> {
  const pixels = await picturePixels(bytes, frame);
  const x = Math.floor(at.x);
  const y = Math.floor(at.y);
  if (x < 0 || y < 0 || x >= pixels.width || y >= pixels.height) return null;
  const { context } = makeCanvas(pixels.width, pixels.height);
  context.putImageData(new ImageData(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height), 0, 0);
  const shown = frame === undefined ? [...shapes] : shapesForFrame(shapes, frame);
  // The fills among the shapes find their regions in the picture as it is without them.
  const base = shown.some((s) => s.tool === 'fill' || EFFECT_TOOLS.includes(s.tool as never)) ? context.getImageData(0, 0, pixels.width, pixels.height) : null;
  paintLayers(context, shown, false, undefined, base);
  const [r, g, b, a] = context.getImageData(x, y, 1, 1).data;
  return a === 0 ? null : `#${hex(r)}${hex(g)}${hex(b)}`;
}
