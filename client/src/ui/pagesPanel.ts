// The pages panel: a column of thumbnails to the left of the document, one per page, shown beside
// the editor so the document can be edited while it is open. A click goes to the page, and the page
// in view is the one marked. On a PDF the pages can also be dragged into a new order and deleted
// (the buttons on each, or the Delete key), in Fill In and Edit PDF alike; anywhere else the panel
// is for looking and moving around.
//
// Only the pages scrolled into the panel (and a little either side) have an item: a book of tens of thousands of pages made one
// for every page, which took a gigabyte and stopped the tab for minutes. Where every item sits is worked out from the page sizes
// (thumbList.ts), a tall invisible sizer gives the list its full height, and items are placed over it as it scrolls, recycled when
// they leave. Each item says which page of how many it is (aria-posinset, aria-setsize), so a screen reader still hears the whole
// list. The focused item and the one being dragged are kept while they are scrolled away, so neither the focus nor a drag is lost.
// Thumbnails are drawn lazily, only for the items there are.
//
// A picture or drawing zoomed in has a box on its thumbnail over the part in view (`setViewBox`), and a press or drag on the
// thumbnail moves the view there (`PagesPanelHost.pan`), as a navigator does. It is only seen: the view is moved from the keyboard
// in the picture itself.

import { t } from '../i18n/index.ts';
import { h, toggleClass } from './dom.ts';
import { dropSlot, moveTarget } from './pageOrder.ts';
import { itemTops, itemsBetween } from './thumbList.ts';
import './pagesPanel.css';

/** What the panel needs to know about a page. The object itself identifies it: a page that is replaced is a new object. */
export interface PanelPage {
  readonly width: number;
  readonly height: number;
  /** Left out of a show (a hidden slide): said beside its number and in its name. */
  readonly hidden?: boolean;
}

export interface PagesPanelHost {
  /** Scrolls the document to page `index`. */
  go(index: number): void;
  /** The page's thumbnail; null if it can't be drawn, undefined if it isn't ready yet (asked again in a moment). */
  draw(page: PanelPage, width: number, height: number): Uint8ClampedArray<ArrayBuffer> | null | undefined;
  /** Page `index` is dragged to `to`, an index of the new order. */
  move(index: number, to: number): void;
  remove(index: number): void;
  /** Gives the keyboard back to the document. */
  focusEditor(): void;
  /** Moves the view so its middle is at (`fx`, `fy`), fractions of page `index` across and down (a press on its view box's thumbnail). */
  pan?(index: number, fx: number, fy: number): void;
}

/** The part of a page in view, as fractions of its width and height (0 to 1). */
export interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Item {
  el: HTMLLIElement;
  canvas: HTMLCanvasElement;
  /** The box over the part of the page in view (see setViewBox). */
  box: HTMLElement;
  label: HTMLElement;
  remove: HTMLButtonElement;
  page: PanelPage;
  /** Its place in the list. */
  index: number;
  /** What is on the canvas is out of date. */
  stale: boolean;
}

/** How much narrower than the list a thumbnail is: the frame's width is the item's less this (see .wm-pages-frame). */
const FRAME_INSET = 48;
/** An item's height besides its thumbnail (padding, the frame's border, the gap, the number), until one is measured. */
const CHROME = 36;
/** The list's padding at its top and bottom (see .wm-pages-list). */
const PADDING = 10;
/** How far past the top and bottom of the panel items are made, so they are drawn before they are scrolled to. */
const OVERSCAN = 300;
/** Items kept for reuse when they are scrolled away. */
const SPARE = 32;
/** How soon a thumbnail that wasn't ready is asked for again. */
const RETRY_MS = 50;
/** Thumbnails drawn at once, before giving the editor a turn. */
const BATCH = 2;
/** How long a document must stay unchanged before the thumbnails of pages that changed are redrawn: each redraw reads the GPU back, which stalls typing. */
const REDRAW_DELAY = 250;

