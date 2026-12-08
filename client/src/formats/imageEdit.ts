// Changing a picture: quarter turns, flips, crop, resize and colour adjustments, done with the
// browser's canvas. Each takes a picture file and gives a new one of the same type (JPEG and WebP are
// recompressed, so repeated edits lose a little each time; PNG doesn't). A GIF is changed frame by frame,
// so an animation stays one; what an edit adds beyond its 256 colours a frame is brought back down to them.

import { decodeGif, encodeGif, gifFrameCount } from './gif.ts';
import type { Gif } from './gif.ts';
import { decodeImage, encodeCanvas, makeCanvas } from './imageCodec.ts';
import type { OutputType } from './imageCodec.ts';
import { EFFECT_TOOLS, boxOf, paintBackground, pixelBlock, shapeCenter, shiftShape } from './imageDraw.ts';
import type { Point } from './imageDraw.ts';
import type { Background, Shape } from './imageDraw.ts';
import { paintLayers, paintLeaf, shapesForFrame } from './imageLayers.ts';
import { adjustPixels, anchorOffset, applyEffect, clampBox, tooBig } from './imagePixels.ts';
import type { Adjustments, Anchor, Effect } from './imagePixels.ts';
import { sniffImage } from './images.ts';
import { t } from '../i18n/index.ts';

export type ImageEdit =
  /** Clockwise quarter turns. */
  | { op: 'rotate'; turns: 1 | 2 | 3 }
  | { op: 'flip'; axis: 'horizontal' | 'vertical' }
  /** A box in the picture's pixels. */
  | { op: 'crop'; x: number; y: number; width: number; height: number }
  | { op: 'resize'; width: number; height: number }
  | ({ op: 'adjust' } & Adjustments)
  | { op: 'effect'; effect: Effect }
  /** Shapes sketched over the picture, in its pixels. */
  | { op: 'draw'; shapes: Shape[] }
  /** A colour or gradient laid behind the picture, showing through where it is see-through. */
  | { op: 'background'; paint: Background }
  /** The canvas made another size around the picture, which stays where `anchor` says; the new area is the background, or see-through. */
  | { op: 'canvas'; width: number; height: number; anchor: Anchor; paint?: Background }
  /** An animated GIF's frames: one copied after itself, one taken out, one moved to `to` (its place once moved). */
  | { op: 'duplicateFrame'; index: number }
  | { op: 'deleteFrame'; index: number }
  | { op: 'moveFrame'; from: number; to: number }
  /** How long the given frames show, in hundredths of a second; with `loops`, how many times it plays too (as the `loops` edit; null: once). */
  | { op: 'frameDelay'; frames: number[] | 'all'; delay: number; loops?: number | null }
  /** How many times the animation plays (0: forever; none: once). */
  | { op: 'loops'; loops?: number };

/** The edits that change an animated GIF's list of frames or its timing rather than its pixels. */
export type FrameEdit = Extract<ImageEdit, { op: 'duplicateFrame' | 'deleteFrame' | 'moveFrame' | 'frameDelay' | 'loops' }>;

export const isFrameEdit = (edit: ImageEdit): edit is FrameEdit =>
  edit.op === 'duplicateFrame' || edit.op === 'deleteFrame' || edit.op === 'moveFrame' || edit.op === 'frameDelay' || edit.op === 'loops';

/** Whether an edit changes the picture's size or turns it, so it has to be made to every frame of an animation. */
const wholeAnimation = (edit: ImageEdit): boolean => edit.op === 'rotate' || edit.op === 'flip' || edit.op === 'crop' || edit.op === 'resize' || edit.op === 'canvas';

export interface Edited {
  bytes: Uint8Array;
  type: OutputType;
  width: number;
  height: number;
}

/**
 * `bytes` changed by `edit`. For an animated GIF, `frame` keeps a change of colours (an adjustment, an effect, a background) to
 * that frame alone; changes of size and turns are always made to every frame, and shapes go on the frame each says (`Shape.frame`).
 */
export async function applyImageEdit(bytes: Uint8Array, edit: ImageEdit, frame?: number): Promise<Edited> {
  const image = sniffImage(bytes);
  if (image?.type === 'gif') return editGif(bytes, edit, frame);
  if (isFrameEdit(edit)) throw new Error('Only an animated GIF has frames');
  const type: OutputType = image?.type === 'jpeg' || image?.type === 'webp' ? image.type : 'png';
  const bitmap = await decodeImage(bytes, image?.type);
  try {
    const out = editPixels(bitmap, bitmap.width, bitmap.height, edit);
    return { bytes: await encodeCanvas(out.canvas, type), type, width: out.canvas.width, height: out.canvas.height };
  } finally {
    bitmap.close();
  }
}

