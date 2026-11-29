// A document's view (docs/panes-stage-2.md, step 12): where the document is looked at from and how it is laid out on screen.
// One per document pane; from stage 6, two for the same document shown in two panes. For now it holds the view's state, and
// main.ts's functions that move the view (clampView, reveal, pageAt, arrange, placeCamera) read it here.

import type { Bounds, GridState } from '../document/arrange.ts';
import { Camera } from '../view/camera.ts';
import type { SavedView } from '../viewMemory.ts';

export class DocumentView {
  /** Where the document is looked at from: its scroll and zoom. */
  readonly camera = new Camera();
  /** The extent of the pages as arranged, which the camera is kept to. */
  bounds: Bounds = { x: 0, y: 0, width: 0, height: 0 };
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
}