export class PagesPanel {
  readonly el = h('aside', { class: 'wm-pages', attrs: { 'aria-label': t('panels.pages.label') } });
  private readonly list = h('ol', { class: 'wm-pages-list', attrs: { role: 'listbox', 'aria-label': t('panels.pages.list') } });
  /** Gives the list the height of all its items, most of which are not there. */
  private readonly sizer = h('li', { class: 'wm-pages-sizer', attrs: { role: 'presentation', 'aria-hidden': 'true' } });
  private pages: readonly PanelPage[] = [];
  /** Where each item starts (see itemTops), for `pages`. */
  private tops: Float64Array<ArrayBuffer> = new Float64Array(16);
  private thumbWidth = 0;
  private chrome = CHROME;
  private measured = false;
  /** The items there are, by their place in the list. */
  private readonly shown = new Map<number, Item>();
  private readonly spare: Item[] = [];
  /** The pages last given while the panel was hidden: nothing is built for them until it is shown. */
  private unshown: readonly PanelPage[] | null = null;
  private current = -1;
  private editable = false;
  private timer = 0;
  private frame = 0;
  private dragFrom = -1;
  private dropAt: { item: Item; after: boolean } | null = null;
  /** The page with a view box, and the box (null: none). */
  private viewBox: { index: number; box: ViewBox } | null = null;
  /** A press on a thumbnail moved the view: the click that ends it doesn't also go to the page. */
  private panned = false;
  /** Flow's map (flowMap.ts), shown in place of the list while `mapMode`. */
  private readonly maps: HTMLElement[] = [];
  private mapMode = false;

  constructor(private readonly host: PagesPanelHost) {
    this.el.hidden = true;
    this.list.append(this.sizer);
    this.el.append(this.list);
    // Keys typed here stay here: the document's handlers listen on the window, and would take Delete and the arrows as edits.
    this.el.addEventListener('keydown', (e) => this.key(e));
    this.list.addEventListener('dragover', (e) => this.dragOver(e));
    this.list.addEventListener('drop', (e) => this.drop(e));
    this.list.addEventListener('dragleave', (e) => {
      if (!this.list.contains(e.relatedTarget as Node | null)) this.clearDrop();
    });
    this.list.addEventListener('scroll', () => this.placeSoon(), { passive: true });
    // A wider panel has wider thumbnails (so every item moves), a taller one shows more of them.
    new ResizeObserver(() => this.relayout()).observe(this.list);
  }

  get visible(): boolean {
    return !this.el.hidden;
  }

  /** The list of pages is out of sight: the panel is hidden, or shows Flow's map instead. Nothing is built or drawn for it then. */
  private get idle(): boolean {
    return this.el.hidden || this.mapMode;
  }

  setVisible(visible: boolean): void {
    if (this.el.hidden === !visible) return;
    this.el.hidden = !visible;
    if (visible) this.wake();
  }

  /**
   * Puts a map in the panel, to be shown in place of the list (see setMapMode): Flow's, and those of what has no pages (a text
   * file's, a workbook's, a recording's). Each shows and hides itself; at most one shows at a time.
   */
  attachMap(map: HTMLElement): void {
    this.maps.push(map);
    this.el.append(map);
  }

  /** F6 brings the keyboard here: to the map that shows (false otherwise, for the region's first control). */
  focusMap(): boolean {
    const map = this.maps.find((m) => !m.hidden);
    if (!this.mapMode || !map || this.el.hidden) return false;
    map.focus();
    return document.activeElement === map;
  }

  /** Shows Flow's map in place of the list of pages (the map shows and hides itself; see FlowMap.setVisible). */
  setMapMode(on: boolean): void {
    if (on === this.mapMode) return;
    this.mapMode = on;
    this.list.hidden = on;
    if (!this.idle) this.wake();
  }

  /** The list comes into sight: it is built for the pages given while it was out of it. */
  private wake(): void {
    if (this.idle) return;
    const waiting = this.unshown;
    this.unshown = null;
    if (waiting) this.update(waiting);
    else this.relayout();
    this.schedule(0);
  }

  /** Whether the pages can be dragged and deleted. */
  setEditable(editable: boolean): void {
    if (editable === this.editable) return;
    this.editable = editable;
    this.list.classList.toggle('wm-pages-editable', editable);
    for (const item of this.shown.values()) item.el.draggable = editable;
  }

