// GIF files, read into frames of pixels and written from them, by hand (no browser codec writes a GIF,
// and the browsers' readers give only the first frame, or every frame only where there is an ImageDecoder).
//
// Reading composes each frame onto the picture as a viewer shows it (disposal, transparency, interlacing),
// so every frame comes out as the whole picture. Writing does the reverse: each frame is written as the
// smallest box that changed since the one before, with the pixels that stayed the same see-through, and a
// palette of its own (the colours it has, when there are no more than a GIF can hold, else the nearest 255
// found by median cut). A GIF has only see-through or solid pixels: anything less than half covered is
// see-through.

/** One frame: the whole picture as shown at that moment, and how long it stays. */
export interface GifFrame {
  /** RGBA, `width * height * 4` bytes, not premultiplied (a see-through pixel is 0, 0, 0, 0). */
  rgba: Uint8ClampedArray;
  /** Hundredths of a second, as the file says (0 means "as fast as the viewer allows"). */
  delay: number;
}

export interface Gif {
  width: number;
  height: number;
  frames: GifFrame[];
  /**
   * How often the animation repeats: undefined plays it once (the file has no loop block), 0 repeats it
   * forever, n plays it n more times.
   */
  loops?: number;
}

/** Whether these bytes are a GIF. */
export const isGif = (bytes: Uint8Array): boolean => bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61;

const u16 = (bytes: Uint8Array, at: number): number => bytes[at] | (bytes[at + 1] << 8);

interface Header {
  width: number;
  height: number;
  /** Where the blocks after the header and the global colour table start. */
  start: number;
  global: Uint8Array | null;
}

function header(bytes: Uint8Array): Header {
  if (!isGif(bytes) || bytes.length < 13) throw new Error('not a GIF');
  const width = u16(bytes, 6);
  const height = u16(bytes, 8);
  const packed = bytes[10];
  let at = 13;
  let global: Uint8Array | null = null;
  if (packed & 0x80) {
    const size = 3 * (2 << (packed & 7));
    global = bytes.subarray(at, at + size);
    at += size;
  }
  return { width, height, start: at, global };
}

/** Skips a run of data sub-blocks, giving where the one after the terminator starts. */
function skipBlocks(bytes: Uint8Array, at: number): number {
  while (at < bytes.length) {
    const size = bytes[at++];
    if (!size) break;
    at += size;
  }
  return at;
}

/** The number of frames a GIF has, without decoding them. */
export function gifFrameCount(bytes: Uint8Array): number {
  const { start } = header(bytes);
  let at = start;
  let count = 0;
  while (at < bytes.length) {
    const block = bytes[at++];
    if (block === 0x21) at = skipBlocks(bytes, at + 1);
    else if (block === 0x2c) {
      const packed = bytes[at + 8];
      at += 9;
      if (packed & 0x80) at += 3 * (2 << (packed & 7));
      at = skipBlocks(bytes, at + 1);
      count++;
    } else break;
  }
  return count;
}

/** The most pixels a GIF read here may have (a frame of it is four bytes a pixel). */
const MAX_PIXELS = 64 * 1024 * 1024;

export interface DecodeOptions {
  /** The most bytes of frames to make (`width * height * 4` each): past it, reading stops with the frames it has. */
  maxBytes?: number;
}

/** How long a GIF frame shows, ms: as browsers do, a time of 10 ms or less (often 0, "as fast as you can") is 100 ms. */
export const gifFrameTime = (delay: number): number => (delay * 10 <= 10 ? 100 : delay * 10);

