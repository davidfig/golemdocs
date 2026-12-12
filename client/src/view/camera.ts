/** CSS pixels per point at 100% zoom (Word: 1pt = 1/72in, 96 CSS px per inch). */
export const CSS_PX_PER_POINT = 96 / 72;

/** A zoom as the percentage shown: whole numbers, with a decimal below 10% (a sheet zooms out to 0.1%). */
/**
 * Where a zoom from a menu, a key or the zoom box is centred: on the caret while it is in view (as Word and Pages keep the selection
 * in view), else on the middle of the view. All in CSS pixels from the view's top left.
 */
export function zoomAnchor(caret: { x: number; y: number } | null, width: number, height: number): { x: number; y: number } {
  return caret && caret.x >= 0 && caret.x <= width && caret.y >= 0 && caret.y <= height ? caret : { x: width / 2, y: height / 2 };
}

export const zoomPercent = (zoom: number): number => (zoom >= 0.1 ? Math.round(zoom * 100) : Math.round(zoom * 1000) / 10);

/** The smallest a page is drawn by View › Zoom › All Pages, in CSS px tall: about an inch, still a page at a glance. */
export const MIN_PAGE_CSS = 96;

/**
 * Maps document space (points, y down) to the canvas. Changing it never touches glyph
 * buffers, only uniforms, which is what makes zoom and scroll cheap.
 */
export class Camera {
  /** Document point shown at the canvas's top-left corner. */
  x = 0;
  y = 0;
  /** 1 = 100%. */
  zoom = 1;
  minZoom = 0.01;
  maxZoom = 64;
  /** Canvas size in device pixels, and device pixels per CSS pixel. */
  width = 1;
  height = 1;
  dpr = 1;
  /** Whether the view may scroll until the end of the document is half a screen up from the bottom (an option; on by default in the app). */
  scrollPastEnd = false;

  /** Device pixels per document point. */
  get scale(): number {
    return this.zoom * CSS_PX_PER_POINT * this.dpr;
  }

  /** Zooms by `factor`, keeping the document point under (cssX, cssY) fixed on screen. */
  zoomAt(cssX: number, cssY: number, factor: number): void {
    const before = this.toDocument(cssX, cssY);
    this.zoom = Math.min(Math.max(this.zoom * factor, this.minZoom), this.maxZoom);
    const after = this.toDocument(cssX, cssY);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
  }

  /** Scrolls by a distance in CSS pixels. */
  panBy(cssDx: number, cssDy: number): void {
    const pointsPerCss = 1 / (this.zoom * CSS_PX_PER_POINT);
    this.x += cssDx * pointsPerCss;
    this.y += cssDy * pointsPerCss;
  }

  /** Zooms and scrolls so a document rectangle fills the view (CSS size), with padding in CSS px. */
  fit(bounds: { x: number; y: number; width: number; height: number }, cssWidth: number, cssHeight: number, padding = 24): void {
    const zoomX = (cssWidth - padding * 2) / (bounds.width * CSS_PX_PER_POINT);
    const zoomY = (cssHeight - padding * 2) / (bounds.height * CSS_PX_PER_POINT);
    this.zoom = Math.min(Math.max(Math.min(zoomX, zoomY), this.minZoom), this.maxZoom);
    const pointsPerCss = 1 / (this.zoom * CSS_PX_PER_POINT);
    this.x = bounds.x + bounds.width / 2 - (cssWidth / 2) * pointsPerCss;
    this.y = bounds.y + bounds.height / 2 - (cssHeight / 2) * pointsPerCss;
  }

  /**
   * View › Zoom › All Pages: fits every page in the view, unless that would make a page smaller than `minPageCss` CSS px tall (a
   * long document would be a strip of specks). Then it zooms out only that far, around `around` (the page being read), so the view
   * shows as many pages as fit and keeps the place.
   */
  fitAll(bounds: { x: number; y: number; width: number; height: number }, around: { x: number; y: number; width: number; height: number } | null, cssWidth: number, cssHeight: number, minPageCss = MIN_PAGE_CSS): void {
    this.fit(bounds, cssWidth, cssHeight);
    if (!around) return;
    const smallest = Math.min(Math.max(minPageCss / (around.height * CSS_PX_PER_POINT), this.minZoom), this.maxZoom);
    if (this.zoom >= smallest) return;
    this.zoom = smallest;
    const pointsPerCss = 1 / (this.zoom * CSS_PX_PER_POINT);
    this.x = bounds.x + bounds.width / 2 - (cssWidth / 2) * pointsPerCss;
    this.y = around.y + around.height / 2 - (cssHeight / 2) * pointsPerCss;
  }

  /**
   * Keeps the view over the document: per axis the view may extend at most `padding` CSS px past
   * `bounds` (`paddingX` sideways, if given), and a document smaller than the view is centered instead
   * (unless `scrollPastEnd` lets the view run half a screen past the end, which then wins). With `top`, pages shorter than the view
   * sit at its top (below `padding`) rather than in the middle, as a document's do: on a phone, a page fitted to the width is far
   * shorter than the screen, and centring it left a wide empty band under the toolbar.
   */
  clamp(bounds: { x: number; y: number; width: number; height: number }, cssWidth: number, cssHeight: number, padding = 24, paddingX = padding, top = false): void {
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const pointsPerCss = 1 / (this.zoom * CSS_PX_PER_POINT);
    this.x = clampAxis(this.x, bounds.x, bounds.width, cssWidth * pointsPerCss, paddingX * pointsPerCss);
    const view = cssHeight * pointsPerCss;
    const pad = padding * pointsPerCss;
    this.y = top && axisRoom(bounds.height, view, pad) < 0 ? bounds.y - pad : clampAxis(this.y, bounds.y, bounds.height, view, pad, this.scrollPastEnd ? 0.5 : 0);
  }