  /**
   * The pages, in order. Thumbnails of pages that are the same objects as before are kept. A hidden panel only remembers them: a
   * document being laid out sends this after every slice of pages, which for thousands of pages is too much to build for nobody to see.
   */
  setPages(pages: readonly PanelPage[]): void {
    if (this.idle) {
      this.unshown = pages;
      return;
    }
    this.update(pages);
  }

  private update(pages: readonly PanelPage[]): void {
    const count = this.pages.length;
    this.pages = pages;
    // A page that moved to the place of another item (slides put in order, a page added or deleted before it) takes its picture
    // along at once. It is copied first, since the item it was on may be about to take another page's.
    const byPage = new Map<PanelPage, Item>();
    for (const item of this.shown.values()) byPage.set(item.page, item);
    const moved = new Map<Item, { picture: HTMLCanvasElement; stale: boolean }>();
    for (const [index, item] of this.shown) {
      const page = pages[index];
      const from = page && page !== item.page ? byPage.get(page) : undefined;
      if (!from || !from.canvas.width || !from.canvas.height) continue;
      const picture = document.createElement('canvas');
      picture.width = from.canvas.width;
      picture.height = from.canvas.height;
      picture.getContext('2d')?.drawImage(from.canvas, 0, 0);
      moved.set(item, { picture, stale: from.stale });
    }
    // Pages put in order, added or deleted: an item whose page went elsewhere and whose new page has no picture yet is cleared
    // rather than showing another page's, and the strip is drawn at once.
    const reordered = moved.size > 0 || pages.length !== count;
    const remaining = reordered ? new Set(pages) : null;
    let cleared = false;
    // Any other item whose page changed (typing) takes the page now in its place, keeping its old thumbnail until the new one
    // is drawn.
    for (const [index, item] of this.shown) {
      const page = pages[index];
      if (!page) this.recycle(item);
      else if (page !== item.page) {
        const was = item.page;
        item.page = page;
        item.stale = true;
        const copy = moved.get(item);
        if (copy) {
          item.canvas.width = copy.picture.width;
          item.canvas.height = copy.picture.height;
          item.canvas.getContext('2d')?.drawImage(copy.picture, 0, 0);
          item.stale = copy.stale;
        } else if (remaining?.has(was)) {
          item.canvas.width = item.canvas.width; // clears the picture of the page that went elsewhere
          cleared = true;
        }
        this.shape(item);
        this.number(item, index);
      }
      if (page) item.el.setAttribute('aria-setsize', String(pages.length));
    }
    this.list.classList.toggle('wm-pages-single', pages.length < 2);
    if (this.current >= pages.length) this.current = -1;
    this.relayout();
    this.schedule(moved.size || cleared ? 0 : REDRAW_DELAY, true);
  }

  /** Every thumbnail is drawn again (a font or picture they use has arrived since they were drawn). */
  refresh(): void {
    for (const item of this.shown.values()) item.stale = true;
    this.forgetSpare();
    this.schedule(REDRAW_DELAY);
  }

  /** Every thumbnail is drawn again at once in the new colors (Dark Pages turned on or off); items made later are drawn new anyway. */
  recolor(): void {
    for (const item of this.shown.values()) item.stale = true;
    this.forgetSpare();
    this.drawSome(true);
  }

  /** Items kept for reuse would come back with pictures drawn before a change: they are let go. */
  private forgetSpare(): void {
    this.spare.length = 0;
  }

  /** The part of page `index` in view, shown as a box on its thumbnail; null for none (all of it is in view). */
  setViewBox(index: number, box: ViewBox | null): void {
    const was = this.viewBox;
    if (!box && !was) return;
    if (box && was && was.index === index && was.box.x === box.x && was.box.y === box.y && was.box.width === box.width && was.box.height === box.height) return;
    this.viewBox = box && { index, box };
    for (const item of this.shown.values()) this.showBox(item);
  }

