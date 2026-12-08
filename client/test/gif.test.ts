// GIF reading and writing (src/formats/gif.ts): files made elsewhere read as their viewers show them, and what is written reads
// back as the same frames (the browsers' own reading of it is checked in e2e/pictures/gif.spec.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeGif, encodeGif, gifFrameCount, isGif, lzwDecode, lzwEncode, medianCut } from '../src/formats/gif.ts';
import type { GifFrame } from '../src/formats/gif.ts';
import { sniffImage } from '../src/formats/images.ts';

const fromBase64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, 'base64'));

/** The 1 × 1 see-through GIF the web has used as a spacer for decades. */
const SPACER = fromBase64('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7');

/** A whole frame of one colour (`null` for see-through). */
function solid(width: number, height: number, color: [number, number, number] | null, delay = 10): GifFrame {
  const rgba = new Uint8ClampedArray(width * height * 4);
  if (color) for (let i = 0; i < rgba.length; i += 4) rgba.set([...color, 255], i);
  return { rgba, delay };
}

const pixel = (frame: GifFrame, width: number, x: number, y: number): number[] => [...frame.rgba.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];

test('a GIF made elsewhere reads as its viewers show it', () => {
  assert.ok(isGif(SPACER));
  const gif = decodeGif(SPACER);
  assert.equal(gif.width, 1);
  assert.equal(gif.height, 1);
  assert.equal(gif.frames.length, 1);
  assert.deepEqual(pixel(gif.frames[0], 1, 0, 0), [0, 0, 0, 0]);
  assert.equal(gif.loops, undefined);
});

test('LZW data reads back as what was written, across table resets', () => {
  // Noise fills the table (4096 codes) many times over; long runs make long strings.
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) & 0xff;
  for (const minCodeSize of [2, 4, 8]) {
    const max = 1 << minCodeSize;
    const indexes = new Uint8Array(60_000);
    for (let i = 0; i < indexes.length; i++) indexes[i] = i % 5000 < 2500 ? random() % max : (i >> 6) % max;
    assert.deepEqual(lzwDecode(lzwEncode(indexes, minCodeSize), minCodeSize, indexes.length), indexes, `min code size ${minCodeSize}`);
  }
  assert.deepEqual(lzwDecode(lzwEncode(new Uint8Array([3]), 2), 2, 1), new Uint8Array([3]));
});

test('a still picture of few colours is written and read back exactly', () => {
  const width = 7;
  const height = 5;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(x === 3 ? [0, 0, 0, 0] : [x * 30, y * 40, 200, 255], (y * width + x) * 4);
  const bytes = encodeGif({ width, height, frames: [{ rgba, delay: 0 }] });
  assert.equal(sniffImage(bytes)?.type, 'gif');
  assert.equal(sniffImage(bytes)?.width, width);
  const back = decodeGif(bytes);
  assert.equal(back.frames.length, 1);
  assert.deepEqual([...back.frames[0].rgba], [...rgba]);
  assert.equal(back.loops, undefined);
});

test('an animation keeps its frames, times and loops, a frame that repeats the one before included', () => {
  const width = 4;
  const height = 3;
  const red = solid(width, height, [255, 0, 0], 20);
  const blue = solid(width, height, [0, 0, 255], 30);
  // A green dot on blue: only that changes, so it is written as a one-pixel box.
  const dot = solid(width, height, [0, 0, 255], 40);
  dot.rgba.set([0, 255, 0, 255], (1 * width + 2) * 4);
  const bytes = encodeGif({ width, height, loops: 0, frames: [red, blue, { ...blue, delay: 5 }, dot] });
  assert.equal(gifFrameCount(bytes), 4);
  const back = decodeGif(bytes);
  assert.equal(back.loops, 0);
  assert.deepEqual(
    back.frames.map((f) => f.delay),
    [20, 30, 5, 40],
  );
  assert.deepEqual([...back.frames[0].rgba], [...red.rgba]);
  assert.deepEqual([...back.frames[1].rgba], [...blue.rgba]);
  assert.deepEqual([...back.frames[2].rgba], [...blue.rgba]);
  assert.deepEqual([...back.frames[3].rgba], [...dot.rgba]);
});

test('a frame with a hole where the one before was solid shows the hole', () => {
  const width = 3;
  const height = 3;
  const full = solid(width, height, [10, 20, 30]);
  const holed = solid(width, height, [10, 20, 30]);
  holed.rgba.set([0, 0, 0, 0], (1 * width + 1) * 4);
  const back = decodeGif(encodeGif({ width, height, loops: 2, frames: [full, holed, full] }));
  assert.equal(back.loops, 2);
  assert.deepEqual([...back.frames[0].rgba], [...full.rgba]);
  assert.deepEqual([...back.frames[1].rgba], [...holed.rgba]);
  assert.deepEqual([...back.frames[2].rgba], [...full.rgba]);
});

