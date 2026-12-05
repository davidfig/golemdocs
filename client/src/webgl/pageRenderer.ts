import { packColor } from '@golemdocs/layout';
import { RectBatchRenderer, type RectBatch } from './shapes/rectBatch.ts';
import { ImageRenderer, type DrawImage } from './shapes/imageRenderer.ts';
import { RectRenderer } from './shapes/rectRenderer.ts';
import type { TextBatch } from './text/textBatch.ts';
import { TextRenderer } from './text/textRenderer.ts';
import { DARK_PAGE_RGB, type ForcedColors } from './program.ts';
import type { Camera } from '../view/camera.ts';
import type { GpuPage } from './gpuPage.ts';
import { shownBottom, shownTop, type Page } from '../document/arrange.ts';
import type { SelectionLayer } from './selectionLayer.ts';

const PAGE_COLOR = packColor(0xffffff);
const DARK_PAGE_COLOR = packColor(DARK_PAGE_RGB);
const PAGE_BORDER = packColor(0x000000, 0.18);
const PAGE_SHADOW = packColor(0x000000, 0.035);
const SHADOW_LAYERS = 4;

export interface FrameStats {
  pages: number;
  visiblePages: number;
  glyphs: number;
  drawCalls: number;
}

/**
 * Draws the pages overlapping the view, layer by layer across pages: sheets, images behind
 * text, shading, inline images, text, then lines (underlines, borders).
 */
/** Where a view's rectangle starts on the canvas (device pixels from its top-left), and the canvas's height (GL counts from the bottom). */
export interface PaneOrigin {
  x: number;
  y: number;
  canvasHeight: number;
}

