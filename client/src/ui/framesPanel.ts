// The Frames panel: an animated GIF's frames as a strip of thumbnails under the picture (Picture › Frames). Picking a frame holds
// the animation on it, so it can be drawn on and changed; Play lets it run again. Frames are copied, deleted and put in another
// order here, with the pointer or the keys, and given their times (see main.ts `frameAction`, formats/imageEdit.ts `editFrames`).

import { decodeGif, gifFrameCount, gifFrameTime } from '../formats/gif.ts';
import { t } from '../i18n/index.ts';
import { announce } from './announce.ts';
import { h, iconButton } from './dom.ts';
import { LAYER_ICONS } from './layerTree.ts';
import { pickOption } from './listBox.ts';
import { showPopupMenu } from './popupMenu.ts';
import type { PopupItem } from './popupMenu.ts';
import './framesPanel.css';

/** What the panel's buttons, menu and keys do to the frames (each one picked in the panel). */
export type FrameOp = 'duplicateFrame' | 'deleteFrame' | 'frameEarlier' | 'frameLater' | 'frameTiming';

export interface FramesHost {
  /** The picture's file, as it is without the shapes drawn over it. */
  bytes(): Promise<Uint8Array>;
  /** The frame the animation is held on (from 0). */
  picked(): number;
  pick(index: number): void;
  playing(): boolean;
  setPlaying(on: boolean): void;
  /** Changes of colour go to every frame rather than the picked one, and new shapes are drawn on every frame. */
  allFrames(): boolean;
  setAllFrames(on: boolean): void;
  run(op: FrameOp): void;
  /** Moves a frame so it ends up at `to` (counted once it is moved). */
  move(from: number, to: number): void;
  focusEditor(): void;
}

export const PLAY_ICON = 'M3.500 2v8l6-4z';
export const PAUSE_ICON = 'M3.500 2.500v7M8.500 2.500v7';

/** The thumbnails' height, in CSS pixels. */
const THUMB = 56;
/** The most bytes of frames read for the thumbnails (each frame is the whole picture). */
const THUMB_BYTES = 128 * 1024 * 1024;
/** How far the pointer moves before a press on a frame becomes a drag. */
const DRAG_FROM = 4;

