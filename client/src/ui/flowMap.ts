// Flow's map: in Flow view the pages panel shows the whole document as one shrunken column, laid out at the width the text has
// now (the pieces Flow cut it into, edge to edge), with a box over the part in view and the headings written over it larger, so
// they can be read, as a code editor's minimap shows its section headers. A press or drag on it scrolls the document there, and
// the wheel over it scrolls the document.
//
// It is drawn a piece at a time, and only the pieces scrolled into the panel (and a little either side) have a picture, so a book
// of thousands of pieces costs no more than a short note. Where each piece sits in the map is worked out from the pieces' sizes
// alone (flowMapLayout.ts). The map has no scroll bar of its own: when it is taller than the panel it moves with the document, its
// top showing at the start and its end at the end, so the box is always in sight.
//
// For a screen reader it is one scroll bar for the document (the arrows, Page Up and Down, Home and End move the document). The
// headings drawn on it are left out: the outline panel lists them.
//
// The same map shows what has no pages of its own (see docs/architecture/rendering.md): a text file's lines, a workbook's sheet in
// bands down it, an audio or video file's time running down the panel. Each is its own map, with a host that cuts it into pieces
// and draws them. A sheet also scrolls sideways, so its box can be narrower than the map (`setAcross`).

import { t } from '../i18n/index.ts';
import { h } from './dom.ts';
import { labelsShown, mapScroll, mapTops, progressForBox, progressOf, toMap, type MapPiece } from './flowMapLayout.ts';
import { itemsBetween } from './thumbList.ts';

export interface FlowMapHost {
  /** A piece's picture; null if it can't be drawn, undefined if it isn't ready yet (asked again in a moment). */
  draw(piece: MapPiece, width: number, height: number): Uint8ClampedArray<ArrayBuffer> | null | undefined;
  /**
   * Scrolls the document so `top` (points) is at the top of the view (kept in the document's bounds by the host), and, for a map
   * whose box can be narrower than it (`setAcross`), `left` at its left.
   */
  scrollTo(top: number, left?: number): void;
  /** Scrolls the document by a distance in CSS pixels, as the wheel over it would (`cssDx` sideways, for a map that scrolls so). */
  scrollBy(cssDy: number, cssDx?: number): void;
  /** Gives the keyboard back to the document. */
  focusEditor(): void;
}

/** A heading, and where its first line is: on the piece `page` (its id), `y` points down it. */
export interface FlowMapHeading {
  readonly level: number;
  readonly text: string;
  readonly page?: number;
  readonly y?: number;
}

interface Tile {
  canvas: HTMLCanvasElement;
  piece: MapPiece;
  index: number;
  /** What is on the canvas is out of date. */
  stale: boolean;
  /** The canvas shows nothing of its piece (new, or taken over from another piece): drawn at once, not after the pause. */
  blank: boolean;
}

interface Label {
  top: number;
  level: number;
  text: string;
  /** Where its heading is in the document, in points. */
  y: number;
}

/** How far past the top and bottom of the panel tiles and labels are made. */
const OVERSCAN = 300;
/**
 * Tiles kept, with their pictures, when they are scrolled away. A document still being laid out grows, so the map moves a little
 * with each slice and tiles leave and come back: one that comes back to its piece keeps its picture rather than blinking blank.
 */
const SPARE = 16;
/** How soon a picture that wasn't ready is asked for again. */
const RETRY_MS = 50;
/** Pictures drawn at once, before giving the editor a turn. */
const BATCH = 2;
/** How long the document must stay unchanged before changed pieces are drawn again (each drawing reads the GPU back). */
const REDRAW_DELAY = 250;
/** A label's height for its heading level, in CSS pixels (see .wm-flowmap-label in pagesPanel.css). */
const labelHeight = (level: number): number => (level <= 1 ? 19 : level === 2 ? 17 : 16);
/** The least room between two labels, in CSS pixels, so the document shows between them even where headings crowd together. */
const LABEL_GAP = 14;
/** How far the arrow keys scroll the document, in CSS pixels. */
const ARROW_STEP = 40;