/** The most bytes of frames a GIF is edited with (each frame is the whole picture, four bytes a pixel). */
const GIF_EDIT_BYTES = 512 * 1024 * 1024;

/** A GIF changed frame by frame, so an animation stays one, with the same times and loops. */
function editGif(bytes: Uint8Array, edit: ImageEdit, only?: number): Edited {
  const gif = decodeGif(bytes, { maxBytes: GIF_EDIT_BYTES });
  // Past the limit the frames read are not all there are: refuse rather than cut the animation short.
  // (A damaged file that simply ends early is edited as the frames it has.)
  if (gif.frames.length < gifFrameCount(bytes) && (gif.frames.length + 1) * gif.width * gif.height * 4 > GIF_EDIT_BYTES) throw new Error(t('app.imageTooBig'));
  if (isFrameEdit(edit)) {
    const edited = editFrames(gif, edit);
    return { bytes: encodeGif(edited), type: 'gif', width: gif.width, height: gif.height };
  }
  let width = gif.width;
  let height = gif.height;
  const source = makeCanvas(gif.width, gif.height);
  const frames = gif.frames.map((frame, i) => {
    const forFrame = edit.op === 'draw' ? { op: 'draw' as const, shapes: shapesForFrame(edit.shapes, i) } : edit;
    if (only !== undefined && i !== only && !wholeAnimation(edit)) return frame;
    if (forFrame.op === 'draw' && !forFrame.shapes.some((s) => !s.hidden && s.tool !== 'group')) return frame;
    source.context.putImageData(new ImageData(frame.rgba as Uint8ClampedArray<ArrayBuffer>, gif.width, gif.height), 0, 0);
    const out = editPixels(source.canvas as CanvasImageSource, gif.width, gif.height, forFrame);
    width = out.canvas.width;
    height = out.canvas.height;
    return { rgba: out.context.getImageData(0, 0, width, height).data, delay: frame.delay };
  });
  return { bytes: encodeGif({ width, height, frames, loops: gif.loops }), type: 'gif', width, height };
}

/** The shortest time a frame may be given, in hundredths of a second (browsers show anything shorter as a tenth of a second). */
export const MIN_FRAME_DELAY = 2;

/** An animation with its frames copied, taken out, moved or retimed. The last frame is never taken out. */
export function editFrames(gif: Gif, edit: FrameEdit): Gif {
  const frames = [...gif.frames];
  const at = (index: number): number => Math.max(0, Math.min(frames.length - 1, Math.round(index)));
  switch (edit.op) {
    case 'duplicateFrame': {
      const i = at(edit.index);
      frames.splice(i + 1, 0, { rgba: new Uint8ClampedArray(frames[i].rgba), delay: frames[i].delay });
      break;
    }
    case 'deleteFrame':
      if (frames.length > 1) frames.splice(at(edit.index), 1);
      break;
    case 'moveFrame': {
      const [frame] = frames.splice(at(edit.from), 1);
      frames.splice(Math.max(0, Math.min(frames.length, Math.round(edit.to))), 0, frame);
      break;
    }
    case 'frameDelay': {
      const delay = Math.max(MIN_FRAME_DELAY, Math.min(65535, Math.round(edit.delay)));
      const which = edit.frames === 'all' ? null : new Set(edit.frames);
      for (let i = 0; i < frames.length; i++) if (!which || which.has(i)) frames[i] = { ...frames[i], delay };
      if (edit.loops !== undefined) return editFrames({ ...gif, frames }, { op: 'loops', ...(edit.loops !== null && { loops: edit.loops }) });
      break;
    }
    case 'loops':
      return { ...gif, frames, loops: edit.loops === undefined ? undefined : Math.max(0, Math.min(65535, Math.round(edit.loops))) };
  }
  return { ...gif, frames };
}

/**
 * The shapes over an animation after `edit` changed its frames, each still on the frame it was drawn on: renumbered when frames
 * move, copied with a copied frame, and gone with a deleted one. Shapes on every frame (no `frame`) are left as they are.
 */