/** A GIF's frames, each the whole picture as shown. A damaged file gives the frames that could be read (at least one, or it throws). */
export function decodeGif(bytes: Uint8Array, options: DecodeOptions = {}): Gif {
  const { width, height, start, global } = header(bytes);
  if (!width || !height) throw new Error('a GIF with no size');
  // A size past any real picture's is a damaged header: refused before a canvas that big is made.
  if (width * height > MAX_PIXELS) throw new Error('a GIF too big to read');
  const frameBytes = width * height * 4;
  const maxFrames = Math.max(1, Math.floor((options.maxBytes ?? Infinity) / frameBytes));
  const canvas = new Uint8ClampedArray(frameBytes);
  const frames: GifFrame[] = [];
  let loops: number | undefined;
  // What the next image's Graphic Control Extension said.
  let disposal = 0;
  let delay = 0;
  let transparent = -1;
  let at = start;
  while (at < bytes.length && frames.length < maxFrames) {
    const block = bytes[at++];
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = bytes[at++];
      if (label === 0xf9 && bytes[at] >= 4) {
        const packed = bytes[at + 1];
        disposal = (packed >> 2) & 7;
        delay = u16(bytes, at + 2);
        transparent = packed & 1 ? bytes[at + 4] : -1;
      } else if (label === 0xff && bytes[at] === 11) {
        const id = String.fromCharCode(...bytes.subarray(at + 1, at + 12));
        const sub = at + 12;
        if ((id === 'NETSCAPE2.0' || id === 'ANIMEXTS1.0') && bytes[sub] >= 3 && bytes[sub + 1] === 1) loops = u16(bytes, sub + 2);
      }
      at = skipBlocks(bytes, at);
      continue;
    }
    if (block !== 0x2c) break;
    if (at + 9 > bytes.length) break;
    const left = u16(bytes, at);
    const top = u16(bytes, at + 2);
    const w = u16(bytes, at + 4);
    const h = u16(bytes, at + 6);
    const packed = bytes[at + 8];
    at += 9;
    let palette = global;
    if (packed & 0x80) {
      const size = 3 * (2 << (packed & 7));
      palette = bytes.subarray(at, at + size);
      at += size;
    }
    const minCodeSize = bytes[at++];
    // The image data, gathered from its sub-blocks.
    const end = skipBlocks(bytes, at);
    const data = new Uint8Array(end - at);
    let length = 0;
    for (let p = at; p < end; ) {
      const size = bytes[p++];
      if (!size) break;
      data.set(bytes.subarray(p, Math.min(p + size, bytes.length)), length);
      length += size;
      p += size;
    }
    at = end;
    if (minCodeSize < 1 || minCodeSize > 11) break;
    const indexes = lzwDecode(data.subarray(0, length), minCodeSize, w * h);
    const saved = disposal === 3 ? canvas.slice() : null;
    const rows = packed & 0x40 ? interlacedRows(h) : null;
    if (palette) {
      for (let row = 0; row < h; row++) {
        const y = top + (rows ? rows[row] : row);
        if (y >= height) continue;
        for (let x = 0; x < w; x++) {
          const px = left + x;
          if (px >= width) break;
          const index = indexes[row * w + x];
          if (index === transparent || index * 3 + 2 >= palette.length) continue;
          const o = (y * width + px) * 4;
          canvas[o] = palette[index * 3];
          canvas[o + 1] = palette[index * 3 + 1];
          canvas[o + 2] = palette[index * 3 + 2];
          canvas[o + 3] = 255;
        }
      }
    }
    frames.push({ rgba: canvas.slice(), delay });
    // What is left for the next frame to be drawn over: the frame as it is, the box cleared, or the picture as it was before it.
    if (disposal === 2) {
      for (let y = top; y < Math.min(top + h, height); y++) canvas.fill(0, (y * width + left) * 4, (y * width + Math.min(left + w, width)) * 4);
    } else if (saved) canvas.set(saved);
    disposal = 0;
    delay = 0;
    transparent = -1;
  }
  if (!frames.length) throw new Error('a GIF with no pictures');
  return { width, height, frames, ...(loops !== undefined && frames.length > 1 && { loops }) };
}

/** Which picture row each stored row of an interlaced image is: every 8th from 0, every 8th from 4, every 4th from 2, every 2nd from 1. */
function interlacedRows(height: number): Int32Array {
  const rows = new Int32Array(height);
  let i = 0;
  for (const [first, step] of [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ])
    for (let y = first; y < height; y += step) rows[i++] = y;
  return rows;
}