export class FramesPanel {
  readonly el = h('section', { class: 'wm-layers wm-frames', attrs: { 'aria-label': t('picture.frames.title') } });
  private readonly strip = h('div', { class: 'wm-frames-strip', attrs: { role: 'listbox', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-label': t('picture.frames.title') } });
  private readonly play: HTMLButtonElement;
  private readonly all = h('input', { attrs: { type: 'checkbox' } });
  private readonly status = h('span', { class: 'wm-frames-status' });
  private options: HTMLElement[] = [];
  private delays: number[] = [];
  private scrolledTo: HTMLElement | null = null;
  /** How many more times the animation plays after the first (0: for ever; none: once), as its file says. */
  loops: number | undefined;
  /** The picture the strip shows (a new one each time it is changed); a newer load wins over an older one still going. */
  private shown: object | null = null;
  private drag: { from: number; x: number; to: number | null } | null = null;

  constructor(private readonly host: FramesHost) {
    this.el.hidden = true;
    this.play = iconButton('wm-layers-tool', PLAY_ICON, t('picture.frames.play'));
    this.play.addEventListener('click', () => {
      host.setPlaying(!host.playing());
      this.update();
    });
    this.all.addEventListener('change', () => host.setAllFrames(this.all.checked));
    const tool = (icon: string, label: string, op: FrameOp): HTMLButtonElement => {
      const button = iconButton('wm-layers-tool', icon, label);
      button.addEventListener('click', () => host.run(op));
      return button;
    };
    const bar = h(
      'div',
      { class: 'wm-layers-bar wm-frames-bar' },
      this.play,
      tool(LAYER_ICONS.copy, t('picture.frames.duplicate'), 'duplicateFrame'),
      tool(LAYER_ICONS.trash, t('picture.frames.delete'), 'deleteFrame'),
      h('label', { class: 'wm-frames-all' }, this.all, t('picture.frames.allFrames')),
      this.status,
    );
    this.el.append(bar, this.strip);
    new ResizeObserver(() => this.fitThumbs()).observe(this.strip);
    this.strip.addEventListener('keydown', (e) => this.key(e));
    this.strip.addEventListener('dblclick', (e) => {
      if (this.indexAt(e.target) !== null) host.run('frameTiming');
    });
    this.strip.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const index = this.indexAt(e.target);
      if (index !== null && index !== host.picked()) this.choose(index);
      this.menu(e.clientX, e.clientY);
    });
    this.strip.addEventListener('pointerdown', (e) => {
      const index = this.indexAt(e.target);
      if (index === null || e.button !== 0) return;
      this.strip.focus();
      this.choose(index);
      this.drag = { from: index, x: e.clientX, to: null };
    });
    this.strip.addEventListener('pointermove', (e) => {
      const drag = this.drag;
      if (!drag || (drag.to === null && Math.abs(e.clientX - drag.x) < DRAG_FROM)) return;
      // Only a drag holds the pointer, so a double click still reaches the frame.
      if (!this.strip.hasPointerCapture(e.pointerId)) this.strip.setPointerCapture(e.pointerId);
      drag.to = this.dropAt(e.clientX);
      this.showDrop(drag.to);
    });
    const end = (): void => {
      const drag = this.drag;
      this.drag = null;
      this.showDrop(null);
      if (!drag || drag.to === null) return;
      // The gap before frame `to`: once taken out, the frame lands one place earlier if it came from before it.
      const to = drag.to > drag.from ? drag.to - 1 : drag.to;
      if (to !== drag.from) host.move(drag.from, to);
    };
    this.strip.addEventListener('pointerup', end);
    this.strip.addEventListener('pointercancel', () => {
      this.drag = null;
      this.showDrop(null);
    });
  }

  get count(): number {
    return this.options.length;
  }

  setVisible(visible: boolean): void {
    this.el.hidden = !visible;
  }

  /** Shows the frames of `picture` (any object that changes when the picture does), read again only when it changed. */
  sync(picture: object | null): void {
    if (picture === this.shown) return this.update();
    this.shown = picture;
    if (!picture) {
      this.fill([], 0, 0, []);
      return;
    }
    void this.host
      .bytes()
      .then((bytes) => {
        if (this.shown !== picture) return;
        const gif = decodeGif(bytes, { maxBytes: THUMB_BYTES });
        this.loops = gif.loops;
        this.fill(
          gif.frames.map((f) => f.rgba),
          gif.width,
          gif.height,
          gif.frames.map((f) => f.delay),
          gifFrameCount(bytes),
        );
      })
      .catch(() => {
        if (this.shown === picture) this.fill([], 0, 0, []);
      });
  }

  /** Marks the picked frame and whether the animation plays. */
  update(): void {
    const playing = this.host.playing();
    this.play.setAttribute('aria-label', t(playing ? 'picture.frames.pause' : 'picture.frames.play'));
    this.play.title = this.play.getAttribute('aria-label')!;
    this.play.setAttribute('aria-pressed', String(playing));
    this.play.querySelector('path')?.setAttribute('d', playing ? PAUSE_ICON : PLAY_ICON);
    this.all.checked = this.host.allFrames();
    const picked = Math.min(this.host.picked(), this.options.length - 1);
    this.options.forEach((option, i) => option.classList.toggle('selected', i === picked && !playing));
    // While it plays no frame is picked; an arrow then picks from the one it was last held on.
    const row = picked >= 0 && !playing ? this.options[picked] : null;
    pickOption(this.strip, row);
    // Brought into view when the pick changes, not on every update (the strip can be scrolled by hand meanwhile).
    if (row && row !== this.scrolledTo) this.scrollTo(row);
    this.scrolledTo = row;
    this.status.textContent = this.options.length ? t('picture.frames.count', { count: this.options.length }) : '';
  }

  /** Makes the thumbnails as tall as the strip has room for, so a frame with its time fits inside it. */
  private fitThumbs(): void {
    const option = this.options[0];
    if (!option || !this.strip.clientHeight) return;
    const time = option.querySelector<HTMLElement>('.wm-frames-time');
    const style = getComputedStyle(this.strip);
    const room = this.strip.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    // The frame's border and padding, the gap, and its time under the thumbnail.
    const around = option.offsetHeight - (option.querySelector('canvas')?.offsetHeight ?? 0);
    this.strip.style.setProperty('--wm-frames-thumb', `${Math.max(16, Math.floor(room - Math.max(around, (time?.offsetHeight ?? 14) + 10)))}px`);
  }

  /** Scrolls the strip sideways only (never up or down), so the picked frame is in view. */
  private scrollTo(row: HTMLElement): void {
    const strip = this.strip;
    const left = row.offsetLeft - strip.offsetLeft;
    const right = left + row.offsetWidth;
    if (left < strip.scrollLeft) strip.scrollLeft = left;
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
  }

  focus(): boolean {
    if (this.el.hidden) return false;
    this.strip.focus();
    return document.activeElement === this.strip;
  }

  private fill(frames: Uint8ClampedArray[], width: number, height: number, delays: number[], total = frames.length): void {
    this.delays = delays;
    this.options = [];
    this.scrolledTo = null;
    if (!frames.length) this.loops = undefined;
    const scale = height ? Math.min(1, THUMB / height, (THUMB * 2) / Math.max(1, width)) : 1;
    const w = Math.max(1, Math.round(width * scale));
    const hgt = Math.max(1, Math.round(height * scale));
    const full = document.createElement('canvas');
    full.width = Math.max(1, width);
    full.height = Math.max(1, height);
    const fullContext = full.getContext('2d');
    for (let i = 0; i < total; i++) {
      const thumb = h('canvas', { class: 'wm-frames-thumb', attrs: { 'aria-hidden': 'true' } });
      thumb.width = w;
      thumb.height = hgt;
      // Shrunk to the pane's height when it is shorter (`fitThumbs`), keeping its shape; never drawn bigger than it was made.
      thumb.style.aspectRatio = `${w} / ${hgt}`;
      thumb.style.height = `min(var(--wm-frames-thumb, 56px), ${hgt}px)`;
      const rgba = frames[i];
      if (rgba && fullContext) {
        fullContext.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
        const context = thumb.getContext('2d');
        if (context) {
          context.imageSmoothingQuality = 'high';
          context.drawImage(full, 0, 0, w, hgt);
        }
      }
      // As it plays: a time of 10 ms or less shows for 100 ms in every browser.
      const ms = gifFrameTime(delays[i] ?? 0);
      const option = h(
        'div',
        { class: 'wm-frames-frame', attrs: { role: 'option', 'aria-selected': 'false', 'aria-label': t('picture.frames.frame', { number: i + 1, total, ms }) } },
        thumb,
        h('span', { class: 'wm-frames-number', text: String(i + 1), attrs: { 'aria-hidden': 'true' } }),
        h('span', { class: 'wm-frames-time', text: t('picture.frames.ms', { ms }), attrs: { 'aria-hidden': 'true' } }),
      );
      option.dataset.index = String(i);
      this.options.push(option);
    }
    this.strip.replaceChildren(...this.options);
    this.fitThumbs();
    this.update();
  }

  private choose(index: number): void {
    const i = Math.max(0, Math.min(this.options.length - 1, index));
    if (i < 0) return;
    this.host.pick(i);
    this.update();
  }

  private indexAt(target: EventTarget | null): number | null {
    const option = (target as Element | null)?.closest?.<HTMLElement>('.wm-frames-frame');
    return option ? Number(option.dataset.index) : null;
  }

  /** The gap the pointer is over: before frame `n` (n = count: after the last). */
  private dropAt(x: number): number {
    for (let i = 0; i < this.options.length; i++) {
      const box = this.options[i].getBoundingClientRect();
      if (x < box.left + box.width / 2) return i;
    }
    return this.options.length;
  }

  private showDrop(at: number | null): void {
    this.options.forEach((option, i) => {
      option.classList.toggle('drop-before', at === i);
      option.classList.toggle('drop-after', at === this.options.length && i === this.options.length - 1);
    });
  }

  private key(e: KeyboardEvent): void {
    const count = this.options.length;
    if (!count) return;
    const picked = Math.max(0, Math.min(count - 1, this.host.picked()));
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
    const moving = e.altKey || e.ctrlKey || e.metaKey;
    if (step && moving) {
      e.preventDefault();
      if (picked + step >= 0 && picked + step < count) this.host.run(step < 0 ? 'frameEarlier' : 'frameLater');
    } else if (step) {
      e.preventDefault();
      this.choose(picked + step);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      this.choose(e.key === 'Home' ? 0 : count - 1);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.host.run('deleteFrame');
    } else if (e.key === ' ') {
      e.preventDefault();
      this.host.setPlaying(!this.host.playing());
      this.update();
      announce(t(this.host.playing() ? 'picture.frames.playing' : 'picture.frames.paused'));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      this.host.run('frameTiming');
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const box = (this.options[picked] ?? this.strip).getBoundingClientRect();
      this.menu(box.left + 8, box.bottom - 8);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.host.focusEditor();
    }
  }

  private menu(x: number, y: number): void {
    const count = this.options.length;
    const picked = this.host.picked();
    const item = (label: string, op: FrameOp, disabled = false): PopupItem => ({ label, run: () => this.host.run(op), disabled });
    showPopupMenu(
      [
        item(t('picture.frames.duplicate'), 'duplicateFrame'),
        item(t('picture.frames.timingMenu'), 'frameTiming'),
        'separator',
        item(t('picture.frames.earlier'), 'frameEarlier', picked <= 0),
        item(t('picture.frames.later'), 'frameLater', picked >= count - 1),
        item(t('picture.frames.delete'), 'deleteFrame', count < 2),
      ],
      x,
      y,
      t('picture.frames.title'),
      () => this.strip.focus(),
    );
  }

  /** The time of the picked frame, in hundredths of a second (for the Frame Timing dialog). */
  delayOf(index: number): number | undefined {
    return this.delays[index];
  }
}