  private showBox(item: Item): void {
    const view = this.viewBox?.index === item.index ? this.viewBox.box : null;
    item.box.hidden = !view;
    item.el.classList.toggle('wm-pages-navigating', !!view);
    if (!view) return;
    const x = Math.max(0, view.x);
    const y = Math.max(0, view.y);
    item.box.style.left = `${x * 100}%`;
    item.box.style.top = `${y * 100}%`;
    item.box.style.width = `${(Math.min(1, view.x + view.width) - x) * 100}%`;
    item.box.style.height = `${(Math.min(1, view.y + view.height) - y) * 100}%`;
  }

  /** The page in view. Scrolls the panel to it, unless the pointer is in the panel (where it is being scrolled by hand). */
  setCurrent(index: number): void {
    if (index === this.current) return;
    this.current = index;
    this.mark();
    if (!this.el.matches(':hover')) this.reveal(index);
  }

  // --- Placing items ---------------------------------------------------------------------

  /** Works out where every item goes (the thumbnails' width may have changed) and places the ones in view. */
  private relayout(): void {
    if (this.idle) return;
    const width = this.list.clientWidth;
    if (!width) return;
    this.thumbWidth = Math.max(1, width - FRAME_INSET);
    this.tops = itemTops(this.pages, this.thumbWidth, this.chrome, PADDING, this.tops);
    this.sizer.style.height = `${Math.max(0, this.tops[this.pages.length] - PADDING)}px`;
    this.place();
  }

