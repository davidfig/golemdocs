// Decoding pictures to pixels and encoding pixels as a picture file, with the browser's own codecs
// (OffscreenCanvas where there is one, so it also works in the layout worker). Kept apart from
// images.ts (which only reads headers) because it needs a browser.

import { MIME, pictureFileName, sniffImage } from './images.ts';
import { encodeGif } from './gif.ts';
import { encodePng } from './pngEncode.ts';
import type { ImageData, ImageType } from './images.ts';

/** What a picture can be saved as: the types a canvas can encode, and GIF (written by gif.ts). */
export type OutputType = 'png' | 'jpeg' | 'webp' | 'gif';

export interface Canvas2D {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
}

export function makeCanvas(width: number, height: number): Canvas2D {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const context = canvas.getContext('2d', { willReadFrequently: true }) as Canvas2D['context'] | null;
  if (!context) throw new Error('no 2D canvas');
  return { canvas, context };
}

/** A picture's pixels as the browser shows it (rotation tags applied). */
export async function decodeImage(bytes: Uint8Array, type?: ImageType): Promise<ImageBitmap> {
  const kind = type ?? sniffImage(bytes)?.type ?? 'png';
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: MIME[kind] });
  try {
    return await createImageBitmap(blob);
  } catch (error) {
    // WebKit can't read a Blob in a worker with an opaque origin (the embeddable viewer's, in a sandboxed frame), but its
    // ImageDecoder takes the bytes themselves.
    const decoded = await decodeBytes(bytes, MIME[kind]).catch(() => null);
    if (decoded) return decoded;
    // HEIC: the browser's own decoder where it has one (Safari), else libheif, a lazily loaded chunk that is not fetched until a browser needs it.
    if (kind === 'heic') return (await import('./heicDecode.ts')).decodeHeicBitmap(bytes);
    throw error;
  }
}

/** A picture's first frame decoded by the browser's ImageDecoder (WebCodecs), straight from its bytes; null where there is none. */
async function decodeBytes(bytes: Uint8Array, type: string): Promise<ImageBitmap | null> {
  const Decoder = (globalThis as { ImageDecoder?: new (init: { data: Uint8Array; type: string }) => { decode(): Promise<{ image: VideoFrame }>; close(): void } }).ImageDecoder;
  if (!Decoder) return null;
  const decoder = new Decoder({ data: bytes, type });
  try {
    const { image } = await decoder.decode();
    try {
      return await createImageBitmap(image);
    } finally {
      image.close();
    }
  } finally {
    decoder.close();
  }
}

/** JPEG has no transparency: what shows through is white. A GIF is written from the pixels, as a still picture of at most 256 colours. */
export async function encodeCanvas(canvas: Canvas2D['canvas'], type: OutputType, quality = 0.92): Promise<Uint8Array> {
  if (type === 'gif') {
    const context = canvas.getContext('2d') as Canvas2D['context'] | null;
    if (!context) throw new Error('no 2D canvas');
    return encodeGif({ width: canvas.width, height: canvas.height, frames: [{ rgba: context.getImageData(0, 0, canvas.width, canvas.height).data, delay: 0 }] });
  }
  let source = canvas;
  if (type === 'jpeg') {
    const flat = makeCanvas(canvas.width, canvas.height);
    flat.context.fillStyle = '#fff';
    flat.context.fillRect(0, 0, canvas.width, canvas.height);
    flat.context.drawImage(canvas as CanvasImageSource, 0, 0);
    source = flat.canvas;
  }
  const options = { type: MIME[type], quality };
  const blob = 'convertToBlob' in source ? await source.convertToBlob(options) : await new Promise<Blob | null>((resolve) => (source as HTMLCanvasElement).toBlob(resolve, options.type, options.quality));
  if (!blob) throw new Error(`this browser can't save ${type} pictures`);
  try {
    return new Uint8Array(await blob.arrayBuffer());
  } catch (error) {
    // WebKit can't read a Blob in a worker with an opaque origin (the embeddable viewer's, in a sandboxed frame): a PNG is written
    // from the pixels instead. A JPEG or WebP has no such way, and is refused as before.
    if (type !== 'png') throw error;
    const context = (source as OffscreenCanvas).getContext('2d') as OffscreenCanvasRenderingContext2D | null;
    if (!context) throw error;
    return encodePng(context.getImageData(0, 0, source.width, source.height).data, source.width, source.height);
  }
}

/** A picture file as another type (or the same bytes, when it already is that type). */
export async function transcode(bytes: Uint8Array, to: OutputType, quality = 0.92): Promise<Uint8Array> {
  const image = sniffImage(bytes);
  if (image?.type === to) return bytes;
  const bitmap = await decodeImage(bytes, image?.type);
  const { canvas, context } = makeCanvas(bitmap.width, bitmap.height);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return encodeCanvas(canvas, to, quality);
}

/** The quality a HEIC photo is kept at when it is turned into a JPEG: a little higher than usual, as it is a second lossy pass. */
export const HEIC_JPEG_QUALITY = 0.95;

/** The longest side an SVG is drawn at: a canvas much bigger fails, or takes all the memory there is. */
const SVG_LARGEST_SIDE = 8192;

/** A picture as a file the document can hold: HEIC as a JPEG (a photo, so no PNG that would be many times the size), BMP (as a PNG) and SVG (drawn at its own size, small ones enlarged up to four times, huge ones reduced to fit a canvas). */
export async function toPng(name: string, bytes: Uint8Array): Promise<{ name: string; bytes: Uint8Array }> {
  const image = sniffImage(bytes);
  const stem = name.replace(/\.[^.]*$/, '');
  if (image?.type === 'heic') {
    // Where a JPEG can't be written (WebKit, a worker with an opaque origin: see encodeCanvas), a PNG is.
    const jpeg = await transcode(bytes, 'jpeg', HEIC_JPEG_QUALITY).catch(() => null);
    return jpeg ? { name: `${stem}.jpg`, bytes: jpeg } : { name: `${stem}.png`, bytes: await transcode(bytes, 'png') };
  }
  // Under the extension it is, whatever it was called: a PNG named "Photo.pdf" is "Photo.png".
  if (image && (image.type === 'png' || image.type === 'jpeg' || image.type === 'webp' || image.type === 'gif')) return { name: pictureFileName(name, image.type), bytes };
  if (image) return { name: `${stem}.png`, bytes: await transcode(bytes, 'png') };
  // Not a raster type we know: SVG is drawn by an <img>, which is the one thing that renders it everywhere.
  const text = new TextDecoder().decode(bytes.subarray(0, 2048));
  if (!/<svg[\s>]/i.test(text)) throw new Error('unknown picture type');
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // An SVG without a size draws at 300x150; give one that has a viewBox a workable size.
    const width = img.naturalWidth || 512;
    const height = img.naturalHeight || 512;
    const scale = Math.min(Math.max(1, Math.min(4, 1024 / Math.max(width, height))), SVG_LARGEST_SIDE / Math.max(width, height));
    const { canvas, context } = makeCanvas(width * scale, height * scale);
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { name: `${stem}.png`, bytes: await encodeCanvas(canvas, 'png') };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type { ImageData };