test('half-covered pixels are see-through or solid', () => {
  const rgba = new Uint8ClampedArray([255, 0, 0, 200, 0, 255, 0, 60]);
  const back = decodeGif(encodeGif({ width: 2, height: 1, frames: [{ rgba, delay: 0 }] }));
  assert.deepEqual([...back.frames[0].rgba], [255, 0, 0, 255, 0, 0, 0, 0]);
});

test('a picture of more colours than a GIF holds is brought down to 256, close to the original', () => {
  const width = 64;
  const height = 64;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set([x * 4, y * 4, (x + y) * 2, 255], (y * width + x) * 4);
  const back = decodeGif(encodeGif({ width, height, frames: [{ rgba, delay: 0 }] })).frames[0].rgba;
  const colours = new Set<number>();
  let worst = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    colours.add((back[i] << 16) | (back[i + 1] << 8) | back[i + 2]);
    worst = Math.max(worst, Math.abs(back[i] - rgba[i]), Math.abs(back[i + 1] - rgba[i + 1]), Math.abs(back[i + 2] - rgba[i + 2]));
    assert.equal(back[i + 3], 255);
  }
  assert.ok(colours.size <= 256, `${colours.size} colours`);
  assert.ok(worst <= 24, `off by up to ${worst}`);
});

test('median cut gives no more colours than asked, and the only one when there is one', () => {
  const counts = new Map<number, number>();
  for (let i = 0; i < 1000; i++) counts.set(i * 16_000, 1 + (i % 7));
  assert.equal(medianCut(counts, 255).length, 255);
  assert.deepEqual(medianCut(new Map([[0x123456, 9]]), 16), [0x123456]);
});

test('reading composes frames by their disposal: a box restored to the picture before it', () => {
  // Frame 1: 2 × 1 red. Frame 2 (disposal 3, restore): its left pixel green. Frame 3: nothing drawn (see-through) over the restored red.
  const bytes = new Uint8Array([
    ...[0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 2, 0, 1, 0, 0x80, 0, 0],
    ...[255, 0, 0, 0, 255, 0],
    // Image 1: whole picture, both index 0.
    ...[0x2c, 0, 0, 0, 0, 2, 0, 1, 0, 0],
    ...lzwBlock([0, 0]),
    // GCE: disposal 3, no transparency. Image 2: left pixel, index 1.
    ...[0x21, 0xf9, 4, 3 << 2, 0, 0, 0, 0],
    ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0],
    ...lzwBlock([1]),
    // GCE: index 1 see-through. Image 3: left pixel, see-through.
    ...[0x21, 0xf9, 4, 1, 0, 0, 1, 0],
    ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0],
    ...lzwBlock([1]),
    0x3b,
  ]);
  const gif = decodeGif(bytes);
  assert.equal(gif.frames.length, 3);
  assert.deepEqual([...gif.frames[0].rgba], [255, 0, 0, 255, 255, 0, 0, 255]);
  assert.deepEqual([...gif.frames[1].rgba], [0, 255, 0, 255, 255, 0, 0, 255]);
  assert.deepEqual([...gif.frames[2].rgba], [255, 0, 0, 255, 255, 0, 0, 255]);
});

test('a damaged GIF gives the frames that could be read, and a cap on memory stops early', () => {
  const width = 2;
  const height = 2;
  const bytes = encodeGif({ width, height, loops: 0, frames: [solid(width, height, [1, 2, 3]), solid(width, height, [4, 5, 6]), solid(width, height, [7, 8, 9])] });
  assert.equal(decodeGif(bytes.subarray(0, bytes.length - 20)).frames.length >= 1, true);
  assert.equal(decodeGif(bytes, { maxBytes: width * height * 4 * 2 }).frames.length, 2);
  assert.throws(() => decodeGif(new Uint8Array([1, 2, 3])));
});

/** Indexes as an image's LZW data: the minimum code size (2), the sub-blocks, the terminator. */
function lzwBlock(indexes: number[]): number[] {
  const data = lzwEncode(new Uint8Array(indexes), 2);
  return [2, data.length, ...data, 0];
}

test('damaged GIFs never hang, and throw nothing but an Error', () => {
  const width = 9;
  const height = 7;
  const frames = [0, 1, 2].map((n) => {
    const frame = solid(width, height, [n * 80, 40, 200 - n * 60]);
    frame.rgba.set([0, 0, 0, 0], (n * width + n) * 4);
    return frame;
  });
  const good = encodeGif({ width, height, loops: 0, frames });
  let seed = 11;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let i = 0; i < 2000; i++) {
    const bytes = good.slice(0, 6 + random(good.length));
    for (let k = random(4); k > 0; k--) bytes[6 + random(bytes.length - 6 || 1)] = random(256);
    try {
      decodeGif(bytes);
    } catch (error) {
      assert.ok(error instanceof Error, `input ${i}: ${String(error)}`);
    }
  }
});
