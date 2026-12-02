// An audio or video file's map in the Overview pane (ui/flowMap.ts): its time running down the panel, the box at the play position,
// and a press on it a seek there. A recording is cut into stretches of time, each a piece of the map. Audio draws its waveform on
// its side (the louder, the wider), or, for a file too long to decode whole (viewer.ts, WAVE_MAX_*), a ruler of its minutes. Video
// is a strip of its frames, one a stretch, taken from a hidden copy of the video (FrameStrip).
//
// The pieces' units are seconds down the map. A piece's width is in the same units, made up so that its shape is right: a frame's
// as the video's. Sound has no shape of its own: its whole length fits the panel's height, whatever the panel's width (which only
// sets how far its loud parts reach), so it is never stretched past the panel and always shows whole.

import type { MapPiece } from '../ui/flowMapLayout.ts';

/** About how tall a piece of sound is in the panel, in CSS pixels: the recording is cut into as many as fill the panel so. */
const SOUND_PIECE_PX = 160;
/** The most frames a video's strip has, and the least time between them. */
const MAX_FRAMES = 60;
const MIN_FRAME_GAP_S = 2;

/**
 * A recording's map: its pieces down its time, `video` for a strip of frames. Sound fits `panel` (CSS pixels): its pieces together
 * are as tall as the panel at its width.
 */
export function mediaMapPieces(duration: number, video: { width: number; height: number } | null, panel: { width: number; height: number }): MapPiece[] {
  if (!(duration > 0)) return [];
  const pieces: MapPiece[] = [];
  if (video && video.width > 0 && video.height > 0) {
    const count = Math.max(1, Math.min(MAX_FRAMES, Math.floor(duration / MIN_FRAME_GAP_S)));
    const slot = duration / count;
    const width = (slot * video.width) / video.height;
    for (let i = 0; i < count; i++) pieces.push({ id: i, y: i * slot, width, height: slot });
    return pieces;
  }
  if (!(panel.width > 0) || !(panel.height > 0)) return [];
  // Drawn `panel.width` wide, a piece `width` seconds wide is `panel.width / width` pixels a second: the whole length, the panel's height.
  const width = (duration * panel.width) / panel.height;
  const count = Math.max(1, Math.round(panel.height / SOUND_PIECE_PX));
  const span = duration / count;
  for (let id = 0; id < count; id++) pieces.push({ id, y: id * span, width, height: id === count - 1 ? duration - id * span : span });
  return pieces;
}

/** The colours a piece of sound is drawn in, as 0xRRGGBB. */
export interface SoundColors {
  page: number;
  wave: number;
  tick: number;
}

/** The ruler's steps, in seconds: the first that leaves its ticks this many pixels apart is used, and every sixth tick is long. */
const RULER_STEPS = [10, 30, 60, 300, 600, 1800, 3600];
const RULER_GAP_PX = 6;

/**
 * Draws a stretch of sound, `w` by `h` pixels: each pixel row the loudest of the peaks it covers (0 to 1, over the whole file,
 * `peaks`), as a bar out from the middle. With no peaks, a ruler: a short tick every 10 seconds and a long one every minute, or,
 * where those would crowd, at longer steps (30 seconds and 3 minutes, a minute and 6, and so on).
 */
