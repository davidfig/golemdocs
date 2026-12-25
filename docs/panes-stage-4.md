# Panes, stage 4: two documents, each editable

Stage 4 of [panes.md](panes.md) opens a second document pane beside the first, and either can be edited. It takes in what earlier
stages left for it: stage 2's steps 11 and 15 ([panes-stage-2.md](panes-stage-2.md): the session builds its editors, and is made
after what it uses) and stage 3's steps 5–8 ([panes-stage-3.md](panes-stage-3.md): one canvas for the workspace, pointers finding
their pane, sessions by pane, the active session). Stage 3 left the ground: the worker keeps documents by number, Flow is per
document, `LayoutChannel` is a document's channel (`worker.channel()` gives another), and the renderers draw in a pane's rectangle.
This plan comes from an inventory of the code after stage 3 (line numbers drift; names don't).

## What there is

- **One session, read through a global.** `let session` in `main.ts` is read about 900 times; 93 places check "still current" as
  `session.doc === doc`. `docWorker` (the first channel) is used 73 times. The document pane's lookup (`registerDocumentPane`)
  ignores the id it is given, and the kind is `single` and `fixed`.
- **One of each editor and overlay, on `#viewport`.** The text, sheet, slides and media editors and the page view already work as
  several instances (their own textareas, renderers, no global listeners). The vector editor, the Draw layer, crop, the form layer
  and the PDF tools do not: they listen for keys on `window` or `document`, take pointer events on the canvas in the capture phase,
  and read `canvas.getBoundingClientRect`; `loadVector` builds one vector editor for good (`vectorLoading`). The audio editor is a
  pair of globals. All were given `session.view.camera` when built, which works only because the view passes from session to
  session in the one pane.
- **"The editor" is chosen by asking each singleton** whether it is active (`kindEngine`, `editorSave`, `clampView`, `drawView`,
  `focusInput`). The chrome's host (about 120 callbacks) reads the global session and the singletons; it captured the camera and
  canvas once, and zooms around the canvas's centre.
- **One textarea** (`#input`) takes the typing for page documents, placed at the caret in `placeOverlays`; the keydown handler
  gates on its id. Screen Reader Mode's mirror and reading layer are built on it, tied to the first channel.
- **Opening** goes through app-wide state: `openTicket` (the latest open wins), `openingKey`, `viewDocKey`, the address, and
  `beginOpen`, which mixes the session's reset, closing the singleton editors, and the app's panels and status. The worker's
  callbacks for an open write to the global session.
- **The app's single things** — the window title, the status bar, the ruler, Find, Spelling, Word Count, Properties, Comments,
  Pages and Overview, Outline, Layers, the link card — are fed from the one session; every session's selection listeners call
  `showSelection`.
- **In Files, Cmd+click already opens a file's menu** on a Mac (`ui/filesPanel.ts`), so it can't also be Open to the Side.

## Decisions (made with David, 2026-11-29)

- **Editors per pane, handed over on each open** (like the view), not per session: built once for a pane by a factory, given the
  pane's view and getters for its session. A new open in the pane keeps them, so opening costs no set-up.
- **Open to the Side** is Alt+click (Option on a Mac) on a file in Files, since Cmd+click already opens a file's menu there, plus
  an Open to the Side item on a file's right-click menu and in File › Open.
- **A second pane early, for testing**: after the canvas and pointer steps, a read-only second pane with page documents, shown
  only from View › Debug and the automation API (from step 10, Debug › Several document panes turns on Split Right and Open to the
  Side instead), so drawing, pointers, wheel and zoom per pane are tested on two real panes before
  the editors are made per pane. It ships to nobody until stage 4 is done.
- **One ruler and one status bar**, following the active document (the ruler over the active pane); per-pane rulers can come
  later.

## The moves, in order

Each step leaves the app working with one document pane. Testing (decided with David, 2026-11-29): each step gets the type-check,
the unit tests and the e2e specs for what it touched; the full e2e suite runs once after steps 4–5 (every frame and every click go
through them) and once before each merge to `main`, which takes stages 2, 3 and this stage's finished steps together.

**A. Passing the session instead of reading it**

1. **The session has its channel, and the helpers take the session.** `session.channel` (the first pane's is `worker`) replaces
   `docWorker`; `send`, `syncReflow`, `syncFocus`, `clampView`, `reach`, `pageAt`, `placeCamera` and `viewKey` take a session; the
   worker's callbacks in `open()` and the other openers write to the session being opened, not the global; the chrome's camera is
   a getter and it zooms around the active view's centre. Done: the pane gives its session its channel (`SessionView.channel`;
   the first pane's is `worker`, now made before the session), so `session.channel` replaces `docWorker` (74 uses). `send`,
   `applyLayout`, `reach`, `arrange`, `syncReflow`, `syncFocus`, `placeCamera`, `clampView`, `pageAt` and `viewKey` take a session
   (the shown one by default) and pass it on. `open()`'s worker callbacks write to the session the open made (`const s`), while its
   "still current" checks keep asking the pane's. The chrome asks for the active view (`ChromeHostOptions.view`: its camera and
   size) instead of being given the canvas and camera once. Unit tests and targeted e2e specs wait for another session's e2e run to
   free the machine.
2. **The active session, with one session.** `activeSession()` (the one there is); selection listeners hear only it; the chrome's
   state, `kindEngine`, `editingState`, `openDocuments()` and `openDocumentIds()` go through it. Done: `sessions()` (every session; one) and
   `activeSession()` (the document pane last clicked or typed in; the one there is); selection listeners are told which session a
   selection is from, and `showSelection` runs only for the active one; the chrome's state built each frame, `openDocumentIds()`
   (Files and the dashboard) and `openDocuments()` go through them. `kindEngine` and `editingState` ask the singleton editors, so
   they follow the active session with the editors (step 8).
3. **The document pane's DOM from a template.** Its ids (`#document`, `#viewport`, `#ruler`, `#vruler`) become classes on a
   pane's own copy; `s.viewport` replaces the 22 lookups by id. The canvas and the textarea stay where they are. Done, keeping
   the first pane's ids (the page, its e2e specs and the desktop shell find it by them): the elements also carry classes
   (`wm-document`, `wm-document-row`, `wm-ruler`, `wm-vruler`, `wm-viewport`), and the styles match both as `:is(#viewport,
   .wm-viewport)`, which weighs as the id, so a pane matched by its class looks exactly the same. `session.viewport` (the pane's)
   replaces the 21 lookups by id in `main.ts`; `makeDocumentPane()` (`session/documentPaneDom.ts`) makes another pane's elements,
   with no canvas or textarea, first used in step 7.

**B. Drawing and pointing per pane ★**

4. **One canvas for the workspace** (stage 3, step 5). The canvas lies under every pane frame in `#workspace`; each view is sized by
   its own viewport (a `ResizeObserver` per view: camera width, height, pixel ratio); `render` draws each visible session with its
   rectangle (`at`); `canvas.getBoundingClientRect` becomes the view's rectangle. Done, with the canvas split from the surface: the canvas
   (`#glCanvas`) lies under the panes in `#workspace`, sized to it by its own `ResizeObserver`, and takes no pointer; each document
   pane has a surface (the first keeps the id `#canvas`, so the page, its e2e specs and their 36 bounding boxes still mean the view)
   where the canvas was in `#viewport`, taking the pointer, the cursor and every bounding box, so `offsetX` and the rest mean what
   they did. The view's camera is sized by the surface's own observer. Each frame clears the whole canvas to the desk, then
   `drawView` draws the session at its surface's place (`at`, also passed through the text and sheet editors' `draw`), and draws
   nothing for a pane not on the screen. The document pane's frame and `#document` are see-through. The overlays that took the
   canvas take the surface (`HTMLElement`). Hiding the pages while a book finds its place (`hidePagesForPlace`) still hides the
   canvas, so it would hide every pane: per pane, with the second pane (step 7).
5. **Pointers find their pane** (stage 3, step 6). A press, wheel or gesture finds the document pane under it, works in that view's
   coordinates and keeps it to the end of the gesture; the overlays' capture-phase listeners act only in their own pane. Done for
   what a pane shows needs (the rest is editing, steps 8–9): with a surface per pane the browser already gives each pane its own
   pointer events, so `listenToView(surface, sessionOf)` puts the wheel (scroll, and zoom with Ctrl or Cmd) and the trackpad pinch on
   each surface, moving the view of the session that pane shows when the event comes. Pressing, selecting and dragging, and the
   overlays' capture-phase listeners, stay the first pane's until its editors are per pane. Checked on the test pane: each pane
   scrolls and zooms on its own, clipped to its rectangle.
6. **Sessions by pane** (stage 3, step 7). `DocumentSessions.get(id)` is a map; the document kind is no longer `single`, and only
   the first document pane is `fixed`. Done: `show(kind, { another: true })` adds a second pane even of a single
   kind, and a `fixed` kind's first pane (the one whose id is the kind's, `document`) can't be closed (`PaneSystem.fixed`); the
   app is built around it (the address, Back, the singleton editors), so the others close and it stays. The document kind asks `DocumentSessions` for a
   pane's session by the id it kept, makes a new one (`create`) for a pane that has none (or whose session went with a reload), and
   lets it go when the pane closes (`release`, `DocumentSession.dispose`). `main.ts` keeps the other panes' sessions by id
   (`otherSessions`; `sessions()` lists them all), each made by `makePaneSession` with `makeDocumentPane`'s elements, a surface, a
   camera sized by its own observer, picture textures and a channel of its own (`worker.channel()`). `render` draws every session
   on the screen; `drawView` passes its session to every helper, and draws the singleton editors only for the first pane.
