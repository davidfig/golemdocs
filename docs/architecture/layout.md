# Layout

Layout turns a document model (`WordDocument` from `@golemdocs/docx`) into positioned pages: glyphs, rectangles and images in page-relative points, independent of any file format or renderer. It runs in a Web Worker that also owns the document, the editor and the multiplayer replica, so typing and big relayouts never block the UI thread. This doc covers the layout engine (`layout/`), the worker and its message protocol (`client/src/layout/`), incremental relayout, and the spelling hooks.

## How it works

```
 main thread                       layout worker (layoutWorker.ts)                 layout/ package
 -----------                       ---------------------------------               ---------------
 LayoutClient.command(wire) -----> handleInbox() (strict order)
                                    OpenDocument.runCommand -> Editor.apply  -----> session.invalidate(changed paras)
                                    pump(): while session.needsLayout:
                                      session.run({onPage, onSlice, ...}) ------->  paginate(): restart one page early,
                                         every SLICE_MS (12 ms):                     layoutParagraph / layoutTable per block,
                                         flush() = encodePage + post                 stop when a page's PageStart matches an
 applyLayout(update) <------------- {type:'layout', pages, order, drop,              old page past all changes (Converged)
 applySelection()                     overlays, faces, selection}
```

1. **Input.** `LayoutSession.create(doc, fonts)` (`layout/src/document.ts`) resolves styles, loads the faces, CJK/extra pages and math font the document needs (see [Rendering](rendering.md), "Fonts and atlases"), then `run()` paginates. The worker never lays out a paragraph directly; it asks the session.
2. **Output.** `PageLayout` objects (`layout/src/display.ts`): `glyphs` (per face: `GlyphList` of 20-byte instances), `background` / `foreground` `RectList`s, `images`, and `lines: LineRecord[]` (the geometry the editor uses for carets and hit-testing; never sent to the main thread). `encodePage` (`layout/src/wire.ts`) strips a page to typed arrays and JSON-safe values for transfer. Model objects never cross the thread boundary (an `ImageItem` keeps the `Drawing` it shows, so a click can find it; `encodePage` leaves it off).
3. **Pagination.** `paginate()` walks sections (`splitSections`) and their blocks through `LazyBlocks`, which lays blocks out on first use in order (list numbering advances as blocks are laid out) and keeps only a small window alive. It handles page and column breaks, columns (`SectionGeometry.columns`, equal widths), keep-with-next chains, keep-lines, widow/orphan control, space-before suppression after natural breaks, odd/even-page section breaks, floating images (`placeFloats`), table row splitting across pages with repeated header rows, and headers and footers (laid out as overlays after the body, because they need the page count; `onHeaderFooter`).
4. **Paragraphs** (`layout/src/paragraph.ts`): `layoutParagraph(paragraph, ctx, width)` collects visible text and run styles (`TextCollector`, `runs.ts`), shapes glyphs with face metrics (advances, with fallback to extra and CJK pages per character, and to the emoji pages for a whole emoji sequence, which is one glyph whose later UTF-16 units are joined to it; see [rendering](rendering.md)), then breaks lines greedily. A break is allowed after a space, tab, soft hyphen, after a hyphen or dash followed by a word character, before and after an emoji (never inside one, or inside a surrogate pair), and between CJK characters per kinsoku rules (`isBreakAfter`, `cjkBreakBetween`, `noLineStart`/`noLineEnd` in `fonts/cjk.ts`). Tab stops with leaders, justification (spaces stretch except on the last line), alignment, line spacing rules (`auto`, `exact`, `atLeast`), underline/strike/highlight rects, list labels, check boxes, inline images, math (`layout/src/math/`), and formatting marks (`marks.ts`) are all emitted per line. Each `LineLayout` also keeps caret stops (`stops`) and `SourceSpan`s mapping visible offsets to model offsets (`offsets.ts`). Text can be shown that is not in the model (removed text drawn where it was, `ShownText`): `LayoutSession.setShownText` gives it by paragraph, and it is laid out as a span standing for no model positions, which the caret steps over (see [track-changes.md](../track-changes.md)).
5. **Tables** (`layout/src/table.ts`): `layoutTable` resolves the grid, widths (including percentage), cell merges, conditional style formatting (`tblLook` banding), borders and shading, and lays each cell's content as a `BoxLayout` (nested blocks). `emitRow` / `emitRowSlice` draw whole rows or the part that fits on a page.
6. **Caching.** `layoutParagraph` caches per `Paragraph` object in the session's `ParagraphCache`, keyed by font page versions, width, layer, list label and so on (`CachedParagraph`). It keeps only the most recently used paragraphs, up to `PARAGRAPH_CACHE_LINES` lines (a few hundred pages): it only saves shaping a paragraph again, and keeping a whole book's (a few kB a line) ran a 30,000-page document out of memory. Pages never depend on it, as each keeps its own glyphs and its lines' caret stops. A laid-out line holds its arrays as views on one buffer (`LinePacker`), with empty ones shared, except `stops`, which pages keep after the cache lets the line go. Edits delete the changed paragraphs' entries. Page-dependent layouts (headers/footers with page fields) are not cached.