/** The colour indexes an image's LZW data stands for; what a damaged stream leaves out is index 0. */
export function lzwDecode(data: Uint8Array, minCodeSize: number, count: number): Uint8Array {
  const out = new Uint8Array(count);
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const first = new Uint8Array(4096);
  const length = new Uint16Array(4096);
  for (let i = 0; i < clear; i++) {
    prefix[i] = -1;
    suffix[i] = i;
    first[i] = i;
    length[i] = 1;
  }
  let size = minCodeSize + 1;
  let next = eoi + 1;
  let prev = -1;
  let bits = 0;
  let acc = 0;
  let pos = 0;
  let o = 0;
  // Writes the string a code stands for at `o`, from its end back along its prefixes.
  const write = (code: number): void => {
    const len = length[code];
    let c = code;
    for (let i = len - 1; i >= 0; i--) {
      if (o + i < count) out[o + i] = suffix[c];
      c = prefix[c];
    }
    o += len;
  };
  while (o < count) {
    while (bits < size) {
      if (pos >= data.length) return out;
      acc |= data[pos++] << bits;
      bits += 8;
    }
    const code = acc & ((1 << size) - 1);
    acc >>>= size;
    bits -= size;
    if (code === clear) {
      size = minCodeSize + 1;
      next = eoi + 1;
      prev = -1;
      continue;
    }
    if (code === eoi) break;
    if (prev === -1) {
      if (code >= clear) break;
      write(code);
      prev = code;
      continue;
    }
    let firstByte: number;
    if (code < next && code !== clear && code !== eoi) {
      write(code);
      firstByte = first[code];
    } else if (code === next) {
      write(prev);
      firstByte = first[prev];
      if (o < count) out[o] = firstByte;
      o++;
    } else break;
    if (next < 4096) {
      prefix[next] = prev;
      suffix[next] = firstByte;
      first[next] = first[prev];
      length[next] = length[prev] + 1;
      next++;
      if (next === 1 << size && size < 12) size++;
    }
    prev = code;
  }
  return out;
}

// --- Writing ----------------------------------------------------------------------------------------

/** A pixel as a number: its colour (0xRRGGBB), or -1 for see-through. */
const CLEAR = -1;

function keys(rgba: Uint8ClampedArray | Uint8Array): Int32Array {
  const out = new Int32Array(rgba.length >> 2);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = rgba[p + 3] < 128 ? CLEAR : (rgba[p] << 16) | (rgba[p + 1] << 8) | rgba[p + 2];
  return out;
}

class ByteWriter {
  private buffer = new Uint8Array(1 << 16);
  length = 0;

  private room(n: number): void {
    if (this.length + n <= this.buffer.length) return;
    let size = this.buffer.length * 2;
    while (size < this.length + n) size *= 2;
    const grown = new Uint8Array(size);
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
  }

  byte(b: number): void {
    this.room(1);
    this.buffer[this.length++] = b;
  }

  u16(v: number): void {
    this.byte(v & 0xff);
    this.byte((v >> 8) & 0xff);
  }

  bytes(b: ArrayLike<number>): void {
    this.room(b.length);
    this.buffer.set(b, this.length);
    this.length += b.length;
  }