export function frameShapes(shapes: readonly Shape[], edit: FrameEdit, frameCount: number): Shape[] {
  if (edit.op === 'frameDelay' || edit.op === 'loops') return [...shapes];
  const out: Shape[] = [];
  for (const shape of shapes) {
    const f = shape.frame;
    if (f === undefined) {
      out.push(shape);
      continue;
    }
    if (edit.op === 'duplicateFrame') {
      out.push(f > edit.index ? { ...shape, frame: f + 1 } : shape);
      if (f === edit.index) {
        out.push({ ...shape, frame: f + 1, ...(shape.id && { id: crypto.randomUUID().slice(0, 12) }) });
      }
    } else if (edit.op === 'deleteFrame') {
      if (frameCount <= 1) out.push(shape);
      else if (f !== edit.index) out.push(f > edit.index ? { ...shape, frame: f - 1 } : shape);
    } else {
      const order = Array.from({ length: frameCount }, (_, i) => i);
      const clamp = (n: number, most: number): number => Math.max(0, Math.min(most, Math.round(n)));
      const [moved] = order.splice(clamp(edit.from, frameCount - 1), 1);
      order.splice(clamp(edit.to, order.length), 0, moved);
      const now = order.indexOf(f);
      out.push(now === f ? shape : { ...shape, frame: now });
    }
  }
  return out;
}