/** What the map is a map of, for a screen reader: Flow's document unless another name is given. */
export interface FlowMapOptions {
  label?: () => string;
  /** What a screen reader says of where the view is (a recording's play position as a time), instead of a percentage. */
  valueText?: () => string;
}

/** The part of the map's width in view, for a map that also scrolls sideways: from `left`, `width` wide, of `total` (points). */
export interface MapAcross {
  readonly left: number;
  readonly width: number;
  readonly total: number;
}

export class FlowMap {
  readonly el = h('div', {
    class: 'wm-flowmap',
    attrs: { role: 'scrollbar', tabindex: '0', 'aria-orientation': 'vertical', 'aria-controls': 'canvas', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' },
  });
  /** Everything that moves with the map: the pictures, the view's box and the labels. */
  private readonly track = h('div', { class: 'wm-flowmap-track', attrs: { 'aria-hidden': 'true' } });
  private readonly box = h('div', { class: 'wm-flowmap-view' });
  private pieces: readonly MapPiece[] = [];
  /** The pieces last given while the map was hidden: nothing is built for them until it is shown. */
  private unshown: readonly MapPiece[] | null = null;
  /**
   * The pieces are a new layout of the document already shown (`setPages` with `relaid`): a tile whose piece was laid out again
   * keeps showing its old picture until the new one is drawn, rather than going blank with each keystroke.
   */
  private relaid = false;
  private tops: Float64Array<ArrayBuffer> = new Float64Array(16);
  private width = 0;
  private readonly tiles = new Map<number, Tile>();
  private readonly spare: Tile[] = [];
  private headings: readonly FlowMapHeading[] = [];
  /** The labels that have room to show, in order down the map. */
  private labels: Label[] = [];
  private readonly labelEls = new Map<number, HTMLElement>();
  /** The part of the document in view, in points. */
  private viewTop = 0;
  private viewHeight = 0;
  private scroll = 0;
  /** The part of the width in view, when the map scrolls sideways too. */
  private across: MapAcross | null = null;
  /** While the box is dragged: how far down the box the pointer took it (and, scrolling sideways too, how far across). */
  private grab: number | null = null;
  private grabX = 0;
  private timer = 0;
  /** When the timer fires. */
  private due = 0;
  /** When the pieces last changed: pictures that are only out of date wait until they have been still for REDRAW_DELAY. */
  private changedAt = 0;

  constructor(
    private readonly host: FlowMapHost,
    private readonly options: FlowMapOptions = {},
  ) {
    this.el.setAttribute('aria-label', (options.label ?? (() => t('panels.pages.map')))());
    this.el.hidden = true;
    this.track.append(this.box);
    this.el.append(this.track);
    this.el.addEventListener('pointerdown', (e) => this.press(e));
    this.el.addEventListener('pointermove', (e) => this.drag(e));
    this.el.addEventListener('pointerup', (e) => this.release(e));
    this.el.addEventListener('pointercancel', (e) => this.release(e));
    this.el.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    this.el.addEventListener('keydown', (e) => this.key(e));
    // A wider panel has bigger pictures (drawn again once the resizing pauses), a taller one shows more of them.
    new ResizeObserver(() => this.relayout()).observe(this.el);
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  setVisible(visible: boolean): void {
    if (this.el.hidden === !visible) return;
    this.el.hidden = !visible;
    if (!visible) return;
    const waiting = this.unshown;
    this.unshown = null;
    if (waiting) this.update(waiting);
    else this.relayout();
    this.schedule(0);
  }

  /**
   * The pieces, in order. Pictures of pieces that are the same objects as before are kept. With `relaid` they are a new layout of
   * the same document (it was typed into): a piece laid out again (a new id in the same place) keeps showing its old picture until
   * its new one is drawn, once the typing pauses. Without it (another document), such a tile is cleared at once.
   */
  setPages(pieces: readonly MapPiece[], relaid = false): void {
    if (this.el.hidden) {
      this.unshown = pieces;
      return;
    }
    this.update(pieces, relaid);
  }

  /** The document's headings, with where each starts (headings with no place are left off the map). */
  setHeadings(headings: readonly FlowMapHeading[]): void {
    this.headings = headings;
    this.placeLabels();
    this.place();
  }

  /** The part of the document in view, in points. */
  setView(top: number, height: number): void {
    if (top === this.viewTop && height === this.viewHeight) return;
    this.viewTop = top;
    this.viewHeight = height;
    this.place();
  }

  /** The part of the width in view, for a map that also scrolls sideways (a sheet); null for one that doesn't. */
  setAcross(across: MapAcross | null): void {
    const was = this.across;
    if (was === across || (was && across && was.left === across.left && was.width === across.width && was.total === across.total)) return;
    this.across = across;
    this.place();
  }

  /** Every picture is drawn again (a font or picture they use has arrived since). */
  refresh(): void {
    for (const tile of this.tiles.values()) tile.stale = true;
    this.spare.length = 0;
    this.changedAt = performance.now();
    this.schedule(REDRAW_DELAY);
  }

  /** Every picture is drawn again at once in the new colors (Dark Pages turned on or off). */
  recolor(): void {
    for (const tile of this.tiles.values()) tile.stale = true;
    this.spare.length = 0;
    this.drawSome(true);
  }

  private update(pieces: readonly MapPiece[], relaid = false): void {
    this.pieces = pieces;
    this.relaid = relaid;
    for (const [index, tile] of this.tiles) {
      const piece = pieces[index];
      if (!piece) this.recycle(tile);
      else if (piece !== tile.piece) {
        // Another piece now at this place: unless it is the same document laid out again (its old picture is shown, stretched to
        // the new size, until it is drawn again), its picture is not this one's, so it shows blank until drawn (as in `make`).
        if (piece.id !== tile.piece.id && !relaid) {
          tile.canvas.width = tile.canvas.width;
          tile.blank = true;
        }
        tile.piece = piece;
        tile.stale = true;
      }
    }
    // Another document's pictures are never stand-ins for this one's.
    if (!relaid) this.spare.length = 0;
    this.changedAt = performance.now();
    this.relayout(false);
    this.schedule(REDRAW_DELAY);
  }

  // --- Placing -------------------------------------------------------------------------------

  /** Works out where every piece and label goes (the panel's width may have changed) and places what is in view. */
  private relayout(resized = true): void {
    if (this.el.hidden) return;
    const width = this.el.clientWidth;
    if (!width) return;
    if (resized && width !== this.width && this.width) {
      // Drawn again at the new size once the resizing pauses; until then the old pictures are stretched.
      for (const tile of this.tiles.values()) tile.stale = true;
      this.spare.length = 0;
      this.changedAt = performance.now();
      this.schedule(REDRAW_DELAY);
    }
    this.width = width;
    this.tops = mapTops(this.pieces, width, this.tops);
    this.track.style.height = `${this.tops[this.pieces.length]}px`;
    for (const [index, tile] of this.tiles) this.shape(tile, index);
    this.placeLabels();
    this.place();
  }

  /** Works out each heading's label and which have room. */
  private placeLabels(): void {
    for (const el of this.labelEls.values()) el.remove();
    this.labelEls.clear();
    const byId = new Map<number, MapPiece>();
    for (const piece of this.pieces) byId.set(piece.id, piece);
    const all: Label[] = [];
    for (const heading of this.headings) {
      const piece = heading.page === undefined ? undefined : byId.get(heading.page);
      if (!piece || heading.y === undefined) continue;
      const y = piece.y + heading.y;
      all.push({ top: toMap(this.pieces, this.tops, y), level: heading.level, text: heading.text, y });
    }
    const shown = labelsShown(all, labelHeight, LABEL_GAP);
    this.labels = all.filter((_, i) => shown[i]);
  }

  /** Scrolls the map with the document, moves the box, and makes the pictures and labels in view. */
  private place(): void {
    if (this.el.hidden || !this.width) return;
    const n = this.pieces.length;
    const panel = this.el.clientHeight;
    const mapHeight = this.tops[n] ?? 0;
    const first = this.pieces[0];
    const last = this.pieces[n - 1];
    const progress = first && last ? progressOf(this.viewTop, this.viewHeight, first.y, last.y + last.height) : 0;
    this.scroll = mapScroll(mapHeight, panel, progress);
    this.track.style.transform = `translateY(${-this.scroll}px)`;
    const boxTop = toMap(this.pieces, this.tops, this.viewTop);
    const boxBottom = toMap(this.pieces, this.tops, this.viewTop + this.viewHeight);
    this.box.style.top = `${boxTop}px`;
    this.box.style.height = `${Math.max(4, boxBottom - boxTop)}px`;
    // Narrower than the map when the view shows only part of its width.
    const across = this.across;
    const boxLeft = across && across.total > 0 ? (Math.max(0, across.left) / across.total) * this.width : 0;
    const boxWidth = across && across.total > 0 ? Math.max(4, Math.min(this.width - boxLeft, (across.width / across.total) * this.width)) : this.width;
    this.box.style.left = `${boxLeft}px`;
    this.box.style.right = 'auto';
    this.box.style.width = `${boxWidth}px`;
    this.box.classList.toggle('wm-flowmap-view-across', !!across);
    this.box.hidden = !n;
    this.el.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
    const said = this.options.valueText?.();
    if (said !== undefined && this.el.getAttribute('aria-valuetext') !== said) this.el.setAttribute('aria-valuetext', said);

    const top = this.scroll - OVERSCAN;
    const bottom = this.scroll + panel + OVERSCAN;
    const { first: from, last: to } = itemsBetween(this.tops, n, top, bottom);
    for (const [index, tile] of this.tiles) if (index < from || index >= to) this.recycle(tile);
    let made = false;
    for (let index = from; index < to; index++) {
      if (this.tiles.has(index)) continue;
      this.make(index);
      made = true;
    }
    if (made) {
      // New tiles on screen are drawn now, before the page is painted with them blank; the rest in a moment.
      this.drawSome(false, panel);
      this.schedule(0);
    }

    // The labels in view: those between `top` and `bottom` (they are in order down the map).
    let lo = 0;
    let hi = this.labels.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.labels[mid].top + labelHeight(this.labels[mid].level) < top) lo = mid + 1;
      else hi = mid;
    }
    let end = lo;
    while (end < this.labels.length && this.labels[end].top < bottom) end++;
    for (const [index, el] of this.labelEls) {
      if (index >= lo && index < end) continue;
      el.remove();
      this.labelEls.delete(index);
    }
    for (let index = lo; index < end; index++) {
      if (this.labelEls.has(index)) continue;
      const label = this.labels[index];
      const el = h('div', { class: `wm-flowmap-label wm-flowmap-level${Math.min(3, label.level)}`, text: label.text, title: label.text });
      el.style.top = `${label.top}px`;
      el.dataset.index = String(index);
      this.track.append(el);
      this.labelEls.set(index, el);
    }
  }