  ascii(s: string): void {
    for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i));
  }

  /** Data in sub-blocks of up to 255 bytes, then the terminator. */
  blocks(data: Uint8Array): void {
    for (let at = 0; at < data.length; at += 255) {
      const chunk = data.subarray(at, at + 255);
      this.byte(chunk.length);
      this.bytes(chunk);
    }
    this.byte(0);
  }

  done(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

/**
 * Frames written as a GIF. Each frame's `rgba` is the whole picture (`width * height * 4`). A frame the same as the one before
 * is kept (the person may have copied it to change it later, or to hold the picture longer), written as a single unchanged pixel.
 */
export function encodeGif(input: Gif): Uint8Array {
  const { width, height } = input;
  if (!input.frames.length) throw new Error('a GIF needs a picture');
  const frames = input.frames;
  const out = new ByteWriter();
  out.ascii('GIF89a');
  out.u16(width);
  out.u16(height);
  // No global colour table: every frame has its own.
  out.byte(0x70);
  out.byte(0);
  out.byte(0);
  if (frames.length > 1 && input.loops !== undefined) {
    out.byte(0x21);
    out.byte(0xff);
    out.byte(11);
    out.ascii('NETSCAPE2.0');
    out.bytes([3, 1, input.loops & 0xff, (input.loops >> 8) & 0xff, 0]);
  }
  // What the viewer shows before each frame is drawn.
  let shown = new Int32Array(width * height).fill(CLEAR);
  // The frames as colours, made for this frame and the next only, so a long animation is not held twice over.
  let next: Int32Array | undefined = keys(frames[0].rgba);
  for (let i = 0; i < frames.length; i++) {
    const target: Int32Array = next!;
    next = i + 1 < frames.length ? keys(frames[i + 1].rgba) : undefined;
    // Drawing never makes a pixel see-through again, so when the next frame has a hole where this one is solid, this one is
    // written whole and cleared after it is shown (disposal 2); otherwise it stays for the next to be drawn over (disposal 1).
    let clears = false;
    if (next) {
      for (let k = 0; k < next.length; k++) {
        if (next[k] === CLEAR && target[k] !== CLEAR) {
          clears = true;
          break;
        }
      }
    }
    // The box to write: the whole picture when it is cleared after, else what changed.
    let x0 = 0;
    let y0 = 0;
    let x1 = width - 1;
    let y1 = height - 1;
    if (!clears) {
      x0 = width;
      y0 = height;
      x1 = -1;
      y1 = -1;
      for (let y = 0; y < height; y++) {
        for (let x = 0, k = y * width; x < width; x++, k++) {
          if (target[k] === shown[k]) continue;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          y1 = y;
        }
      }
      // Nothing changed (the same picture as the frame before, or a first frame all see-through): one see-through pixel.
      if (x1 < 0) x0 = x1 = y0 = y1 = 0;
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    // The colours to write; a pixel that is see-through, or already shows what it should, is written as the see-through index.
    const counts = new Map<number, number>();
    let keeps = false;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0, k = y * width + x0; x <= x1; x++, k++) {
        const c = target[k];
        if (c === CLEAR || c === shown[k]) keeps = true;
        else counts.set(c, (counts.get(c) ?? 0) + 1);
      }
    }
    const room = keeps ? 255 : 256;
    const palette = counts.size <= room ? [...counts.keys()] : medianCut(counts, room);
    const lookup = paletteLookup(palette, counts);
    const transparentIndex = keeps ? palette.length : -1;
    const size = Math.max(2, 1 << Math.ceil(Math.log2(Math.max(2, palette.length + (keeps ? 1 : 0)))));
    const indexes = new Uint8Array(w * h);
    const after = shown.slice();
    for (let y = y0, o = 0; y <= y1; y++) {
      for (let x = x0, k = y * width + x0; x <= x1; x++, k++, o++) {
        const c = target[k];
        if (c === CLEAR || c === shown[k]) indexes[o] = transparentIndex;
        else {
          const index = lookup.get(c)!;
          indexes[o] = index;
          after[k] = palette[index];
        }
      }
    }
    // Graphic Control Extension: disposal, see-through index, time.
    out.byte(0x21);
    out.byte(0xf9);
    out.byte(4);
    out.byte(((clears ? 2 : 1) << 2) | (keeps ? 1 : 0));
    out.u16(Math.min(0xffff, Math.max(0, Math.round(frames[i].delay))));
    out.byte(keeps ? transparentIndex : 0);
    out.byte(0);
    // Image descriptor, with its own colour table.
    out.byte(0x2c);
    out.u16(x0);
    out.u16(y0);
    out.u16(w);
    out.u16(h);
    const bits = Math.log2(size);
    out.byte(0x80 | (bits - 1));
    const table = new Uint8Array(size * 3);
    palette.forEach((c, j) => table.set([(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff], j * 3));
    out.bytes(table);
    const minCodeSize = Math.max(2, bits);
    out.byte(minCodeSize);
    out.blocks(lzwEncode(indexes, minCodeSize));
    shown = clears ? new Int32Array(width * height).fill(CLEAR) : after;
  }
  out.byte(0x3b);
  return out.done();
}

/** Each colour's index in `palette`: its own where it is there, else the nearest (found once for each small cube of colours). */
function paletteLookup(palette: number[], counts: Map<number, number>): Map<number, number> {
  const lookup = new Map<number, number>();
  palette.forEach((c, i) => lookup.set(c, i));
  const near = new Map<number, number>();
  for (const c of counts.keys()) {
    if (lookup.has(c)) continue;
    const cube = ((c >> 9) & 0x7c00) | ((c >> 6) & 0x3e0) | ((c >> 3) & 0x1f);
    let best = near.get(cube);
    if (best === undefined) {
      best = nearest(palette, c);
      near.set(cube, best);
    }
    lookup.set(c, best);
  }
  return lookup;
}

function nearest(palette: number[], c: number): number {
  const r = (c >> 16) & 0xff;
  const g = (c >> 8) & 0xff;
  const b = c & 0xff;
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const p = palette[i];
    const dr = ((p >> 16) & 0xff) - r;
    const dg = ((p >> 8) & 0xff) - g;
    const db = (p & 0xff) - b;
    // Weighted a little as the eye sees (green most, blue least).
    const distance = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
      if (!distance) break;
    }
  }
  return best;
}

