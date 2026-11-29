# Panes, stage 3: a second document, side by side

Stage 3 of [panes.md](panes.md) opens a second document pane beside the first: two documents on screen at once, the second for
reading. Editing in it is stage 4. It builds on [stage 2](panes-stage-2.md), which put everything about the open document into a
`DocumentSession` (`client/src/session/`) with a `DocumentView` (camera, size from its pane), made anew for each open. This plan comes
from an inventory of the code after stage 2 (line numbers drift; names don't).

## What there is

- **The worker holds one document.** `let current` in `layoutWorker.ts`; `open()` leaves and drops the one before. `close`, `leave`
  and `reflow` carry no `doc` and act on `current`; `marks` and `a11y` too. Every open also calls `ignoreSpelling([], [])`, which
  clears the shared dictionary's ignored words and bumps `spellVersion`, so every document's checked text goes stale.
- **`LayoutClient` holds one listener.** Its `doc` counter, listener, `viewSent` and `onA11yPages` are single, and `open`,
  `openReadOnly` and `close` replace the listener. Requests and answers (`request` numbers) are already connection-wide; document
  events carry `doc` and are dropped when it isn't the client's. `main.ts`'s `docWorker` (stage 2, step 3) is where a per-session
  channel plugs in.
- **Flow's width is a module global** in `@golemdocs/layout` (`reflow.ts`: `width`, `measure`, `breaks`), read during layout.
- **Drawing assumes the whole canvas.** `PageRenderer` (viewport, clear, per-page scissor), the large-text `LineRenderer` and the
  `SheetRenderer` (which also turns the scissor test off) all work from `(0, 0)` to the canvas's size. The canvas is `#viewport`'s,
  sized by a `ResizeObserver` that also sizes the camera. There is no `preserveDrawingBuffer`, so every frame draws everything.
  `PageRenderer` carries per-frame state for one session (`flat`, `joined`, `forced`, `blanks`, `focusBand`, `images`).
- **The document pane is single and fixed.** `single: true` makes `split` only move it; `fixed: true` keeps it in every layout.
  Its element is `#document` (rulers, `#viewport`, the canvas, the textarea), and about twenty overlays and editors are built on
  `#viewport`.
- **Pointer handling reads canvas offsets** (`offsetX/Y`, `canvas.getBoundingClientRect`), so a point is always the one view's.
- **The side panes read the one `session`**: Pages and Overview, Outline, Comments (through `onSelectionChanged`), Layers; Files and
  the dashboard mark `openDocumentIds()`, one document.
- **Opening is app-wide**: `openTicket` (the latest open wins), the address and history (`setUrl`, `rememberLastDoc`, `popstate`),
  `viewDocKey`, `openingKey`, `loadTimes`, `keepCamera`.
- **The embeddable viewer** (`viewer/viewer.ts`) uses `LayoutClient` (`openReadOnly`, `setReflow` without a `doc`),
  `PageRenderer.render` over its whole canvas, `SelectionLayer`, `PageShelf` and `ImageRenderer`, and must keep working unchanged.

## Decisions to make first

- **What the second pane shows.** Proposed: documents the layout worker draws as pages (Word, OpenDocument, PDF, Markdown, text
  opened as a document, pictures, drawings). Workbooks, decks, large text, audio and video and HTML pages are each drawn by a
  singleton editor on the first pane's viewport; in the second pane they say they open in the first one (stage 4 gives each pane
  its own editors).
- **Flow in the second pane.** Proposed: yes, by making Flow's width the document's (passed to its layout) rather than a module
  global, about half a day. The alternative is Print layout only in the second pane until stage 4.