export class PageRenderer {
  private readonly sheets: RectRenderer;
  private readonly rects: RectBatchRenderer;
  private readonly text: TextRenderer;
  private readonly visible: GpuPage[] = [];
  private readonly batches: TextBatch[] = [];
  images: ImageRenderer | null = null;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    /** The color behind the pages, 0-1 per channel (the app's comes from its color scheme, ui/theme.ts; the viewer's from its host). */
    private readonly deskColor: () => readonly [number, number, number],
  ) {
    this.sheets = new RectRenderer(gl);
    this.rects = new RectBatchRenderer(gl);
    this.text = new TextRenderer(gl);
  }

  /** Draw pages edge to edge with no shadow or border (Flow view). */
  flat = false;
  /** Pages touch (the space between them is hidden): a thin line marks each edge, with no shadow. */
  joined = false;
  /** The system's high contrast colors, when it asks for them (forced-colors): pages and text are drawn in them. */
  forced: ForcedColors | null = null;
  /** Empty sheets for pages not laid out yet (the page grid while a document loads), sorted by y like the pages. */
  blanks: readonly Page[] = [];
  /**
   * Focus mode: the part of each page the paragraph being written covers (page id, top and bottom in points from the page's top).
   * Everything else on the pages is faded toward the page's color. Null, or empty, fades nothing.
   */
  focusBand: readonly { page: number; top: number; bottom: number }[] | null = null;

  /**
   * `darkPages`: dark sheets with light letters (View › Color Scheme › Dark Pages); pictures of pages leave it off. `at`: where the
   * view's rectangle (the camera's size) starts on the canvas, in device pixels from its top-left, and the canvas's height: a
   * document pane drawn on the one canvas with others (docs/panes-stage-3.md); left out, the view is the whole canvas.
   */
  render(camera: Camera, pages: readonly GpuPage[], selection?: SelectionLayer, caretVisible = true, darkPages = false, at?: PaneOrigin): FrameStats {
    const gl = this.gl;
    // GL counts from the bottom of the canvas.
    const originX = at?.x ?? 0;
    const originY = at ? at.canvasHeight - at.y - camera.height : 0;
    this.rects.darkPages = darkPages;
    this.text.darkPages = darkPages;
    this.rects.forced = this.text.forced = this.forced;
    const scale = camera.scale;
    const left = camera.x;
    const top = camera.y;
    const right = left + camera.width / scale;
    const bottom = top + camera.height / scale;

    // Pages are sorted top to bottom (row-major), so binary search for the first in view.
    let lo = 0;
    let hi = pages.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (shownBottom(pages[mid]) < top) lo = mid + 1;
      else hi = mid;
    }
    this.visible.length = 0;
    for (let i = lo; i < pages.length && shownTop(pages[i]) < bottom; i++) {
      const page = pages[i];
      if (page.x < right && page.x + page.width > left && shownBottom(page) > top) this.visible.push(page);
    }

    gl.viewport(originX, originY, camera.width, camera.height);
    // Flow view has no pages to see: the whole window is the page's colour, above the start and past the end of the text too.
    const flatRgb = this.forced ? this.forced.page : darkPages ? DARK_PAGE_RGB : 0xffffff;
    const [r, g, b] = this.flat ? [((flatRgb >> 16) & 0xff) / 255, ((flatRgb >> 8) & 0xff) / 255, (flatRgb & 0xff) / 255] : this.deskColor();
    gl.clearColor(r, g, b, 1);
    // Only the view's rectangle is cleared: other panes on the canvas keep what they drew.
    if (at) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(originX, originY, camera.width, camera.height);
    }
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (at) gl.disable(gl.SCISSOR_TEST);

    // Sheets, snapped to whole device pixels so their edges stay crisp at any zoom.
    const sheets: Page[] = this.visible.slice();
    for (const blank of this.blanks) {
      if (blank.y >= bottom) break;
      if (blank.x < right && blank.x + blank.width > left && blank.y + blank.height > top) sheets.push(blank);
    }
    for (const page of sheets) {
      // Flow view: the sheet runs from edge to edge of the window, however wide the column on it (and while the text lags a zoom).
      const x0 = this.flat ? Math.min(Math.round((page.x - left) * scale), 0) : Math.round((page.x - left) * scale);
      const y0 = Math.round((shownTop(page) - top) * scale);
      const x1 = this.flat ? Math.max(Math.round((page.x + page.width - left) * scale), camera.width) : Math.round((page.x + page.width - left) * scale);
      const y1 = Math.round((shownBottom(page) - top) * scale);
      // A soft drop shadow: a few faint layers, each larger than the last, sinking below the sheet.
      for (let i = 0; !this.flat && i < SHADOW_LAYERS && !this.joined; i++) {
        const grow = (i + 1) * scale;
        this.sheets.add(x0 - grow, y0 - grow + 2 * scale, x1 - x0 + 2 * grow, y1 - y0 + 2 * grow, PAGE_SHADOW);
      }
      if (!this.flat) this.sheets.add(x0 - 1, y0 - 1, x1 - x0 + 2, y1 - y0 + 2, PAGE_BORDER);
      this.sheets.add(x0, y0, x1 - x0, y1 - y0, this.forced ? packColor(this.forced.page) : darkPages ? DARK_PAGE_COLOR : PAGE_COLOR);
    }
    this.sheets.flush(camera.width, camera.height);

    let drawCalls = 0;
    let glyphs = 0;
    if (this.visible.some((p) => p.shown)) {
      // Pages shown only in part (their margins hidden) overlap: each is drawn on its own, clipped to the part shown.
      const all = this.visible.slice();
      gl.enable(gl.SCISSOR_TEST);
      for (const page of all) {
        const y0 = Math.max(0, Math.round((shownTop(page) - top) * scale));
        const y1 = Math.min(camera.height, Math.round((shownBottom(page) - top) * scale));
        if (y1 <= y0) continue;
        gl.scissor(originX, originY + camera.height - y1, camera.width, y1 - y0);
        this.visible.length = 0;
        this.visible.push(page);
        const drawn = this.content(camera, selection, caretVisible);
        drawCalls += drawn.drawCalls;
        glyphs += drawn.glyphs;
      }
      gl.disable(gl.SCISSOR_TEST);
      this.visible.length = 0;
      this.visible.push(...all);
    } else {
      const drawn = this.content(camera, selection, caretVisible);
      drawCalls = drawn.drawCalls;
      glyphs = drawn.glyphs;
    }

    if (this.focusBand?.length) drawCalls += this.fade(camera, darkPages);

    return { pages: pages.length, visiblePages: this.visible.length, glyphs, drawCalls };
  }

  /** Focus mode: covers the visible pages, except the band of the paragraph being written, with their own color, mostly opaque. */
  private fade(camera: Camera, darkPages: boolean): number {
    const band = this.focusBand!;
    const scale = camera.scale;
    // High contrast keeps the text readable: a lighter fade, so faded text still meets the system's contrast.
    const color = this.forced ? packColor(this.forced.page, 0.45) : packColor(darkPages ? DARK_PAGE_RGB : 0xffffff, 0.7);
    const cover = (page: Page, from: number, to: number) => {
      const y0 = Math.max(0, Math.round((page.y + from - camera.y) * scale));
      const y1 = Math.min(camera.height, Math.round((page.y + to - camera.y) * scale));
      if (y1 <= y0) return;
      const x0 = this.flat ? 0 : Math.max(0, Math.round((page.x - camera.x) * scale));
      const x1 = this.flat ? camera.width : Math.min(camera.width, Math.round((page.x + page.width - camera.x) * scale));
      this.sheets.add(x0, y0, x1 - x0, y1 - y0, color);
    };
    for (const page of this.visible) {
      const parts = band.filter((b) => b.page === page.id).sort((a, b) => a.top - b.top);
      let y = shownTop(page) - page.y;
      for (const part of parts) {
        cover(page, y, part.top);
        y = Math.max(y, part.bottom);
      }
      cover(page, y, shownBottom(page) - page.y);
    }
    this.sheets.flush(camera.width, camera.height);
    return 1;
  }

  /** Draws what is on the visible pages, over their sheets. */
  private content(camera: Camera, selection: SelectionLayer | undefined, caretVisible: boolean): { drawCalls: number; glyphs: number } {
    const images = (behind: boolean): DrawImage[] =>
      this.visible.flatMap((p) =>
        p.images.filter((i) => i.behind === behind).map((i) => ({ ...i, x: p.x + i.x, y: p.y + i.y })),
      );
    this.images?.render(camera, images(true));
    let drawCalls = this.rects.render(camera, this.visible.flatMap((p): RectBatch[] => p.background));
    if (selection) drawCalls += this.rects.render(camera, selection.changesFor(this.visible));
    if (selection) drawCalls += this.rects.render(camera, selection.highlightsFor(this.visible));
    this.images?.render(camera, images(false));

    // Group text by face across pages so each atlas is bound once per frame; layers keep their order (text over other text).
    this.batches.length = 0;
    for (const page of this.visible) this.batches.push(...page.text);
    this.batches.sort((a, b) => a.layer - b.layer || a.face.id - b.face.id);
    const text = this.text.render(camera, this.batches);
    drawCalls += text.drawCalls + this.rects.render(camera, this.visible.flatMap((p) => p.foreground));
    if (selection) drawCalls += this.rects.render(camera, selection.squigglesFor(this.visible));
    if (selection) drawCalls += this.rects.render(camera, selection.removedFor(this.visible));
    if (selection) drawCalls += this.rects.render(camera, selection.remoteFor(this.visible));
    if (selection && caretVisible) drawCalls += this.rects.render(camera, selection.caretFor(this.visible));

    return { drawCalls, glyphs: text.glyphs };
  }
}