  // --- Pictures ------------------------------------------------------------------------------

  private make(index: number): void {
    const piece = this.pieces[index];
    // The tile that last showed this piece (or an earlier layout of it, shown until it is drawn again), else the one kept longest.
    let at = this.spare.findIndex((t) => t.piece === piece);
    if (at < 0) at = this.spare.findIndex((t) => t.piece.id === piece.id);
    // In a document laid out again, the picture last shown at this place stands in for its piece until that is drawn.
    let standIn = false;
    if (at < 0 && this.relaid) {
      at = this.spare.findIndex((t) => t.index === index && !t.blank);
      standIn = at >= 0;
    }
    const kept = at >= 0 ? this.spare.splice(at, 1)[0] : this.spare.shift();
    const tile = kept ?? { canvas: h('canvas', { class: 'wm-flowmap-piece' }), piece, index, stale: true, blank: true };
    if (tile.piece.id !== piece.id && !standIn) {
      tile.canvas.width = tile.canvas.width; // clears another piece's picture
      tile.stale = true;
      tile.blank = true;
    } else if (tile.piece !== piece) tile.stale = true;
    tile.piece = piece;
    this.shape(tile, index);
    this.track.insertBefore(tile.canvas, this.box);
    this.tiles.set(index, tile);
  }

  /** Puts the tile in its place, a hair taller so no seam shows between pieces. */
  private shape(tile: Tile, index: number): void {
    tile.index = index;
    tile.canvas.style.top = `${this.tops[index]}px`;
    tile.canvas.style.height = `${this.tops[index + 1] - this.tops[index] + 0.5}px`;
  }