## Incremental relayout

- Every `PageLayout` records a `PageStart` (`document.ts`): the pagination state at the top of its body (section, block, line, row, list counters, previous-block spacing state, and whether layout can `restartable` there).
- `session.invalidate(paragraphs, {structural?})` records dirty paragraphs and the earliest page holding them. `invalidateStyles()` and structural changes (sections, styles, Flow width, formatting marks) restart from page 0 and disable page reuse (`noReuse`).
- `run()` restarts **one page before** the first change (keep-with-next and widow control can pull content back), at a restartable page. As each new page starts, `sameStart` compares its state with old pages past every change; on a match it throws an internal `Converged` and **keeps the old pages from there on**, moved if the count changed. Pages keep their ids when kept, so an edit sends only changed pages (`LayoutUpdate.pages`, with `order` listing every id and `drop` listing removed ones).
- An edit that shifts everything after it (a line added early in a 500-page document) re-paginates to the end in slices, nearest pages first. Every `sliceMs` the worker `flush()`es finished pages and yields via `MessageChannel` (`yieldTask`) so newer commands get in. A newer `invalidate()` during a slice throws `Superseded` and `run` returns `completed: false`; `pump()` loops until `needsLayout` is false.
- `session.displayPages` blends new pages with old ones after them while a run is in progress, so the screen shows a best guess; the editor's `geometry()`, `caret()` and `hitTest` use these.
- Large-document performance relies on: lazy block layout, the paragraph cache, convergence, slice streaming (first pages show quickly; `LayoutTimings.body/headers/fonts/read` are reported on `done`), GPU upload on demand, and `LayoutSession.linesOf(paragraph, hint)` searching outward from where a paragraph was last seen.

## The worker and its protocol

`layoutWorkerEntry.ts` is a stub that imports `layoutWorker.ts`; `vite.config.ts` forces the worker's code into a `layoutCore` chunk so Safari does not run the entry twice. `LayoutClient` (`client/src/layout/layoutClient.ts`) is the main-thread side; `protocol.ts` defines `ToWorker` and `FromWorker`. The worker loads fonts from `FONT_BASE` unless its name says otherwise (`layoutWorkerName(fontBase)`, read as it starts with `fontBaseOf`): the embeddable viewer's host serves its own.