export function drawSoundPiece(peaks: Float32Array | null, duration: number, piece: MapPiece, w: number, h: number, colors: SoundColors): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(w * h * 4);
  paint(out, w, 0, 0, w, h, colors.page);
  const perRow = piece.height / Math.max(1, h);
  if (peaks?.length && duration > 0) {
    for (let y = 0; y < h; y++) {
      const t0 = piece.y + y * perRow;
      const from = Math.floor((t0 / duration) * peaks.length);
      const to = Math.max(from + 1, Math.floor(((t0 + perRow) / duration) * peaks.length));
      let peak = 0;
      for (let i = from; i < to && i < peaks.length; i++) peak = Math.max(peak, peaks[i]!);
      const half = Math.max(0.5, (peak * w * 0.9) / 2);
      paint(out, w, Math.round(w / 2 - half), y, Math.round(w / 2 + half), y + 1, colors.wave);
    }
    return out;
  }
  // A ruler: where each step falls in this piece.
  const step = RULER_STEPS.find((s) => s / perRow >= RULER_GAP_PX) ?? RULER_STEPS.at(-1)!;
  for (let s = Math.ceil(piece.y / step) * step; s < piece.y + piece.height; s += step) {
    const y = Math.floor((s - piece.y) / perRow);
    const long = s % (step * 6) === 0;
    paint(out, w, 0, y, Math.round(w * (long ? 0.6 : 0.25)), Math.min(h, y + Math.max(1, Math.round(h / 200))), long ? colors.wave : colors.tick);
  }
  paint(out, w, Math.round(w * 0.6), 0, Math.round(w * 0.6) + 1, h, colors.tick);
  return out;
}

/** Paints the rectangle [x0, x1) by [y0, y1) of a `w` pixels wide RGBA picture in `rgb`. */
function paint(out: Uint8ClampedArray, w: number, x0: number, y0: number, x1: number, y1: number, rgb: number): void {
  const h = out.length / 4 / w;
  for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
      const i = (y * w + x) * 4;
      out[i] = rgb >> 16;
      out[i + 1] = (rgb >> 8) & 255;
      out[i + 2] = rgb & 255;
      out[i + 3] = 255;
    }
  }
}

/**
 * A video's frames for its strip, taken one at a time from a hidden copy of it: seeking it to the middle of each piece's stretch
 * and drawing what shows. Asked for a frame it hasn't got, it says so (undefined) and fetches it; frames are taken in the order
 * asked, so the ones in sight come first. A video the page may not read back (another site's) gives none.
 */
export class FrameStrip {
  private readonly video: HTMLVideoElement;
  private readonly frames = new Map<string, Uint8ClampedArray<ArrayBuffer> | null>();
  private readonly queue: { key: string; time: number; w: number; h: number }[] = [];
  private busy = false;
  private closed = false;

  constructor(url: string, private readonly ready: () => void) {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.preload = 'auto';
    this.video.playsInline = true;
    this.video.src = url;
  }

  /** A piece's frame drawn `w` by `h`: undefined while it is being taken, null if it can't be. */
  frame(piece: MapPiece, w: number, h: number): Uint8ClampedArray<ArrayBuffer> | null | undefined {
    const key = `${piece.id}:${w}x${h}`;
    if (this.frames.has(key)) return this.frames.get(key);
    if (!this.queue.some((q) => q.key === key)) this.queue.push({ key, time: piece.y + piece.height / 2, w, h });
    void this.next();
    return undefined;
  }

  close(): void {
    this.closed = true;
    this.queue.length = 0;
    this.video.removeAttribute('src');
    this.video.load();
  }

  private async next(): Promise<void> {
    if (this.busy || this.closed) return;
    const job = this.queue.shift();
    if (!job) return;
    this.busy = true;
    try {
      if (this.video.readyState < HTMLMediaElement.HAVE_METADATA) await once(this.video, 'loadedmetadata');
      this.video.currentTime = Math.min(job.time, Math.max(0, this.video.duration - 0.05));
      await once(this.video, 'seeked');
      const canvas = new OffscreenCanvas(job.w, job.h);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('no context');
      context.drawImage(this.video, 0, 0, job.w, job.h);
      this.frames.set(job.key, context.getImageData(0, 0, job.w, job.h).data);
    } catch {
      this.frames.set(job.key, null);
    }
    this.busy = false;
    if (this.closed) return;
    this.ready();
    void this.next();
  }
}

function once(el: HTMLMediaElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), 10_000);
    el.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true });
    el.addEventListener('error', () => (clearTimeout(timer), reject(new Error('media'))), { once: true });
  });
}