/** A picture (one frame of it, for a GIF) changed by `edit`, on a new canvas. */
function editPixels(picture: CanvasImageSource, width: number, height: number, edit: ImageEdit): ReturnType<typeof makeCanvas> {
  let out: ReturnType<typeof makeCanvas>;
  switch (edit.op) {
    case 'rotate': {
      const quarter = edit.turns % 2 === 1;
      out = makeCanvas(quarter ? height : width, quarter ? width : height);
      out.context.translate(out.canvas.width / 2, out.canvas.height / 2);
      out.context.rotate((edit.turns * Math.PI) / 2);
      out.context.drawImage(picture, -width / 2, -height / 2);
      break;
    }
    case 'flip':
      out = makeCanvas(width, height);
      if (edit.axis === 'horizontal') out.context.setTransform(-1, 0, 0, 1, width, 0);
      else out.context.setTransform(1, 0, 0, -1, 0, height);
      out.context.drawImage(picture, 0, 0);
      break;
    case 'crop': {
      const box = clampBox(edit, width, height);
      out = makeCanvas(box.width, box.height);
      out.context.drawImage(picture, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
      break;
    }
    case 'resize': {
      if (tooBig(edit.width, edit.height)) throw new Error(t('app.imageTooBig'));
      out = makeCanvas(edit.width, edit.height);
      out.context.imageSmoothingEnabled = true;
      out.context.imageSmoothingQuality = 'high';
      out.context.drawImage(picture, 0, 0, out.canvas.width, out.canvas.height);
      break;
    }
    case 'draw': {
      const target = makeCanvas(width, height);
      out = target;
      target.context.drawImage(picture, 0, 0);
      // A fill finds its region in the picture as it was before anything was drawn on it.
      const base = edit.shapes.some((s) => s.tool === 'fill' || EFFECT_TOOLS.includes(s.tool as never)) ? target.context.getImageData(0, 0, width, height) : null;
      paintLayers(target.context, edit.shapes, false, (ctx, shape) => (shape.tool === 'pixelate' ? !shape.hidden && pixelate(target, shape) : paintLeaf(ctx, shape, edit.shapes, base)), base);
      break;
    }
    case 'background':
      out = makeCanvas(width, height);
      out.context.drawImage(picture, 0, 0);
      out.context.globalCompositeOperation = 'destination-over';
      paintBackground(out.context, edit.paint, width, height);
      break;
    case 'canvas': {
      if (tooBig(edit.width, edit.height)) throw new Error(t('app.imageTooBig'));
      out = makeCanvas(edit.width, edit.height);
      if (edit.paint) paintBackground(out.context, edit.paint, edit.width, edit.height);
      const at = anchorOffset({ width, height }, edit, edit.anchor);
      out.context.drawImage(picture, at.x, at.y);
      break;
    }
    case 'effect': {
      out = makeCanvas(width, height);
      out.context.drawImage(picture, 0, 0);
      const pixels = out.context.getImageData(0, 0, width, height);
      applyEffect(pixels.data, width, height, edit.effect);
      out.context.putImageData(pixels, 0, 0);
      break;
    }
    case 'adjust': {
      out = makeCanvas(width, height);
      out.context.drawImage(picture, 0, 0);
      const pixels = out.context.getImageData(0, 0, width, height);
      adjustPixels(pixels.data, edit);
      out.context.putImageData(pixels, 0, 0);
      break;
    }
    default:
      throw new Error(`${edit.op} changes an animation's frames, not its pixels`);
  }
  return out;
}

/** Whether an edit changes the picture's geometry only, so the shapes over it can be moved with it (`editShapes`) and stay layers. */
export const movesShapes = (edit: ImageEdit): boolean => edit.op === 'rotate' || edit.op === 'flip' || edit.op === 'crop' || edit.op === 'resize' || edit.op === 'canvas' || edit.op === 'background';

/** Shapes whose look is not set by their points alone (letters, a numbered marker, a ready-made shape): moved by their middle and turned whole. */
const RIGID = new Set(['text', 'bubble', 'step', 'shape']);

const normalAngle = (degrees: number): number => Math.round(((degrees % 360) + 360) % 360 * 100) / 100;

/** A shape with every point moved by `map`, and its turn changed by `turn` (letters and ready-made shapes are moved by their middle). */
function mapShape(shape: Shape, map: (p: Point) => Point, turn: (degrees: number) => number): Shape {
  if (shape.tool === 'group' || !shape.points.length) return shape;
  let moved: Shape;
  if (RIGID.has(shape.tool)) {
    const c = shapeCenter(shape);
    const to = map(c);
    moved = shiftShape(shape, to.x - c.x, to.y - c.y);
  } else moved = { ...shape, points: shape.points.map(map) };
  // A fill is found again in the turned picture from its point: it has no turn of its own.
  if (shape.tool === 'fill') return moved;
  const { rotation: _old, ...rest } = moved;
  const angle = normalAngle(turn(shape.rotation ?? 0));
  return angle === 0 ? rest : { ...rest, rotation: angle };
}

/**
 * The shapes over a picture of `width` × `height` moved to where they belong after `edit` (turned, flipped, cropped, scaled or
 * shifted with the picture), so they stay layers. Only for edits `movesShapes` says yes to.
 */
export function editShapes(shapes: readonly Shape[], edit: ImageEdit, width: number, height: number): Shape[] {
  switch (edit.op) {
    case 'rotate': {
      const map = (p: Point): Point => (edit.turns === 1 ? { x: height - p.y, y: p.x } : edit.turns === 2 ? { x: width - p.x, y: height - p.y } : { x: p.y, y: width - p.x });
      // A shape drawn by its points is turned by turning them; one moved by its middle (letters, a marker) turns as a whole.
      return shapes.map((s) => mapShape(s, map, RIGID.has(s.tool) ? (r) => r + edit.turns * 90 : (r) => r));
    }
    case 'flip': {
      const map = (p: Point): Point => (edit.axis === 'horizontal' ? { x: width - p.x, y: p.y } : { x: p.x, y: height - p.y });
      return shapes.map((s) => mapShape(s, map, (r) => -r));
    }
    case 'crop': {
      const box = clampBox(edit, width, height);
      return shapes.map((s) => mapShape(s, (p) => ({ x: p.x - box.x, y: p.y - box.y }), (r) => r));
    }
    case 'canvas': {
      const at = anchorOffset({ width, height }, edit, edit.anchor);
      return shapes.map((s) => mapShape(s, (p) => ({ x: p.x + at.x, y: p.y + at.y }), (r) => r));
    }
    case 'resize': {
      const sx = edit.width / width;
      const sy = edit.height / height;
      const scale = Math.sqrt(sx * sy);
      return shapes.map((s) => {
        if (s.tool === 'group' || !s.points.length) return s;
        const moved = mapShape(s, (p) => ({ x: p.x * sx, y: p.y * sy }), (r) => r);
        // Lines grow with the picture; letters and markers are scaled about their middle, so it stays where it was moved to.
        const scaled = { ...moved, width: Math.max(1, Math.round(s.width * scale * 100) / 100) };
        if (!RIGID.has(s.tool)) return scaled;
        const want = moved.points.length ? shapeCenter(moved) : { x: 0, y: 0 };
        const got = shapeCenter(scaled);
        return shiftShape(scaled, want.x - got.x, want.y - got.y);
      });
    }
    default:
      return [...shapes];
  }
}

/** Blocks out the part of the picture under a pixelate shape: it is shrunk to a few blocks and scaled back up sharp. */
function pixelate(target: ReturnType<typeof makeCanvas>, shape: Shape): void {
  const box = clampBox(boxOf(shape), target.canvas.width, target.canvas.height);
  const block = pixelBlock(shape.width);
  const small = makeCanvas(Math.ceil(box.width / block), Math.ceil(box.height / block));
  small.context.imageSmoothingEnabled = true;
  small.context.imageSmoothingQuality = 'high';
  small.context.drawImage(target.canvas as CanvasImageSource, box.x, box.y, box.width, box.height, 0, 0, small.canvas.width, small.canvas.height);
  target.context.imageSmoothingEnabled = false;
  target.context.drawImage(small.canvas as CanvasImageSource, 0, 0, small.canvas.width, small.canvas.height, box.x, box.y, box.width, box.height);
  target.context.imageSmoothingEnabled = true;
}