- **How a document gets there.** Proposed: Window › Split Right (and the pane menu's Split) on the document pane makes a second,
  empty document pane; Open to the Side (a modifier on a Files click, Cmd/Ctrl+click, and a menu item on a file's right-click)
  opens a file into the document pane beside the active one, making it if there is none. An empty document pane shows the No
  Document screen with Open.
- **The address and Back.** Proposed: they stay the first pane's. Opening in the second pane changes neither, and starting the
  app opens only the first pane's document (the second pane comes back empty, with its document remembered on this device, and
  opens it when shown).
- **The active document** is the document pane last clicked or typed in (decided in stage 2). The window title, the menus' state,
  Pages, Outline, Comments and Layers follow it.

## The moves, in order

Each step is one commit, its tests passing, merged the same day where it can be. Nothing a person sees changes until step 9.

**A. The worker and the channel**

1. **The worker keeps documents by number.** `current` becomes a `Map` of open documents; `open` adds (its `replaces` names the
   document it takes the place of, which is left and dropped, as today's single open does); `close`, `leave` and `reflow` carry a
   `doc`; `marks` and `a11y` apply to every document; an unhandled rejection is reported for the document whose task failed, or
   every one when it can't tell. A read-only open leaves the shared ignored words alone.
2. **Flow's width per document.** `reflow.ts`'s globals become each document's, given to its layout.
3. **A channel per session.** `LayoutClient` splits into the connection (requests, answers, faces, embeds) and a `DocumentChannel`
   per session (its `doc`, listener, `viewSent`, accessibility pages). `LayoutClient` keeps its present API as a facade over one
   channel, so the viewer is unchanged. `session.channel` replaces `docWorker`.

**B. Drawing in a rectangle ★**

4. **Renderers draw in a rectangle.** `PageRenderer.render` takes an optional pane rectangle (viewport, scissor and clear inside
   it; the whole canvas by default, so the viewer and thumbnails are unchanged); `LineRenderer` and `SheetRenderer` take an origin
   and stop turning the scissor test off. The per-session state (`flat`, `joined`, `blanks`, `focusBand`, `images`) is set per draw.
5. **One canvas for the workspace.** The canvas moves out of `#viewport` to lie under every pane frame in `#workspace`, sized to it;
   each `DocumentView` is sized by its own viewport, and `render` calls `drawView` for each visible document pane with its
   rectangle. With one pane, nothing looks different.
6. **Pointers find their pane.** A press, wheel or gesture finds the document pane whose viewport holds the point, works in that
   view's coordinates, and keeps that view until the gesture ends (one gesture at a time, decided in stage 2).

**C. Two document panes ★**

7. **Sessions by pane.** `DocumentSessions.get(id)` is a real map; each document pane has its own DOM (rulers and viewport, no
   canvas or textarea of its own); the document kind is no longer `single`, and only the last document pane is `fixed`.
8. **The active session.** `activeSession()` is the document pane last focused or clicked; the chrome, the window title, Pages,
   Outline, Comments and Layers follow it (selection listeners hear only it); switching clears what is keyed by page id (PDF page
   ids collide). `openDocuments()` and `openDocumentIds()` list every session, so Files marks every open document.
9. **Opening in the second pane.** An open into a given pane, outside `openTicket`, the address and `beginOpen`'s globals for the
   first pane; read-only; the formats above, others sent to the first pane. Split Right on the document pane, Open to the Side,
   and the pane coming back empty after a restart. Closing a document pane lets its session go with nothing opened after it (the
   half of stage 2's step 14 moved here).
10. **Automation and tests.** `golem.doc.in(paneId)` asks that pane's session; e2e specs for opening to the side, reading,
    scrolling and zooming each pane on its own, the active document following the click, closing the second pane, and the
    accessibility path (F6 between the panes, each pane's name).

## For stage 4, found on the way

- The overlay editors (text, sheet, slides, media, page, vector), the form and PDF layers, crop and Draw are singletons on the first
  pane's viewport, and several listen for keys on `window` or `document`: each session gets its own (with stage 2's steps 11 and 15).
- Ignored words per document instead of the shared dictionary, rooms and autosave in any pane, and the textarea following the
  active pane.

## Size

Steps 1–3: about three days (the worker map is two). Steps 4–6: two or three days. Steps 7–10: three days. In all, close to the
week the stage was given, plus a day or two.