7. **A second pane for testing**, behind View › Debug and `golem.panes.split`: read-only, page documents only, through
   `worker.channel()` and `openReadOnly`. e2e specs for drawing, scrolling, zooming and clicking in each pane, and the active
   document following the click. Done in part: View › Debug › Second document pane (test) opens the active document again, read-only (its
   bytes as the worker saves them), in a pane beside the first, and closes it when turned off; a test pane the layout brings back
   after a reload is made again. Two documents now lie side by side on the one canvas, each in its rectangle. Still to come: the
   pointer in that pane (step 5), and the e2e specs.

**C. Editors per pane ★**

8. **The pane's editors from a factory** (stage 2, steps 11 and 15). `PaneEditors` (text, sheet, slides, media, page, vector, Draw,
   crop, picture frame, handles, form and PDF layers, pointers, the loading and No Document screens, the audio editor) built for a
   pane, given its view and getters for its session; the first pane's is built last at start-up, so the session no longer has to
   be made before everything it uses. Global key listeners act only for the active pane; one vector editor per pane.
9. **Keyboard and accessibility.** The textarea moves to the active pane (before it is focused); `documentRegions(s)` per pane;
   Screen Reader Mode splits into the app's mirror and announcements (following the active pane) and a reading layer per pane on
   its own channel; F6 between the panes and each pane's name.

   Done first, ahead of the rest of step 8 (decided with David: typing in either pane before every editor is per pane): `session`
   is now the active pane's session, the one everything that acts on "the document" acts on, and `paneSessions` holds each pane's
   (the first's is `'main'`; `beginOpen` puts each new one in). A press in a pane's surface makes it the active one first
   (`activate`): the textarea moves into its viewport, its last selection is shown again (`DocumentSession.lastSelection`), and the
   chrome, the window title, Pages and the outline follow it; only the active pane draws a caret. The pointer handlers go on every
   pane's surface (`onSurfaces`, `listenOnSurface`) and act on `session` in that surface's coordinates; resizing and the view's
   wheel find their own pane's session. Until the editors are per pane, a pane can become the active one beside another only when
   neither shows a document a singleton editor draws (workbooks, decks, text files, audio, video, pages, pictures, drawings, a PDF's
   own pages, a drawing being edited in place). The test pane is now an editable copy that nothing saves (`inPlace`): typing in
   either pane goes to its own document.

   The editors, one by one, into `DocumentSession.editors` (`PaneEditors`, handed from session to session in the pane): the
   large-text editor first. `makeTextEditor(viewport, camera)` builds one for a pane; the global `textView` is the active pane's
   (`activate` switches it), so the code that acts on the active document is unchanged, while what walks every pane (`drawView`,
   `clampView`, `arrange`) asks the pane's own. The helpers that decide how a pane draws (`reflowing`, `reflowTarget`, `wordView`,
   `pagesJoined`, `focusing`, `typewriting`, `isPicture`, `isDrawing`) take the session: the first pane was being told the active
   one's Flow width. Checked: a 150,000-line text file opens in the second pane with its own editor and takes typing there, while
   the first pane keeps its document, each flowing at its own width. Then the spreadsheet and slides editors, the same way
   (`makeSheetEditor`, `makeSlidesEditor`; `sheetView` and `slidesView` are the active pane's; `drawView`, `clampView` and
   `placeCamera` ask the pane's own): a workbook opens in the second pane with its own grid, formula bar and sheet tabs, and the
   menus follow it. Then the player (`makeMediaViewer`; `mediaView` is the active pane's) and the page view: each pane builds its own
   the first time it shows a page (`DocumentSession.editors.page`, the chunk loaded once), and the `pageView` facade reads the active
   pane's. The audio editor stays one at a time: while it is open, the active pane can't change. Not tried in a second pane yet
   (no audio, video or page in the dev library's top folder); covered for the first pane by the e2e run. Then what is laid over a
   pane's view: the loading and No Document screens, a finger's selection handles, other people's pointers, the selected picture's
   frame, the watched document's banner and cropping, each made per pane on its viewport and camera and reading its own pane's
   session (`makeSelectionHandles`... `makeCropLayer`). `useEditorsOf(s)` points every one of these globals at the active pane's, for
   `activate` and for closing the active pane. Left as one for the app until the Layers pane can follow the active document: the
   vector editor (it listens for keys on `document` all the time), the Draw layer, the form layer and the PDF tools (they share the
   Layers pane, or listen on `window`), so pictures, drawings and a PDF's own pages still keep the keyboard in their pane. Then the
   Layers pane follows the active document: each pane has its own Draw layer and picture layers list (`makeDrawLayer`,
   `makePictureLayers`) and loads its own vector editor the first time it shows a drawing (`loadVector`, `editors.vectorLoading`),
   all putting their lists in the one Layers pane; `useEditorsOf` hides every list but the active pane's, and each frame keeps the
   other panes' drawings and Draw layers following their own cameras. The vector editor, which listens for keys on `document` all
   the time, acts on them only while its pane is the active one (`VectorEditorHost.isActive`). Checked: a picture in one pane and a
   drawing in the other, the Layers pane showing whichever was clicked last. Then a PDF's own pages: the form layer, the PDF text
   layer and the PDF tools are made per pane (`makeFormLayer`, `makePdfTextLayer`, `makePdfTools`, the tools in their pane's form
   layer), and the two that listen for keys on `window` act on them only while their pane is the active one; no kind of document
   keeps the keyboard in its pane any more, except while the audio editor is open. What is built for a pane refers to it by id and
   asks for the session it shows now (`paneOf`): each open makes the pane a new session, and a vector editor that kept the one it
   was loaded for stopped taking arrow keys once a drawing was opened again in place (`accessibility/controls.spec.ts`). A press in
   another pane makes that one active before what was being typed in this one is committed (on blur), so a commit, a timer or a
   finished promise takes its document when it starts, never the global `session` when it ends
   (`panes/left-for-other-pane.spec.ts`). Left: the
   address, which still follows any pane's open (step 10).

   Step 9 so far: each pane's F6 stops are its own (`documentRegions(s)`: its viewport, or the parts of its own editors), and focus
   moving into a pane (F6, Tab into its editor) makes it the active one, as a click does, leaving the focus where it went
   (`activate(s, { focus: false })` from `focusin` on the pane). Screen Reader Mode follows the keyboard: on `activate` its reading
   layer goes beside the textarea in the active pane, takes its pages from that pane's channel and starts again with that document
   (`ScreenReaderSupport.follow`); the caret mirror is the textarea itself, which moves with it. A pane other than the first is a
   region named after its document (the page's one `main` is the first pane's), the name kept with the pane's tab title. The test
   pane opens without taking the keyboard, and reads the document's name before it exists (it had been taking the new, empty
   pane's).

**D. Opening and saving per pane ★**

10. **Opening into a pane.** `OpenOptions.pane`; a ticket per pane in place of `openTicket`; `beginOpen` split into the session's
    part and the app's (the address, Back and `viewDocKey` stay the first pane's); Split Right showing the No Document screen with
    Open; Open to the Side (the gesture decided above); a pane's document remembered on this device and opened when it is shown after
    a restart; closing a document pane letting its session go with nothing opened after it. Done: an open names its pane
    (`OpenAsk.pane`, a session's id; none: the active pane), and every opener begins by making that pane the active one
    (`intoPane`), so the whole open path, which works on the active session, is that pane's, and so is each continuation after a
    wait (every opener an open hands on to calls it again). Tickets are per pane (`openTicket(pane)`, `nextOpen`), so an open in one
    pane doesn't stop one on its way to another. The source an open was asked by is the session's (`viewKey`, was the app's
    `viewDocKey`). The address, Back and the document to carry on with are the first pane's: `openSource` and `rememberInUrl` set
    them only for it, `address()` stands for the other `setUrl` calls, and Back opens into the first pane whichever has the
    keyboard. Another pane's session takes its pane's id, which the layout keeps, so what it has open is remembered by that id on
    this device (`rememberPaneDoc`, `golemdocs.paneDocs`, not synced) and opened in it again after a restart, once the first pane's
    document is open, the keyboard staying with the first pane; closing the pane forgets it. A new pane opens No Document (its
    Open and New buttons work in it), unless something is already on its way to it. Split Right and Split Down on a document make
    another document pane (`PaneKind.splits`); Open to the Side is Alt-click (Option-click) and Alt+Enter on a document in Files and
    on the Documents screen, and an item after Open on a document's menu in both. Until stage 4 is done these are behind Admin ›
    Debug › Several document panes (test) (`panes`), which replaces the copy-of-this-document test pane; turned off, the other
    document panes close. Checked: `e2e/panes/document-panes.spec.ts`. Left for step 11: what `beginOpen` resets app-wide (the
    status, the side panes) already follows the pane being opened, since it is the active one; saving and rooms are still the
    active session's.
11. **Saving and rooms per session.** The save and room functions take a session; `pagehide` and `visibilitychange` save and leave
    every session; each "still current" check reviewed as "still open" or "the active one"; ignored words per document.
    Done: saving takes the session it saves (`documentEdited`, `saveIfEdited`, `saveInBrowser`, `saveNow`, `sharedEdited`,
    `uploadShared`, `editorSave`, `editorBytes`, `fileName`, `makeThumbnail`, `rememberView`, `rememberInUrl`; the active one by
    default), reading that session's own editors (`editorsOf`, the page view included; the audio editor is only ever the active pane's). The autosave timer keeps the session that was edited: before, a pause that came after a click into another pane saved
    that pane's document instead (`e2e/panes/document-panes.spec.ts`). What a save then shows (the thumbnail, the address or the
    pane's memory, the status) goes to the session its pane shows by then (`paneOf`), the status only when that is the active one.
    `pagehide` and `visibilitychange` remember the view, save and (on `pagehide`) leave the room of every session, and closing a
    pane saves its document first (the worker answers a request sent before the document closes, so every save asks for the bytes
    before it awaits anything). The pane is let go of once that save is done (`release`): its surface's handlers, its resize
    observer and its waiting work at once, then its editors (a workbook's own worker with them) and the session. Each pane's text,
    sheet and slides editors report their edits against the session that pane shows (`wireTextEditor` and the like), and a
    pane's layouts reach Pages, Overview, the outline and the reading layer only while it is the active one. The words and rules ignored in
    a document are the document's in the layout worker (`OpenDocument.ignored`, starting empty; the dictionaries take a document's
    before checking its text, `useIgnored`), and a plain text file's are those sent with no document open; ignored words that
    change on another device reach every pane's document. The "still current" checks (`session.doc === doc`, 88 of them) stay "the
    active one", since the work after them acts on the active session: work for a document whose pane lost the keyboard meanwhile
    is dropped, as it was for a document closed meanwhile. The ones in an open's own callbacks take the pane's session: storing a
    file just opened, saving what the journal can't keep, and a room putting a newer copy in place (opened again in its own pane).
    Left for step 12: the room handles for text files and workbooks (`leaveTextRoom`, `leaveSheetRoom`) and the others' pointers
    are still the active pane's.
12. **Open to everyone.** The second pane takes every format, editable; `golem.doc.in(paneId)` asks that pane's session; e2e specs
    for each kind of document in a second pane, for typing in each pane, and for the accessibility path; the CHANGELOG line, and the
    marketing site's panes section if it shows them. Done: every kind was opened in a second pane and drawn there (Word,
    Markdown, plain text, a workbook, a CSV, a deck, a PDF, a picture, a drawing, a video, an HTML page in each of its views) with
    no errors. Room news goes to the document in its own pane (`roomStateChanged(state, s)`, the others' pointers, read-only, a
    room lost or released), and the workbook, deck, audio and text-file rooms keep the pane they were joined for (`paneOf`). What
    goes through the open path for a pane without the keyboard (a watched document saved by its holder, the account's newer copy)
    waits until that pane has it (`whenActive`), rather than taking the keyboard from another pane: a watched document can't be
    changed meanwhile, and the other is only put in while nothing here is unsaved. `golem.doc.in(paneId)` asks that pane's session
    (`paneSession`). Print Layout or Flow is the pane's (`DocumentView.mode`), set for the kind of document that opens in it, as
    main's per-kind views (0.54.0) now do: a Markdown note in Flow beside a Word document in Print Layout. The Debug flag is gone:
    Split Right and Open to the Side are for everyone, except on a narrow window, which shows one pane at a time. Checked:
    `e2e/panes/document-panes.spec.ts` (splitting, Open to the Side, the address and Back, a restart, closing, saving in a pane
    without the keyboard, a narrow window, the view per pane) and `e2e/accessibility/document-panes.spec.ts` (the Window menu, the
    region and its name, F6, typing in each pane, `golem.doc.in`). The marketing site has no panes section. A manual pass with a
    screen reader is still wanted: two documents, F6 between them, and what is read as each gets the keyboard.

## Size

Steps 1–3: about two days. Steps 4–7: two to three. Steps 8–9: three to four. Steps 10–12: three. About two weeks in all.
