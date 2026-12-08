// Animated GIFs for the GIF specs: a three-colour spinner, opening it, and reading frames back as the browser does and on screen.

import type { Page } from '@playwright/test';
import { encodeGif } from '../../client/src/formats/gif.ts';
import type { App } from '../fixtures';
import { importFile, pictureBox, pngPixels, type Rgba } from './helpers';

export const W = 30;
export const H = 20;
export const COLORS: Rgba[] = [
  [255, 0, 0, 255],
  [0, 200, 0, 255],
  [0, 0, 255, 255],
];

/** Red, green and blue, each 30 × 20 with a white pixel at the top left, `delay` hundredths of a second each, for ever. */
export function spinner(delay: number): Buffer {
  const frames = COLORS.map((color) => {
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < rgba.length; i += 4) rgba.set(color, i);
    rgba.set([255, 255, 255, 255], 0);
    return { rgba, delay };
  });
  return Buffer.from(encodeGif({ width: W, height: H, loops: 0, frames }));
}

export async function openGif(app: App, gif: Buffer, name = 'spin.gif'): Promise<void> {
  await app.blank();
  await importFile(app, { name, mimeType: 'image/gif', buffer: gif });
  await app.menubar.getByRole('menuitem', { name: 'Picture' }).waitFor();
  await app.page.waitForFunction(() => (window as unknown as { pages: unknown[] }).pages.length === 1);
}

/** Each frame of a GIF as Chromium's own decoder reads it: its size, time and the colour at a point. */
export async function browserFrames(page: Page, gif: Buffer, at: [number, number]): Promise<{ width: number; height: number; ms: number; color: number[] }[]> {
  return page.evaluate(
    async ({ bytes, at }) => {
      type Frame = { displayWidth: number; displayHeight: number; duration: number | null; close(): void };
      type Decoder = { tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } }; decode(o: { frameIndex: number }): Promise<{ image: Frame }>; close(): void };
      const Ctor = (globalThis as unknown as { ImageDecoder: new (init: { data: Uint8Array; type: string }) => Decoder }).ImageDecoder;
      const decoder = new Ctor({ data: new Uint8Array(bytes), type: 'image/gif' });
      await decoder.tracks.ready;
      const out = [];
      for (let i = 0; i < decoder.tracks.selectedTrack.frameCount; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image as unknown as CanvasImageSource, 0, 0);
        out.push({ width: image.displayWidth, height: image.displayHeight, ms: (image.duration ?? 0) / 1000, color: [...ctx.getImageData(at[0], at[1], 1, 1).data] });
        image.close();
      }
      decoder.close();
      return out;
    },
    { bytes: [...gif], at },
  );
}

/** The colour on screen at the middle of the picture. */
export async function colorOnScreen(page: Page): Promise<number[]> {
  const box = await pictureBox(page);
  const shot = pngPixels(await page.screenshot({ clip: { x: box.x + box.width / 2 - 2, y: box.y + box.height / 2 - 2, width: 4, height: 4 } }));
  return [...shot.data.subarray(0, 3)];
}

export const nearest = (color: number[]): number => {
  let best = 0;
  COLORS.forEach((c, i) => {
    const d = (k: Rgba) => Math.abs(k[0] - color[0]) + Math.abs(k[1] - color[1]) + Math.abs(k[2] - color[2]);
    if (d(c) < d(COLORS[best])) best = i;
  });
  return best;
};

/** The frames seen on screen over a while. */
export async function framesSeen(page: Page, ms: number): Promise<Set<number>> {
  const seen = new Set<number>();
  for (const end = Date.now() + ms; Date.now() < end; ) seen.add(nearest(await colorOnScreen(page)));
  return seen;
}