  private placeSoon(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.place();
    });
  }

  /** Makes the items for the pages in view (and a little either side), and lets the others go. */
  private place(): void {
    if (this.idle) return;
    const top = this.list.scrollTop;
    const { first, last } = itemsBetween(this.tops, this.pages.length, top - OVERSCAN, top + this.list.clientHeight + OVERSCAN);
    // The focused item and the one being dragged stay, wherever they are scrolled to.
    const kept = (index: number) => index === this.dragFrom || this.shown.get(index)?.el.contains(document.activeElement) === true;
    for (const [index, item] of this.shown) if ((index < first || index >= last) && !kept(index)) this.recycle(item);
    let made = false;
    for (let index = first; index < last; index++) {
      if (this.shown.has(index)) continue;
      this.make(index);
      made = true;
    }
    for (const [index, item] of this.shown) item.el.style.top = `${this.tops[index]}px`;
    if (made) {
      if (!this.measured) this.measure();
      this.schedule(0);
    }
  }

  /** Measures what an item takes besides its thumbnail, once, and places the items again if the guess was off. */
  private measure(): void {
    const item = this.shown.values().next().value;
    if (!item) return;
    const whole = item.el.getBoundingClientRect().height;
    const thumb = item.canvas.getBoundingClientRect().height;
    if (!whole || !thumb) return;
    this.measured = true;
    const chrome = whole - thumb;
    if (Math.abs(chrome - this.chrome) < 0.5) return;
    this.chrome = chrome;
    this.relayout();
  }

  /** Scrolls the list just enough to show item `index` whole. */
  private reveal(index: number): void {
    if (index < 0 || index >= this.pages.length || this.idle) return;
    const top = this.tops[index];
    const bottom = this.tops[index + 1];
    const view = this.list.clientHeight;
    if (top < this.list.scrollTop) this.list.scrollTop = top - PADDING;
    else if (bottom > this.list.scrollTop + view) this.list.scrollTop = bottom - view + PADDING;
    this.place();
  }

  // --- Items -----------------------------------------------------------------------------

  private make(index: number): Item {
    const item = this.spare.pop() ?? this.create();
    if (item.page !== this.pages[index]) {
      item.canvas.width = item.canvas.width; // clears another page's picture
      item.stale = true;
    }
    item.page = this.pages[index];
    item.el.draggable = this.editable;
    this.shape(item);
    this.number(item, index);
    toggleClass(item.el, 'wm-pages-current', index === this.current);
    item.el.setAttribute('aria-selected', String(index === this.current));
    this.showBox(item);
    // In the list in page order, so the items read (and are found) in order.
    let before: Item | null = null;
    for (const [other, shown] of this.shown) if (other > index && (!before || other < before.index)) before = shown;
    this.list.insertBefore(item.el, before ? before.el : null);
    this.shown.set(index, item);
    return item;
  }

  private recycle(item: Item): void {
    this.shown.delete(item.index);
    if (this.dropAt?.item === item) this.clearDrop();
    item.el.remove();
    item.el.classList.remove('wm-pages-dragging');
    if (this.spare.length < SPARE) this.spare.push(item);
  }

  private create(): Item {
    const canvas = h('canvas', { class: 'wm-pages-thumb' });
    const label = h('span', { class: 'wm-pages-number' });
    const remove = h('button', { class: 'wm-pages-delete', text: '×', attrs: { type: 'button', tabindex: '-1' } });
    const box = h('div', { class: 'wm-pages-viewbox', attrs: { 'aria-hidden': 'true', hidden: '' } });
    const frame = h('div', { class: 'wm-pages-frame' }, canvas, box, remove);
    const el = h('li', { class: 'wm-pages-item', attrs: { role: 'option', tabindex: '-1' } }, frame, label);
    const item: Item = { el, canvas, box, label, remove, page: { width: 0, height: 0 }, index: -1, stale: true };
    el.addEventListener('click', () => {
      if (this.panned) {
        this.panned = false;
        return;
      }
      this.host.go(item.index);
    });
    // On a thumbnail with a view box: a press brings the view there, and a drag moves it on (the keyboard stays in the picture).
    const panAt = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      this.host.pan?.(item.index, Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)));
    };
    frame.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.viewBox?.index !== item.index || !this.host.pan || (e.target as Element).closest('.wm-pages-delete')) return;
      e.preventDefault();
      this.panned = true;
      frame.setPointerCapture(e.pointerId);
      panAt(e);
      const move = (ev: PointerEvent) => panAt(ev);
      const end = () => {
        frame.removeEventListener('pointermove', move);
        frame.removeEventListener('pointerup', end);
        frame.removeEventListener('pointercancel', end);
      };
      frame.addEventListener('pointermove', move);
      frame.addEventListener('pointerup', end);
      frame.addEventListener('pointercancel', end);
    });
    el.addEventListener('dragstart', (e) => {
      if (!this.editable) return e.preventDefault();
      this.dragFrom = item.index;
      e.dataTransfer?.setData('text/plain', String(this.dragFrom));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      el.classList.add('wm-pages-dragging');
    });
    el.addEventListener('dragend', () => {
      el.classList.remove('wm-pages-dragging');
      this.dragFrom = -1;
      this.clearDrop();
      this.place(); // it may have been kept only for the drag
    });
    remove.addEventListener('click', (e) => {
      e.stopPropagation();
      this.host.remove(item.index);
    });
    return item;
  }

  /** Gives the thumbnail the page's shape. */
  private shape(item: Item): void {
    const { width, height } = item.page;
    item.canvas.style.aspectRatio = `${width} / ${height}`;
  }

  private number(item: Item, index: number): void {
    item.index = index;
    const hidden = item.page.hidden === true;
    item.label.textContent = hidden ? t('panels.pages.numberHidden', { number: index + 1 }) : String(index + 1);
    item.el.setAttribute('aria-label', t(hidden ? 'panels.pages.pageHidden' : 'panels.pages.page', { number: index + 1 }));
    item.el.setAttribute('aria-posinset', String(index + 1));
    item.el.setAttribute('aria-setsize', String(this.pages.length));
    item.remove.setAttribute('aria-label', t('panels.pages.delete', { number: index + 1 }));
    item.remove.title = t('panels.pages.delete', { number: index + 1 });
  }

  private mark(): void {
    for (const [index, item] of this.shown) {
      toggleClass(item.el, 'wm-pages-current', index === this.current);
      item.el.setAttribute('aria-selected', String(index === this.current));
    }
  }

  // --- Drawing ----------------------------------------------------------------------------

  /** Draws after `delay`; with `restart`, a wait already under way starts over (so a run of edits draws once, after it). */
  private schedule(delay: number, restart = false): void {
    if (this.idle) return;
    if (this.timer) {
      if (!restart) return;
      window.clearTimeout(this.timer);
    }
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      this.drawSome();
    }, delay);
  }

  /** Draws the stale thumbnails of the items there are, a few at a time unless `all`. */
  private drawSome(all = false): void {
    if (this.idle) return;
    const dpr = window.devicePixelRatio || 1;
    let drawn = 0;
    let retry = false;
    for (const item of this.shown.values()) {
      if (!item.stale) continue;
      if (drawn === BATCH && !all) return this.schedule(16);
      drawn++;
      const { width, height } = item.page;
      const w = Math.max(1, Math.round(Math.max(40, this.thumbWidth) * dpr));
      const h = Math.max(1, Math.round((w * height) / Math.max(1, width)));
      const pixels = this.host.draw(item.page, w, h);
      if (pixels === undefined) {
        retry = true;
        continue;
      }
      item.stale = false;
      if (!pixels) continue;
      item.canvas.width = w;
      item.canvas.height = h;
      item.canvas.getContext('2d')?.putImageData(new ImageData(pixels, w, h), 0, 0);
    }
    if (retry) this.schedule(RETRY_MS);
  }

  // --- Keys ------------------------------------------------------------------------------------

  /** The place of the focused item, or -1. */
  private focused(): number {
    for (const [index, item] of this.shown) if (item.el === document.activeElement) return index;
    return -1;
  }

  /** Focuses item `index` (clamped to the list), scrolling it into view and making it if it isn't there. */
  private focus(index: number): void {
    if (!this.pages.length) return;
    const i = Math.max(0, Math.min(this.pages.length - 1, index));
    this.reveal(i);
    (this.shown.get(i) ?? this.make(i)).el.focus();
  }

  private key(e: KeyboardEvent): void {
    // Tab moves the focus on, as the browser does: the document's handlers on the window would take it as typing a tab.
    if (e.key === 'Tab') {
      e.stopPropagation();
      return;
    }
    const index = this.focused();
    if (index < 0 && !(e.target instanceof HTMLElement && this.list.contains(e.target))) return;
    e.stopPropagation();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      if (e.altKey && this.editable && index >= 0) {
        const to = index + step;
        if (to >= 0 && to < this.pages.length) {
          this.host.move(index, to);
          // The panel is rebuilt when the document comes back with its pages; the focus follows the page.
          window.setTimeout(() => this.focus(to), 0);
        }
      } else this.focus(index + step);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      this.focus(e.key === 'Home' ? 0 : this.pages.length - 1);
    } else if (e.key === 'Enter' && index >= 0) {
      e.preventDefault();
      this.host.go(index);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.editable && index >= 0 && this.pages.length > 1) {
      e.preventDefault();
      this.host.remove(index);
      window.setTimeout(() => this.focus(index), 0);
    } else if (e.key === 'Escape') {
      this.host.focusEditor();
    }
  }

  // --- Dragging pages --------------------------------------------------------------------

  /** The items there are, in page order. */
  private inOrder(): Item[] {
    return [...this.shown.values()].sort((a, b) => a.index - b.index);
  }

  private dragOver(e: DragEvent): void {
    if (this.dragFrom < 0 || !this.editable) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    // Among the items there are: the list scrolls under a drag held near its edge, making the ones further on.
    const items = this.inOrder();
    const slot = dropSlot(
      items.map((i) => {
        const r = i.el.getBoundingClientRect();
        return r.top + r.height / 2;
      }),
      e.clientY,
    );
    this.clearDrop();
    const after = slot === items.length;
    const item = items[after ? slot - 1 : slot];
    if (!item) return;
    this.dropAt = { item, after };
    item.el.classList.add(after ? 'wm-pages-drop-after' : 'wm-pages-drop-before');
  }

  private drop(e: DragEvent): void {
    if (this.dragFrom < 0 || !this.dropAt) return;
    e.preventDefault();
    const slot = this.dropAt.item.index + (this.dropAt.after ? 1 : 0);
    const from = this.dragFrom;
    this.clearDrop();
    this.dragFrom = -1;
    const to = moveTarget(from, slot);
    if (to !== from) this.host.move(from, to);
  }

  private clearDrop(): void {
    this.dropAt?.item.el.classList.remove('wm-pages-drop-before', 'wm-pages-drop-after');
    this.dropAt = null;
  }
}