- **Ordering.** Messages are handled strictly in order (`inbox`, `handleInbox`). Only the start of an `open` holds the queue (it waits for the locale). Commands sent while a document is loading wait on `OpenDocument.setUp`. Every message carries a `doc` number; the client drops answers for older documents (`message.doc !== this.doc`), but registers new faces from any document, since the worker will not resend them. The worker keeps every open document by its number (`documents`; [panes-stage-3.md](../panes-stage-3.md)): a message naming a `doc` acts on that one only. `open` names the document it `replaces` (dropped, its room handed over with `keepRoom`), and `close`, `leave` and `reflow` may name one; left out, they act on every open document, which is how a page with one document (the app's one document pane, the viewer) sends them. `latest` (the document opened last) is what an error nothing waits on is reported for. A read-only open leaves the shared dictionary's ignored words alone.
- **Page to worker:** `open` (a `DocumentSource` of ~30 kinds: docx, pdf, md, html, txt, welcome...; with `readOnly`, shown read-only from the start with no room: `OpenDocument.viewOnly`, for the [embeddable viewer](viewer.md)), `command` (a `WireCommand`: editor commands plus `format`, `spellNext`, `spellCheck`, `spellWords`, `spellAt`, `countWords`, `pasteHtml`, PDF commands...), `reflow`, `marks`, `locale`, `warm` (a document is still downloading: load the default font's faces now), `insertImage`, `shapes` / `vectorScene` (picture and drawing layers), `save`, `convert`, `media`, `linkAt`, `agent`, `spellText`, `outline` and `ping` (the [automation API](automation.md)), `headings` (the outline panel), `pointer` and `joinRoom` / `leave` (multiplayer), `close`.
- **Worker to page:** `opened`, `layout` (`LayoutUpdate`: faces, pages, overlays, order, drop, and the current `SelectionUpdate`), `done` (first full layout finished, with timings), `selection` (caret, highlight rects, spell marks, format state for the toolbar, comments, remote carets...), `error`, `notice`, `saved`, `media`, `linkAt`, `agentResult`, `spellText`, `outline`, `pong`, `roomState`, `pointers`, `remoteEdit`.
- **Request/response** pairs use a numeric `request` id (`save`, `convert`, `media`, `linkAt`, `agent`, `spellText`, `outline`, `ping`).
- `selection()` packs geometry into `Float64Array`s (`rects`: page, x, y, w, h; `spellMarks`: plus kind) that are transferred. A selection update accompanies every layout so text and caret change in the same frame.
- `OpenDocument` (`layoutWorker.ts`) holds the document, `Replica` (ops), `Editor` (`@golemdocs/editor`), `LayoutSession`, optional PDF view/annotator, picture layers, and the multiplayer `RoomClient`. PDFs shown as pages bypass the session: `pumpPdf` lays pages out lazily via `formats/pdfPages.ts`.

## Spelling and grammar hooks

- `spellCheck` (live on/off and the user's dictionary), `spellWords`, `spellNext`, `spellAt` are `WireCommand`s. `OpenDocument.spellMarks(editor)` asks `issuesOf(paragraph, ...)` for each paragraph on the pages in or near the view (`editor.marks` maps text offsets to line rectangles) and returns squiggle rects with kind 0 (spelling) or 1 (grammar). The page says which pages those are with a `view` message (`LayoutClient.view`, sent from the frame loop when it changes): positions in the page order (`nearRange`, the same pages `PageShelf` keeps unpacked), not ids, since a page laid out again after an edit gets a new id. Until it arrives every page is checked; checking every page of a book of tens of thousands of pages on each update ran the tab out of memory. The word being typed is not marked until the caret leaves it. A right click sends `spellAt` (with `check: false` while live checking is off): with no mistake under the point but a table cell, the worker moves the caret into that cell (unless the point is inside the selection) and answers `spell.table`, and the page shows the table menu (the Table menu's Insert and Delete commands) instead of the spelling one. With no mistake under a right click in editable text, it also answers `spell.word` (the word under the point and where it is), and the page's menu offers its synonyms (`textMenu` in `main.ts`), choosing one by selecting the word and typing over it. The menu opens at once; its Synonyms submenu says Loading… until the words arrive (a `PopupItem` whose `items` is a promise). The thesaurus lives in the worker: a `thesaurus` request (`LayoutClient.thesaurus`) answers a word's meanings, the worker fetching and reading `spelling/thesaurus.ts`'s file the first time, so the page never parses it. `selectWord` (an editor command) selects the word at the caret, for Tools ▸ Thesaurus. In a live block of an editable document, it also answers `spell.live` (the block's source, with the caret put in the block), and the menu offers Stop Updating, the `stopLive` command ([Live blocks](../live-blocks.md) §9).
- Dictionaries (`client/src/spelling/`) load lazily per language the first time a paragraph in that language is checked; marks are re-sent when they arrive (`loadingMarks`). Grammar rules are English only (`spelling/grammar.ts`). Squiggles are drawn on the main thread by `SelectionLayer` (see [Rendering](rendering.md)).
- `spellText` checks plain-text file lines without any document (used by the large-text editor).

## Key files

| Path | Role |
| --- | --- |
| `layout/src/document.ts` | `LayoutSession`: pagination, sections, columns, headers/footers, incremental relayout |
| `layout/src/paragraph.ts` | Line breaking, alignment, tabs, decorations, per-paragraph cache |
| `layout/src/table.ts` | Table and box layout, row slicing |
| `layout/src/runs.ts`, `context.ts` | Text collection, run style resolution (`RunStyle`, `LayoutContext`) |
| `layout/src/display.ts` | `PageLayout`, `LineRecord`, glyph/rect instance formats |
| `layout/src/wire.ts` | `encodePage`, `describeFace`, `EncodedPage`, `FaceDescriptor` |
| `layout/src/offsets.ts` | Visible text to model offsets (`SourceSpan`) |
| `layout/src/reflow.ts`, `marks.ts`, `source.ts` | Flow width, line length (`measure`) and break rules, formatting marks, Markdown source display (module-level switches) |
| `layout/src/fonts/`, `math/` | Font resolution and loading, equation layout |
| `client/src/layout/layoutWorker.ts` | The worker: `OpenDocument`, `pump`, `flush`, command dispatch, spelling, save/convert |
| `client/src/layout/layoutClient.ts` | The page's side: `LayoutConnection` (the worker, requests answered by number, faces, embeds), `LayoutChannel` (one document: its number, listener, Flow settings, every call about it) and `LayoutClient` (a connection with one channel and the app's calls; `channel()` gives more) |
| `client/src/layout/protocol.ts` | `ToWorker`, `FromWorker`, `LayoutUpdate`, `SelectionUpdate` |
| `client/src/layout/formatting.ts`, `selectionFormat.ts` | Menu/toolbar formatting actions and toolbar state |
| `layout/src/paragraph.ts` (`BorderBox`) | A paragraph's side borders and fill are in its cached lines; its top and bottom lines, and what joins it to a neighbour with the same borders and indents, are drawn as it is placed (`placeParagraph`, `layoutBox`), which is why a change to one paragraph never leaves a stale line on the next |
| `client/src/layout/dialogFormats.ts` | What the Font, Borders and Shading, Tabs, Bullets and Numbering and Styles dialogs (`ui/formatDialogs/`, one lazily loaded chunk) read and store; stored is only what differs from the style underneath |
| `client/src/layout/autoformat.ts`, `livePreview.ts` | Markdown shortcuts, source shown at the caret |
| `client/src/layout/autocorrect.ts` | Autocorrect as you type: pure rules (what the text typed so far should become); the worker's `autoCorrected` applies one as a single undoable replacement that Backspace takes back |
| `editor/src/` | `Editor`: commands, hit-testing (`navigation.ts`), selection geometry |

