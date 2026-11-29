# Panes, stage 2: the document session

Stage 2 of [panes.md](panes.md) pulls everything `client/src/main.ts` holds about the one open document into a `DocumentSession`,
with no change in what people see. It is the riskiest stage: `main.ts` is about 10,000 lines built around one document, and other
work changes it every day. This is the plan, from an inventory of `main.ts` and of the modules around it (line numbers are as of
the `panes` branch and will drift; names won't).

## What there is

Three kinds of state live side by side at the top of `main.ts`:

- **Document** (one per open document): `current` (the `OpenDocument`, about 315 uses), `pages` / `pagesById` (about 170), `selection`
  (the caret and highlights), `loaded`, `annotating`, `formMode`, `comments`, `canUndo` / `canRedo`, `selectionFormat` and the other
  selection facts, the room handles, live-block problems, picture, Draw and drawing undo, `markdownSource`, `embeddedDrawing`, audio
  editing, book reading, word counts and history, and the timers that belong to them (autosave, shared upload, footer, reading).
- **View** (one per pane showing a document, and two for the same document in two panes in stage 6): `camera` (about 150 uses),
  `bounds`, `grid` / `gridState`, `cameraPlaced`, `userMoved`, `keepHeldAt`, `pendingView`, `keepCamera`, the reading place, the
  reflow width last sent, hover, presses, drags and touch gestures. Most of it reads the window's size from `canvas.clientWidth` /
  `clientHeight`, which stands in for "the view's size" everywhere.
- **App** (one for the app): the canvas, GL context, glyph atlases and renderer program, the textarea, the account, library, uploads
  queue, vault, chrome, dialogs, the pane system, settings, and the `saving` chain that serializes every write to browser storage.

Several things are **mixed** and need splitting rather than moving: `beginOpen` (the reset for a new document), `open` (a dispatcher
by format plus the worker's callbacks for the document), `applySelection` (document state, then the app's dialogs, then the view),
`render` (the app's frame, then the document, then the view), `chromeHost` (about 120 callbacks, half reading the document),
`saveInBrowser`, `upload` and `syncStatus` (the account's queue with special cases for the open document), and the live-block keeper's
callbacks (`isOpenEntry` branches).

### Seams it can grow from

- `interface OpenDocument` and `current`, written only by `beginOpen`. Async work already captures it and checks `doc === current`
  (dozens of places), which is the identity a session needs.
- `beginOpen` resets almost everything per document in one place: it is close to the session's field list.
- The worker callbacks in `open()` already close over `opening`: they are the session's channel from the worker.
- The room functions already take `doc: OpenDocument`; `pictureSizes`, `sheetImageFor`, `readyWaiters` and the live-block maps are
  already keyed by document or entry.
- `send` is the one funnel for document commands and `focusInput` the one funnel for focus.
- `rememberView` / `SavedView` already save and restore a view per document: the template for a per-pane view.
- The overlay editors (text, sheet, slides, media, page, vector) are classes given `camera` and `gl` through their dependencies, so
  each session can build its own.
- In the worker, the per-document class `OpenDocument` already holds nearly all of a document, and every message about a document
  carries a `doc` number. Only the dispatch (`let current`) is single.

### What makes it hard

1. **Closing is opening.** `closeDocument` is `openSource('none')`, and `beginOpen` tears the old document down interleaved with
   setting up the next (it saves the old one first, relying on the worker not having switched yet).
2. **Hand-offs through globals.** A caller sets `pendingJump`, `pendingNotice`, `pendingView`, `pendingMoment`, `pickedHtmlView`,
   `pendingPicture`, `newDocumentFolder` or `wantedDocKey`, and the next open reads it. `openTicket` makes "the latest open wins"
   app-wide.
3. **"Still current" means two things.** Each `x === current` check has to become "is this session still alive" or "is it the active
   one"; choosing wrong drops work done for a background document.
4. **One of each overlay**, built once on `#viewport` with the global camera: the editors, the form, PDF text and edit layers, crop,
   Draw, the picture frame, selection handles, others' pointers. Some are lazy singletons (`pageController`, `vector`).
5. **The app checks one document**: the desktop updater's `busy()`, the vault's `openLocalId`, `openDocumentIds` (Files, File › Open,
   rename, Show in Finder), `pagehide` / `pageshow` / `visibilitychange`, settings applied live (`SETTING_APPLIED`).
6. **Worker calls don't name the document** (`worker.goTo`, `save`, `convert`, `textAt`...): they act on the worker's one document.
7. **Start-up order.** `beginOpen` refers to consts defined 8,000 lines later; it only works because the first open is the last thing
   the file does.
8. **The e2e hooks and `window.golem`** read the globals (`window.pages`, `loaded`, `camera`, the editors).
9. **Conflicts.** Renaming `current` and `pages` touches hundreds of lines that other sessions edit too.

## Decisions to make first

- **The textarea: one, moved to the active session** (recommended) rather than one per session. Only one document has the keyboard at
  a time; the caret mirror, IME placement and the keydown filter (`e.target.id === 'input'`) stay as they are and follow the active
  session.
- **The `saving` chain stays the app's.** Writes to browser storage are serialized anyway, and sign-out, clear and opening already wait
  for it. Each session keeps its own autosave timer and dirty state.
- **Flow / Print and Page Grid**: Flow and Print are an app setting today and Page Grid lasts until the next open. Make both a property
  of the view (so two panes can differ), with the setting as the default for a new view. Stage 2 only moves them onto the view.
- **Focus mode and typewriter scrolling**: per view, like Flow.
- **Pointer gestures** (presses, drags, touches, the wheel): one at a time, so the app keeps one, with the view it started in captured
  at pointer down.

## Side panes when several documents are open

Stage 2 has one document, so nothing changes yet; these rules are what the session and its `selectionChanged` event are shaped for.

- **The active document** is the document pane that last had the keyboard or a click. Going into a side pane (Files, Pages) does not
  change it, so Pages keeps showing the document you were in while you use it.
- **Files and Search are the app's**, not a document's: they never swap. Files marks every open document, the active one most
  strongly. Opening a file or a search hit puts it in the active document pane (and, later, another pane by a modifier or Open to
  the Side).
- **Pages, Outline, Comments and Layers follow the active document**: moving to another document pane swaps their content, keeping
  each document's scroll and selection in them. A pane with nothing to show for that document (Layers beside a Word document) takes
  no room, as now.
- **Pinning** a Pages or Outline pane to one document (so two documents each have their own beside them) can come later, as a
  pane state; nothing in stage 2 rules it out.

## The moves, in order

Each step is one commit, merged to main the same day its tests pass, so no branch lives long enough to drift from `main.ts`. After
every step the app behaves exactly as before; the full e2e suite runs before the big ones (marked ★).

**A. Ground work, before any session exists**

1. **Open options instead of hand-off globals.** Done: what an open is for (`OpenAsk`: its source, a jump, a media moment, an edited
   picture, a picked HTML view, a notice to say once loaded) travels with it, never through a global: callers hand it to
   `openSource(source, step, ask)`, which passes it down through `openLocal`, `openCloud`, `openShared` and `openVaultMedia` (each
   defaulting to its own source, so opening again in place keeps it) as `OpenOptions.ask`, and `beginOpen` takes it into the document
   as `OpenDocument.asked` and `OpenDocument.notice`. So an open that fails or is overtaken leaves nothing for the next one, and a
   notice reaches a document that opens after a wait (a workbook, a deck, text). `openingKey` is only what is on its way, for the
   "already open" checks; it is cleared when an open begins or fails. The globals `wantedDocKey`, `pendingJump`, `pendingMoment`,
   `pendingPicture`, `pickedHtmlView` and `pendingNotice` are gone. Left as they are: `newDocumentFolder` (where File › New puts a
   document: the app's, later the pane's), `pendingView` (moves to the view in step 12) and `openTicket` (one for the app until
   there are several panes to open in).
2. **One "which editor" switch.** Done: `kindEngine()` is the editor holding the document (text, sheet, slides, media, page view;
   null for the layout worker's), used by `chromeHost.engine` and `editingState`, and `editorBytes(purpose)` / `editorSave` give its
   bytes for `saveInBrowser`, `upload`, `newInSharedFolder` and `download`. Left as they were, since each differs per editor on
   purpose: `bounds` and `showFind` (media and pages have no bounds; slides use the Find dialog), and the PDF of `print` and
   `convertTo`.
3. **Every worker call about the document through one object.** Done: `docWorker` (a `DocumentChannel`, still the one
   `LayoutClient`) takes the 73 calls about the open document; `worker` keeps the app's (locale, marks, Screen Reader Mode,
   spelling, thesaurus, copies of other files, `warm`, `ping`, `embeds`).
4. **"Every open document" asked in one place.** Done: `openDocuments()` (one today) is asked by the updater's `busy()`, the
   vault (`openLocalIds`, down to `keepSyncedCopy`), `vaultChanged`, the live keeper (`openDocOf(entry)` in place of
   `isOpenEntry`), `openSize` and `pageshow`. Left for later steps: `openDocumentIds` (Files and the dashboard mark the active
   document; marking every open one is stage 3's), `pagehide` / `visibilitychange` (they save, which is the session's, step 9) and
   the settings applied live (they act on the editors, step 11).
5. **Reset what `beginOpen` misses** (`sourceBar`, `panelStrip`, `panelCamera`, `spellMenuAt`, `headingWaiting`, `outlineAsked`):
   harmless today, bugs with two documents. Done: a heading still awaited is answered with none, and an outline answer for the
   document before is dropped.

**B. The session ★**

6. **`DocumentSession` class in `client/src/session/`, holding the `OpenDocument`.** `current` becomes `session.doc` (a mechanical
   rename, done and merged in one go to keep the conflict window short). A `let session` global points at the one session.
   Done: `session/documentSession.ts` holds `OpenDocument`, `OpenAsk` (with `Jump` and `EditedPicture`) and `noDocument()`, and the
   class `DocumentSession` holds `doc`. It is also the pane system's session (it implements `panes/documentPane.ts`'s
   `DocumentSession`: id, element, title, focus, F6 regions), so the document pane is given it directly rather than a stand-in
   object. `session` is a `const` (one session, whose `doc` changes on each open). The rename went through the TypeScript language
   service (about 360 references), after renaming the locals that were called `session` (journal sessions, the vector editor's)
   to `journalSession` and `vectorSession` so nothing reads a local in its place.
7. **Pages and layout:** `pages`, `pagesById`, `expectedPages`, `keepPages`, `annotating`, `formMode`, `loaded`, the shelf's pages,
   the renderer's images, and `applyLayout`, move in; the worker callbacks object becomes the session's `fromWorker`. Done, first
   half: `pages`, `pagesById`, `expectedPages`, `keepPages`, `annotating`, `formMode`, `loaded` and the page shelf are the session's
   fields (`session.pages`...), and `session` is declared where the document's state starts in `main.ts`, ahead of everything that
   reads it. Second half, done: the page bookkeeping of `applyLayout` is `session.applyPages(update)` (new pages made ready,
   dropped ones let go of, the order taken; the session is given the GL context and the glyph atlases), and `applyLayout` keeps
   what shows the pages (panels, arrangement, the view held on the kept place), which is the view's (step 12). The pictures'
   textures are the session's (`session.images`), which the one renderer is pointed at when a document opens. Not done: the
   worker's callbacks as the session's `fromWorker`. They close over the open in progress (`opening`, its start time, its
   options) and call some thirty functions of `main.ts`; moving them now would only pass all of those in. They move with
   opening itself (step 14), when an open makes a session and the worker talks to each one (stage 3).
8. **Selection:** `selection`, the selection facts, `comments`, undo flags and `applySelection`'s document part move in. The rest of
   `applySelection` becomes a `selectionChanged` event that the dialogs and panels listen to only for the active session. Done:
   `session.takeSelection(update)` keeps the selection (`session.selection`, the `SelectionLayer`, now made by the session) and
   what is true there (`selectionFormat`, `comments`, `painting`, `inTable`, `sectionColumns`, `sectionPage`, `link`, `math`,
   `canUndo`, `canRedo`, `defaultTabStop`), then calls its `onSelectionChanged` listeners. `main.ts` listens with `showSelection`
   (the rest of what `applySelection` did: panels, dialogs, menus, the caret's blink, the view). With one session every listener
   hears it; choosing the active session's is stage 3's. `session` is now declared right after the glyph atlases, since the
   selection layer is set up at start-up.
9. **Saving and rooms:** the autosave, shared and thumbnail timers, `documentEdited`, `saveIfEdited`, `saveInBrowser`'s document part,
   the room handles and their join and leave functions, `watchedNext` / `watchedOpening`. Done for the state: the autosave and
   shared-upload timers, the thumbnail's quiet runner and the thumbnail being drawn, the text and sheet room handles with
   `sheetRoomDoc`, and `watchedNext` / `watchedOpening` are the session's. The `saving` chain and `savesInFlight` stay the app's
   (decided above), as do `roomSnapshots` / `roomRetries` (by library entry). The functions (`documentEdited`, `saveIfEdited`,
   `saveInBrowser`, joining and leaving rooms) stay in `main.ts`, reading the session's state: each calls a dozen of the app's
   pieces (the library, the uploads queue, the account, the chrome), so they move once the session is made with those to hand
   (step 15), rather than being handed them one by one now.
10. **Everything else per document**, a group per commit: live blocks (`liveProblems`, `liveForeign`, `liveProblemTold`), pictures and
    drawings (picture, Draw and drawing undo, `baseFor`, `embeddedDrawing`), Markdown source, audio and media, book reading, word
    counts and history.
11. **The editors and overlays are built by the session** (one session, so still one of each), each given the session's camera
    rather than the global. Moved to stage 4 (decided with David): since step 14 each open makes a new session, so editors built
    by the session would have to be built once and handed over on every open, which makes them the pane's, not the document's;
    stage 4 ("the overlay editors per session") is where each document gets its own. They already use `session.view.camera`
    (step 12), the pane's camera, which every session in the pane shares.

The AI chat (`client/src/chat/host.ts`) reaches the document only through `openChatDocument()` in `main.ts`, the one place that
looks at which editor is active. When the session exists, build it from `activeSession()`; nothing else of the chat's changes.

**C. The view ★**

12. **`DocumentView`** holding the camera, `bounds`, the grid, `cameraPlaced`, `userMoved`, `keepHeldAt`, `pendingView`, the reading
    place and the reflow width last sent, with `clampView`, `reveal`, `pageAt`, `arrange`, `placeCamera` and the reading functions as
    its methods. Its size comes from its rectangle (the document pane's frame), not from `canvas.clientWidth`. Done before step
    11 (whose editors are to be given the session's camera, which is the view's): `session/documentView.ts`'s `DocumentView` is
    `session.view`, holding the camera, `bounds`, the grid and its state, `cameraPlaced`, `userMoved`, `keepHeldAt`,
    `outlineJump`, `pendingView` / `viewRestored`, the reading hold, and what Flow and focus mode last told the worker. Not done
    yet: the functions as its methods, and its size from its rectangle (the canvas is still the view's size; the two are the
    same while there is one document pane). Second half, done: the view's size is its frame's (`DocumentView.width` / `height`,
    the document pane's viewport), which every `canvas.clientWidth` / `clientHeight` reads now (the canvas fills the viewport, so
    the numbers are the same until stage 3 draws several panes on one canvas); `pageAt` and `reveal` are its methods. `clampView`,
    `arrange` and `placeCamera` stay in `main.ts`: each asks which editor holds the document, so they move with the editors
    (stage 4).
13. **`render` split** into the app's frame (scheduling, stats, chrome) and `view.draw()` (the document, its overlays, the caret mirror),
    called for the one view. Done: `render` is the app's frame (scheduling, frame stats, the chrome, the panes and panels, the
    layers panel, debug), and calls `drawView(session)` (what Flow and focus mode tell the worker, then the pages or the editor
    holding the document) before the chrome and `placeOverlays(session)` (the form, PDF, handle, frame, crop and Draw layers, the
    reading layer and the textarea at the caret) after it, since the chrome can change the viewport's size. Both take the session,
    so the frame can call them for each pane in stage 3.

**D. Opening and closing ★**

14. **Closing apart from opening.** `beginOpen` becomes `session.dispose()` (save, leave rooms, close editors, free pages) and
    `new DocumentSession(...)`. Nothing open is a session of its own kind, so close is no longer an open. Done, first half: each
    open makes a new session (`session = session.next(doc, keep)`), and the one before is let go of: its save timers stop (what they
    would have saved was saved as the open began, and before, one firing after the switch saved the new document early), its word
    history is closed, and its pages are freed. What goes on is handed over: the view, the selection layer and the pictures'
    textures (the pane's, drawn by whichever document it shows; the editors were given the view's camera when they were built), the
    room and which save of a watched document is being opened, those listening to the selection, and the blocks' problems (by
    source, as before). Decided with David: a changed drawing opened again in place carries its old pages over (`keep.pages`), so
    nothing flashes blank until the new ones are laid out, and a changed picture or drawing keeps its picture history and in-place
    drawing (`keep.picture`). What one open hands the next goes in its ask, not on the session (which the next open replaces): a
    Markdown note's Insert › Drawing opens the note again with `OpenAsk.newDrawing`, the drawings it had, so the new one is opened
    for drawing once it shows (found by `vector-embedded.spec.ts` when it was set on the session). Likewise the document pane keeps
    the id of the session it shows and asks for the session each time (`panes/documentPane.ts`), rather than the session it was
    made with (found by `accessibility/panes.spec.ts`: the pane's title, and so its divider's name, stayed the first session's). Not done yet: saving, leaving rooms and closing the editors are still `beginOpen`'s, ahead of
    `next`; and closing is still opening "none". Moved to stage 3: closing a document pane is where a session has to be let go of
    with nothing opened after it; until then File › Close keeps opening the empty document under the No Document screen, which
    every command, `golem.waitIdle` and the first layout already handle, rather than adding a session with no document to all of
    them for no change anyone sees.
15. **Session made after everything it uses**, so the start-up order no longer depends on the first open being last. Moved to
    stage 4 with step 11 (decided with David): the session is made at start-up, before the editors, because the selection layer
    and the camera are set up early; it can be made last only once it builds the editors.

**E. Tests and automation**

16. **`window.golem.doc` and the e2e hooks follow the active session**, with `golem.doc.in(paneId)` ready for stage 3. Done: the
    automation context's functions and the `window` hooks read `session` when called (it is a `let`, replaced on each open), so
    they follow the session shown. `golem.doc.in(paneId)` checks the pane is a document pane (naming the document panes when it is
    not) and answers as `golem.doc`, the one session's; stage 3 gives it that pane's session (`createAutomation`, `docIn`).

## For stage 3, found on the way

These are outside stage 2 but shape it:

- **The worker** needs a `Map<doc, OpenDocument>` instead of `let current` (about 30 lookups in `handle()`), a `doc` on `close`,
  `leave` and `reflow`, and `open(..., replaces)` to hand over a room. `LayoutClient` splits into a shared connection and a handle per
  session. About two days.
- **Flow's width is a global in `@golemdocs/layout`** (`reflow.ts`): two Flow panes of different widths would lay each other out wrong.
- **Ignored words live in the shared dictionary**, so Ignore in one document would leak into another, and opening any document clears
  every document's spelling cache (`spellVersion`).
- **PDF page ids start at 0 in each document**, so anything shared between sessions and keyed by page id must be per session.
- **Drawing in a rectangle:** the shaders already work in the camera's size, so a pane needs `gl.viewport` at its origin, a scissor
  around it and a clear inside it. Every absolute `gl.scissor` and full clear changes (`PageRenderer`, `LineRenderer`), and the sheet
  renderer must stop turning the scissor test off.
- **Global key listeners** in the vector editor, the form layer and the PDF edit tools would fire for every session that has one.
- **The embeddable viewer** (`viewer/viewer.ts`) also uses `LayoutClient`, `PageRenderer` and the read-only open, and must keep
  working.

## Size

Steps 1–5: about two days. Steps 6–11: about a week, most of it in 8 (selection) and 11 (overlays). Steps 12–13: two or three days.
Steps 14–16: two days. In all, close to the 1–2 weeks the stage was given.
