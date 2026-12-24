// A document's view (docs/panes-stage-2.md, step 12): where the document is looked at from and how it is laid out on screen.
// One per document pane; from stage 6, two for the same document shown in two panes. For now it holds the view's state, and
// main.ts's functions that move the view (clampView, reveal, pageAt, arrange, placeCamera) read it here.

import { shownBottom, shownTop, type Bounds, type GridState } from '../document/arrange.ts';
import type { SelectionUpdate } from '../layout/protocol.ts';
import { Camera, CSS_PX_PER_POINT } from '../view/camera.ts';
import type { GpuPage } from '../webgl/gpuPage.ts';
import type { SavedView } from '../viewMemory.ts';
import type { SavedViewMode } from '../ui/viewMode.ts';

/** The smallest zoom text can still be made out at. */
const LEGIBLE_ZOOM = 0.25;

export class DocumentView {
  /** `frame`: the element the view fills, whose size is the view's (the document pane's viewport). */
  constructor(private readonly frame: HTMLElement) {}

  /** Print Layout or Flow, as saved for the kind of document shown (set as each opens; `grid` is the page grid on top of it). */
  mode: SavedViewMode = 'print';

  /** The view's size, in CSS pixels. */
  get width(): number {
    return this.frame.clientWidth;
  }
  get height(): number {
    return this.frame.clientHeight;
  }

  /** Where the document is looked at from: its scroll and zoom. */
  readonly camera = new Camera();
  /** The extent of the pages as arranged, which the camera is kept to. */
  bounds: Bounds = { x: 0, y: 0, width: 0, height: 0 };
  /**
   * The zoom the person reads Flow's text at, which a document opened in Flow for the first time takes. The camera's own zoom won't do:
   * the document before may have been a picture, a drawing or a page grid, zoomed out until all of it fitted.
   */
  flowZoom = 1;

  /** Flow was read at `zoom`: the next document opened in Flow takes it, unless text can't be read at it (looked over from afar, or left there by a picture's zoom before that was kept apart). */
  readFlowAt(zoom: number): void {
    if (zoom >= LEGIBLE_ZOOM) this.flowZoom = zoom;
  }

  /** Page Grid: the pages side by side in rows (it lasts until the next open). */
  grid = false;
  /** The page grid's columns, and its blank sheets for pages still being laid out. */
  readonly gridState: GridState = { columns: 0, blanks: [] };
  /** The camera has been placed for the document. */
  cameraPlaced = false;
  /** The person has scrolled or zoomed since opening (streaming then stops moving the camera). */
  userMoved = false;
  /** Where the last kept place (`keep` in a layout update) put the view, or 'let go' once the view moved away from it. */
  keepHeldAt: number | 'let go' | null = null;
  /** The paragraph of the heading chosen in the outline: the selection that reaches it is placed near the top, not just into view. */
  outlineJump: number | null = null;
  /** Where this browser last left the document being opened, applied as its pages arrive. */
  pendingView: SavedView | null = null;
  /** `pendingView` was used to place the camera. */
  viewRestored = false;
  /** A place is being brought to the top of the view (the layout updates' `keep`), and where the view was put for it: the person moving it lets it go. */
  readingHold: { y: number | null } | null = null;
  /** Where the view was put for the place kept (`camera` x/y/zoom), until the place there is looked up: the view not moved since is that reading. */
  readingLanded = '';
  /** Flow's width as last told to the worker (null: not reflowed). */
  reflowSent: number | null = null;
  /** A change of Flow's width waiting a moment before it is told to the worker. */
  reflowTimer = 0;
  /** Flow's line length and break rules as last told to the worker (sent with the width, so one layout follows a change of both). */
  flowSent = '';
  /** Focus mode's band as last told to the worker. */
  focusSent = false;
  /** Focus mode: the paragraph being written (the rest is faded), from the last selection; null when none. */
  focusBand: readonly { page: number; top: number; bottom: number }[] | null = null;

  /** The page of `pages` at a point of the view (CSS pixels from its top-left), or the nearest one, and the point on it. */
  pageAt(pages: readonly GpuPage[], cssX: number, cssY: number): { page: GpuPage; x: number; y: number } | null {
    const point = this.camera.toDocument(cssX, cssY);
    let best: GpuPage | null = null;
    let bestDistance = Infinity;
    for (const page of pages) {
      const dx = point.x < page.x ? page.x - point.x : point.x > page.x + page.width ? point.x - page.x - page.width : 0;
      const top = shownTop(page);
      const bottom = shownBottom(page);
      const dy = point.y < top ? top - point.y : point.y > bottom ? point.y - bottom : 0;
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        best = page;
        bestDistance = distance;
        if (distance === 0) break;
      }
    }
    return best && { page: best, x: point.x - best.x, y: point.y - best.y };
  }

  /**
   * Scrolls the caret on `page` into view, with a margin. `typewriter`: with typewriter scrolling, how far down the view the line
   * being written stays (0 to 1), the text moving past it; false without it. `across`: with typewriter scrolling, the caret stays at
   * the middle across too, the page moving sideways under it.
   */
  reveal(page: GpuPage, caret: NonNullable<SelectionUpdate['focus']>, typewriter: number | false, across = false): void {
    const camera = this.camera;
    const pointsPerCss = 1 / (camera.zoom * CSS_PX_PER_POINT);
    const viewWidth = this.width * pointsPerCss;
    const viewHeight = this.height * pointsPerCss;
    const margin = 24 * pointsPerCss;
    const x = page.x + caret.x;
    const top = page.y + caret.y;
    const bottom = top + caret.height;
    if (typewriter !== false) camera.y = (top + bottom) / 2 - viewHeight * typewriter;
    else if (top < camera.y + margin) camera.y = top - margin;
    else if (bottom > camera.y + viewHeight - margin) camera.y = bottom + margin - viewHeight;
    if (typewriter !== false && across) camera.x = x - viewWidth / 2;
    else if (x < camera.x + margin) camera.x = x - margin;
    else if (x > camera.x + viewWidth - margin) camera.x = x + margin - viewWidth;
  }
}