  private recycle(tile: Tile): void {
    this.tiles.delete(tile.index);
    tile.canvas.remove();
    this.spare.push(tile);
    if (this.spare.length > SPARE) this.spare.shift();
  }

  /** Draws in `delay` ms, or sooner if a draw is already due sooner. */
  private schedule(delay: number): void {
    if (this.el.hidden) return;
    const due = performance.now() + delay;
    if (this.timer) {
      if (due >= this.due) return;
      window.clearTimeout(this.timer);
    }
    this.due = due;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      this.drawSome();
    }, delay);
  }

  /**
   * Draws the pictures of the tiles there are, a few at a time unless `all`, those nearest the view first. A blank tile is drawn at
   * once; one that only shows an earlier layout of its piece waits until the pieces have been still for a moment (each drawing
   * reads the GPU back, and a document being laid out or typed into changes them many times a second).
   */
  private drawSome(all = false, onScreen?: number): void {
    if (this.el.hidden || !this.width) return;
    const dpr = window.devicePixelRatio || 1;
    const middle = this.scroll + this.el.clientHeight / 2;
    const wait = all ? 0 : this.changedAt + REDRAW_DELAY - performance.now();
    // With `onScreen` (the panel's height): only the blank tiles in sight, at once, and nothing is scheduled.
    if (onScreen !== undefined) {
      for (const tile of this.tiles.values()) {
        if (tile.blank && this.tops[tile.index + 1] > this.scroll && this.tops[tile.index] < this.scroll + onScreen) this.drawTile(tile, dpr);
      }
      return;
    }
    const stale = [...this.tiles.values()].filter((tile) => tile.blank || (tile.stale && wait <= 0));
    stale.sort((a, b) => Number(b.blank) - Number(a.blank) || Math.abs(this.tops[a.index] - middle) - Math.abs(this.tops[b.index] - middle));
    if (wait > 0 && [...this.tiles.values()].some((tile) => tile.stale && !tile.blank)) this.schedule(wait);
    let drawn = 0;
    let retry = false;
    for (const tile of stale) {
      if (drawn === BATCH && !all) return this.schedule(16);
      drawn++;
      if (!this.drawTile(tile, dpr)) retry = true;
    }
    if (retry) this.schedule(RETRY_MS);
  }

  /** Draws a tile's picture; false if it isn't ready yet (to be asked for again in a moment). */
  private drawTile(tile: Tile, dpr: number): boolean {
    const { width, height } = tile.piece;
    const w = Math.max(1, Math.round(this.width * dpr));
    const h = Math.max(1, Math.round((w * height) / Math.max(1, width)));
    const pixels = this.host.draw(tile.piece, w, h);
    if (pixels === undefined) return false;
    tile.stale = false;
    tile.blank = false;
    if (!pixels) return true;
    tile.canvas.width = w;
    tile.canvas.height = h;
    tile.canvas.getContext('2d')?.putImageData(new ImageData(pixels, w, h), 0, 0);
    return true;
  }

  // --- Pointer, wheel and keys ---------------------------------------------------------------

  private press(e: PointerEvent): void {
    if (e.button !== 0 || !this.pieces.length) return;
    // Like a scroll bar, a press leaves the keyboard in the document (preventDefault stops the press taking the focus).
    e.preventDefault();
    const rect = this.el.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const x = e.clientX - rect.left;
    // A heading's label: its heading goes to the top of the view.
    const label = (e.target as Element).closest?.('.wm-flowmap-label') as HTMLElement | null;
    if (label) {
      const heading = this.labels[Number(label.dataset.index)];
      if (heading) this.host.scrollTo(heading.y - this.viewHeight * 0.05);
      return;
    }
    const boxTop = toMap(this.pieces, this.tops, this.viewTop) - this.scroll;
    const boxHeight = this.box.offsetHeight;
    const boxLeft = this.box.offsetLeft;
    const boxWidth = this.box.offsetWidth;
    const across = this.across;
    const onBox = y >= boxTop && y <= boxTop + boxHeight && (!across || (x >= boxLeft && x <= boxLeft + boxWidth));
    // On the box, it is picked up where it was pressed; elsewhere it is brought there, centred on the pointer, and can be dragged on.
    if (onBox) {
      this.grab = y - boxTop;
      this.grabX = x - boxLeft;
    } else {
      this.grab = boxHeight / 2;
      this.grabX = boxWidth / 2;
      this.moveBox(y, x);
    }
    this.el.setPointerCapture(e.pointerId);
    this.el.classList.add('wm-flowmap-dragging');
  }

  private drag(e: PointerEvent): void {
    if (this.grab === null) return;
    const rect = this.el.getBoundingClientRect();
    this.moveBox(e.clientY - rect.top, e.clientX - rect.left);
  }

  private release(e: PointerEvent): void {
    if (this.grab === null) return;
    this.grab = null;
    this.el.classList.remove('wm-flowmap-dragging');
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);
  }

  /**
   * Scrolls the document so the box's top is where the pointer, less where it holds the box, is in the panel (and its left, for
   * a map that scrolls sideways too).
   */
  private moveBox(pointerY: number, pointerX = 0): void {
    const n = this.pieces.length;
    const first = this.pieces[0];
    const last = this.pieces[n - 1];
    if (!first || !last) return;
    const progress = progressForBox(pointerY - (this.grab ?? 0), this.box.offsetHeight, this.tops[n], this.el.clientHeight);
    const room = Math.max(0, last.y + last.height - first.y - this.viewHeight);
    const across = this.across;
    const left = across && this.width ? ((pointerX - this.grabX) / this.width) * across.total : undefined;
    this.host.scrollTo(first.y + progress * room, left);
  }

  /** How far Page Up and Down move: most of the view, or, where the box is only a place (a recording's), most of the panel's worth of map. */
  private pageStep(): number {
    if (this.viewHeight > 0) return this.viewHeight * 0.9;
    const n = this.pieces.length;
    const first = this.pieces[0];
    const last = this.pieces[n - 1];
    const mapHeight = this.tops[n] ?? 0;
    if (!first || !last || !mapHeight) return 0;
    return ((last.y + last.height - first.y) * Math.min(1, this.el.clientHeight / mapHeight)) * 0.9;
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.el.clientHeight : 1;
    this.host.scrollBy(e.deltaY * unit);
  }

  private key(e: KeyboardEvent): void {
    // Keys typed here stay here: the document's handlers listen on the window, and would take the arrows as moving the caret.
    e.stopPropagation();
    const first = this.pieces[0];
    const last = this.pieces.at(-1);
    let to: number | null = null;
    if (e.key === 'ArrowDown') this.host.scrollBy(ARROW_STEP);
    else if (e.key === 'ArrowUp') this.host.scrollBy(-ARROW_STEP);
    else if (e.key === 'ArrowRight' && this.across) this.host.scrollBy(0, ARROW_STEP);
    else if (e.key === 'ArrowLeft' && this.across) this.host.scrollBy(0, -ARROW_STEP);
    else if (e.key === 'PageDown') to = this.viewTop + this.pageStep();
    else if (e.key === 'PageUp') to = this.viewTop - this.pageStep();
    else if (e.key === 'Home' && first) to = first.y - this.viewHeight;
    else if (e.key === 'End' && last) to = last.y + last.height - this.viewHeight;
    else if (e.key === 'Escape') {
      this.host.focusEditor();
      return;
    } else return;
    e.preventDefault();
    if (to !== null) this.host.scrollTo(to, e.key === 'Home' && this.across ? 0 : undefined);
  }
}