  /**
   * Flow view: the text is a column centred across the view, never scrolled sideways, and is never centred up and down however
   * short it is (each new line would move it). Its start stays at the top of the view, below `padding` CSS px, and (with `pastEnd`,
   * Scroll Past End by default) its end may come up to halfway. Typewriter scrolling keeps the line being written `typewriter` of the
   * way down the view (0.5 is the middle), so there the start may come down that far, and the end may come up that far. With
   * `across` (typewriter scrolling that keeps the caret still sideways too) the column moves across instead of staying centred: any
   * point of it may come to the middle of the view, and no further.
   */
  clampFlow(bounds: { x: number; y: number; width: number; height: number }, cssWidth: number, cssHeight: number, pastEnd = this.scrollPastEnd, typewriter: number | false = false, padding = 24, across = false): void {
    const pointsPerCss = 1 / (this.zoom * CSS_PX_PER_POINT);
    const view = cssHeight * pointsPerCss;
    const half = (cssWidth * pointsPerCss) / 2;
    if (across && typewriter !== false) this.x = Math.min(Math.max(this.x, bounds.x - half), bounds.x + bounds.width - half);
    else this.x = bounds.x + bounds.width / 2 - half;
    if (bounds.height <= 0) return;
    const end = bounds.y + bounds.height;
    const endAt = Math.min(pastEnd ? 0.5 : 1, typewriter === false ? 1 : typewriter);
    this.y = clampFlowAxis(this.y, bounds.y, end, view, endAt, typewriter === false ? padding * pointsPerCss : view * typewriter);
  }

  /**
   * Keeps the view over text that starts at the top-left corner, as a text file does: the view never shows anything before `bounds`,
   * may run `padding` CSS px past its end, and text smaller than the view sits at its start rather than in the middle.
   */
  clampToStart(bounds: { x: number; y: number; width: number; height: number }, cssWidth: number, cssHeight: number, padding = 24): void {
    const pointsPerCss = 1 / (this.zoom * CSS_PX_PER_POINT);
    this.x = clampAxisToStart(this.x, bounds.x, bounds.width, cssWidth * pointsPerCss, padding * pointsPerCss);
    this.y = clampAxisToStart(this.y, bounds.y, bounds.height, cssHeight * pointsPerCss, padding * pointsPerCss, this.scrollPastEnd ? 0.5 : 0);
  }

  /**
   * How many CSS px `clamp` (with the same `paddingX`) lets the view move sideways over `bounds` at this zoom: 0 when the pages fit
   * and are centered. Its own math, so what is said to scroll is what does.
   */
  sideRoom(bounds: { width: number }, cssWidth: number, paddingX = 24): number {
    const cssPerPoint = this.zoom * CSS_PX_PER_POINT;
    return Math.max(0, axisRoom(bounds.width * cssPerPoint, cssWidth, paddingX));
  }

  toDocument(cssX: number, cssY: number): { x: number; y: number } {
    const pointsPerCss = 1 / (this.zoom * CSS_PX_PER_POINT);
    return { x: this.x + cssX * pointsPerCss, y: this.y + cssY * pointsPerCss };
  }
}

/**
 * Clamps one axis of the view origin so the view stays within the content plus padding (all in points); centers when it can't fit.
 * `slack` is how much of the view may also run past the end (0.5 = half a screen), but only for content longer than the view: a
 * drawing, a picture or a short page that fits stays centered.
 */
function clampAxis(origin: number, start: number, size: number, view: number, pad: number, slack = 0): number {
  const min = start - pad;
  const room = axisRoom(size, view, pad);
  if (room < 0) return min + room / 2;
  return Math.min(Math.max(origin, min), min + room + view * slack);
}

/** Flow's range for the top of the view: from `above` before the start to the end `endAt` of the way down the view (0.5 halfway, 1 at the bottom). */
export function clampFlowAxis(origin: number, start: number, end: number, view: number, endAt: number, above: number): number {
  const min = start - above;
  const max = Math.max(start, end - view * endAt);
  return Math.min(Math.max(origin, min), max);
}

/** How far `clampAxis` lets the view move along an axis (any unit): the content and its padding less the view; below 0 when it fits, and is centered. */
function axisRoom(size: number, view: number, pad: number): number {
  return size + 2 * pad - view;
}

/** Clamps one axis of the view origin to at least the content's start and at most its end plus padding less the view (all in points); `slack` as in `clampAxis`. */
function clampAxisToStart(origin: number, start: number, size: number, view: number, pad: number, slack = 0): number {
  const fit = start + size + pad - view;
  return Math.max(Math.min(origin, fit > start ? fit + view * slack : fit), start);
}