/** At most `size` colours standing for those counted: the colour cube split at the median of its widest side, box by box, each box's average. */
export function medianCut(counts: Map<number, number>, size: number): number[] {
  type Box = { colors: number[]; weight: number; shift: number; spread: number };
  const channel = (c: number, shift: number): number => (c >> shift) & 0xff;
  const makeBox = (colors: number[]): Box => {
    let weight = 0;
    const lo = [255, 255, 255];
    const hi = [0, 0, 0];
    for (const c of colors) {
      weight += counts.get(c)!;
      for (let k = 0; k < 3; k++) {
        const v = channel(c, 16 - 8 * k);
        if (v < lo[k]) lo[k] = v;
        if (v > hi[k]) hi[k] = v;
      }
    }
    let k = 0;
    for (let j = 1; j < 3; j++) if (hi[j] - lo[j] > hi[k] - lo[k]) k = j;
    return { colors, weight, shift: 16 - 8 * k, spread: hi[k] - lo[k] };
  };
  const boxes: Box[] = [makeBox([...counts.keys()])];
  while (boxes.length < size) {
    // Split the box whose colours spread furthest, weighted by how many pixels it has.
    let pick = -1;
    let pickScore = 0;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.colors.length < 2) continue;
      const score = box.spread * Math.sqrt(box.weight);
      if (score > pickScore) {
        pickScore = score;
        pick = i;
      }
    }
    if (pick < 0) break;
    const box = boxes[pick];
    box.colors.sort((a, b) => channel(a, box.shift) - channel(b, box.shift));
    const half = box.weight / 2;
    let sum = 0;
    let cut = 1;
    for (let i = 0; i < box.colors.length - 1; i++) {
      sum += counts.get(box.colors[i])!;
      cut = i + 1;
      if (sum >= half) break;
    }
    boxes.splice(pick, 1, makeBox(box.colors.slice(0, cut)), makeBox(box.colors.slice(cut)));
  }
  return boxes.map((box) => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const c of box.colors) {
      const n = counts.get(c)!;
      r += ((c >> 16) & 0xff) * n;
      g += ((c >> 8) & 0xff) * n;
      b += (c & 0xff) * n;
    }
    const w = Math.max(1, box.weight);
    return (Math.round(r / w) << 16) | (Math.round(g / w) << 8) | Math.round(b / w);
  });
}

/**
 * The encoder's table, kept between calls: a code for each (prefix code, next index) pair, valid only when stamped with the
 * generation of the table being built (so starting a new one is a step of the count, not clearing 2 MB).
 */
let table: { codes: Int16Array; stamps: Uint16Array } | null = null;
let generation = 0;

function nextGeneration(): number {
  if (++generation === 0x10000) {
    table!.stamps.fill(0);
    generation = 1;
  }
  return generation;
}

/** Colour indexes as GIF LZW data (variable-width codes, a clear code first and whenever the table fills). */
export function lzwEncode(indexes: Uint8Array, minCodeSize: number): Uint8Array {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const out = new ByteWriter();
  let acc = 0;
  let bits = 0;
  let size = minCodeSize + 1;
  const emit = (code: number): void => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) {
      out.byte(acc & 0xff);
      acc >>>= 8;
      bits -= 8;
    }
  };
  const { codes, stamps } = (table ??= { codes: new Int16Array(4096 * 256), stamps: new Uint16Array(4096 * 256) });
  let stamp = nextGeneration();
  let next = eoi + 1;
  emit(clear);
  if (!indexes.length) {
    emit(eoi);
    if (bits > 0) out.byte(acc & 0xff);
    return out.done();
  }
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i++) {
    const k = indexes[i];
    const key = prefix * 256 + k;
    if (stamps[key] === stamp) {
      prefix = codes[key];
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      codes[key] = next;
      stamps[key] = stamp;
      // The decoder grows its codes one step behind: once the code just added doesn't fit, the next is written wider.
      if (next === 1 << size && size < 12) size++;
      next++;
    } else {
      emit(clear);
      size = minCodeSize + 1;
      next = eoi + 1;
      stamp = nextGeneration();
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) out.byte(acc & 0xff);
  return out.done();
}