## Key data types

`WordDocument` (docx), `LayoutSession`, `PageLayout`, `PageStart`, `LineLayout` (per-glyph typed arrays) and `LineRecord` (editor-facing line geometry), `ParagraphLayout`, `TableLayout`, `SectionGeometry`, `RunResult` (`from`, `added`, `removed`, `moved`, `convergedAt`), `EncodedPage`, `LayoutUpdate`, `SelectionUpdate`, `WireCommand`.

## Invariants and gotchas

- All coordinates are points, page-relative, y down. Layout is pure and has no DOM; it runs in Node for tests and could run on a server.
- Always `session.invalidate(...)` the changed paragraphs (the `Editor` does this) before `run()`; include a paragraph that was split so the restart page is known. A paragraph never laid out forces a restart from page 0.
- `reflow`, `marks` and `source` are module-level switches (`setReflow`, `setFormattingMarks`, `setShowingSource`); after changing one the caller must relayout (`OpenDocument.relayout()`). Flow's settings are only the default: a `LayoutSession` can have its own (`session.reflow`, a `Reflow`), so two documents in two panes flow at their own widths. The worker gives a document its own when a `reflow` message names it (`OpenDocument.setFlow`), and puts every document back on the default when one names none. A pane's channel (`LayoutChannel.setReflow`) therefore never sends one unnamed: with nothing open in the worker (a pane showing a text file or a workbook) it keeps the settings and sends them, named, with the next document opened there.
- Edits that add text with uncovered characters must load pages first (`ensurePages`) or the glyphs fall back wrongly; `runCommand` does this before applying. Math needs `ensureMath`.
- Pages are transferred and then dead in the worker; the worker keeps layout objects it still needs and only encodes pages in `pending` that are still in `keep`.
- Messages may arrive while a document is still loading: anything that needs the document must await `setUp`. Never block the worker for long; slice and `yieldTask`.
- Table cell paragraphs are flattened for invalidation (`tableHasAny`): a change in a cell marks the whole table block dirty.
- Header/footer layouts are not cached and depend on page number/count; `layoutOverlays` re-lays them when the count changes.
- Tests: `layout/test/` (`layout.test.ts`, `incremental.test.ts` for convergence, `cjk`, `extraPages`, `math*`, `offsets`) and `client/test/layoutWorker*.test.ts`.

## Related docs

- [Rendering](rendering.md)
- [Plain text files](../text-files.md)
- [Chunked storage](../chunked-storage.md)
- [Localization](../localization.md)
