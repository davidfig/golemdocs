# Panes and several documents at once

Plan, 2026-11-28, not started. Golem Docs gets a pane system: the window is split into any number of panes, side by side and one
above another, each resizable and movable. A pane holds anything the app shows: a document of any kind, an AI chat, the list of
chats, Files, the Pages thumbnails, Comments, Search. Every panel the app has today becomes a pane kind, so one component serves
everywhere it appears, and the same document can sit beside a chat, another document, or its own thumbnails.

The pane layout itself is moderate work. Several documents open at once is not: the editor is built around exactly one open document,
so that part is a refactor of most of the app, done in stages, each shipped behind the full e2e suite.

## What exists today

The app shows one document at a time, and nearly everything assumes it.

| Piece | Today | References |
| --- | --- | --- |
| The open document | `current` in `client/src/main.ts` (one `OpenDocument`: id, name, kind, room, unsaved state, journal...) | about 330 in `main.ts` (9,900 lines) |
| Drawing | one WebGL2 canvas (`#canvas`) and one `Camera` over `#viewport`; `pages`, `pagesById`, one renderer and image cache | camera 144, pages 164 |
| Layout | one layout worker (`layout/layoutWorker.ts`) holding one open document (`current`, about 50 uses); `open` replaces it, and messages carry a `doc` number only to drop answers about the document before | the protocol's `ToWorker` / `FromWorker` |
| Other editors | singletons drawn over `#viewport`: the large-text editor (`textView`), workbooks (`sheetView`), decks (`slidesView`), audio and video (`mediaView`), HTML pages (`pageView`) | 17 to 124 each |
| Editing state | one selection, caret, undo flags, find, spelling menu, comments, draw and crop layers, picture and vector tools | spread through `main.ts` |
| Collaboration | one room for the open document (`collab/roomClient.ts`, `leaveTextRoom`, `joinRoomOf`) | |
| Saving | autosave, the edit journal and undo history for `current` (`saveInBrowser`, `storage/editJournal.ts`) | |
| Chrome | menus, toolbars, title, status bar and footer read one `ChromeState` built from `current` (`chromeHost.ts`, `ui/formats.ts`) | |
| Panels | Files (`ui/filesPanel.ts`) and Pages (`ui/pagesPanel.ts`) prepended to `#workspace`, Comments in `#viewport`, the layers panels, Search; each a class with its own `el`, toggled and sized one way each (`ui/sidebarResize.ts`) | |
| Keyboard | F6 cycles fixed regions (`ui/focusRegions.ts`, `regions()` in `main.ts`) | |
| Address and automation | `?doc=` names the one document; `window.golem.doc.*` reads it | |

What helps: the editors and panels are already classes with an element of their own, the layout worker already tags its messages
with a document number, and formats, storage, sync and the vault know nothing of how many documents are open.

## The design

### The layout

A tree, kept per device:

```ts
type Layout = Split | Group;
interface Split { kind: 'split'; direction: 'row' | 'column'; children: Layout[]; sizes: number[] /* fractions */ }
interface Group { kind: 'group'; id: string; panes: PaneRef[]; active: number }
interface PaneRef { kind: string /* 'document' | 'chat' | 'chats' | 'files' | 'pages' | 'comments' | 'search' ... */; state: unknown }
```

- **A group is a stack of panes with tabs**, as in VS Code: a group of one shows no tab bar, just a slim header with the pane's title
  and its menu. Moving a pane is dragging its tab or header: onto another group's middle to stack it there, onto an edge to split.
  (Without tabs, "move" can only swap or split, and a second chat would always need a new split.)
- **Dividers** resize with the pointer and with arrow keys when focused (`role="separator"`, as `sidebarResize.ts` does today, which
  this replaces). Double-click evens the split. Each pane kind gives a minimum size.
- **One pane is active**: the one with the focus, or the last that had it. Menus, toolbars, the title, the status bar and `?doc=`
  follow the active document pane. A pane that is not a document (a chat, Files) keeps the last document pane as "the document":
  Pages, Comments and the chat's context follow it, as VS Code's outline follows the last editor.
- **Kept per device**, not synced (screen layout, see `settingsSync.ts`), restored at start with each pane's content. A layout from a
  wider screen collapses to fit.
- **Phones and narrow windows**: no splits. One pane fills the window, with a switcher (the group's tabs as a menu). The layout is
  kept as it was for when the window is wide again.

### Pane kinds

Each pane kind registers once and is loaded when first shown (the lazy-loading rule in AGENTS.md):

```ts
interface PaneKind<S> {
  id: string;
  title(state: S): string;
  icon: string;
  min: { width: number; height: number };
  /** Builds the pane into `el`; null for a pane that can't be restored (its document is gone). */
  create(el: HTMLElement, state: S, host: PaneHost): Promise<Pane<S> | null>;
}
interface Pane<S> {
  focus(): void;
  /** Its F6 stops, in order (a document's ruler, page and comments; a chat's list, conversation, composer). */
  regions(): Region[];
  state(): S;               // what the layout keeps to restore it
  resized(): void;
  dispose(): void;
  /** Commands it adds while active (a chat's Stop; a document's whole menu set). */
  commands?(): Command[];
}
```

| Pane kind | From | Notes |
| --- | --- | --- |
| Document | the editor, after the session work below | any format: text, PDF, workbook, deck, picture, drawing, audio and video, HTML page view, large text |
| Chat | `chat/view.ts`, built as a panel on the M1 branch | any number; each its own conversation |
| Chats | the chat list from `chat/view.ts` | opens a chat in the chat pane last used, or a new one |
| Files | `ui/filesPanel.ts` | opens a document in the last document pane |
| Pages | `ui/pagesPanel.ts` | thumbnails of the active document |
| Comments | `ui/commentsPanel.ts` | of the active document |
| Search | `ui/searchPanel.ts` | Search All; results open in the last document pane |
| Layers | `ui/layersPanel.ts`, `ui/pictureLayersPanel.ts` | of the active picture or drawing |

The dashboard and the "nothing open" screen stay what fills a document pane with no document.

### Several documents: sessions

Everything `main.ts` holds about the open document moves into a `DocumentSession`: the `OpenDocument`, its camera, pages, selection,
undo flags, editor overlay (text, sheet, slides, media, page), room, autosave and journal, find state, and the tools' state. `main.ts`
keeps what is the app's (account, library, vault, chrome, panes) and asks the active session for the rest.

- **Drawing.** Browsers give a page about 16 WebGL contexts, and each would load its own glyph atlases and textures. So there stays
  one WebGL2 canvas, the size of the window, under the panes; each document pane is a rectangle on it, drawn with its session's camera
  inside a scissor rectangle. Fonts and atlases are shared. DOM overlays (the text editor, the sheet grid, form fields, the caret
  mirror) are placed per pane. A pane that is hidden or behind a tab draws nothing.
- **Layout worker.** One worker holding a map of open documents by session id, rather than a worker each: fonts and dictionaries are
  loaded once, and memory stays bounded. Every message names its session (the `doc` number becomes the session id). A long job in
  one document (laying out a book) holds up the others, so the worker yields between pages, and a second worker is the fallback if
  that is not enough.
- **Collaboration, saving and undo** are per session already in what they keep; they move with the session, each with its own room.
- **The same document in two panes** shares one session, with a camera each, and edits show in both. Until that lands (stage 6),
  opening a document already open focuses its pane.
- **How many at once.** Each open document costs memory in the worker and textures on the GPU. Documents in panes that are not visible
  give back their textures, and past a limit (to measure, around 8 on a phone-class device) the least recently shown is closed and
  reopened when shown.

### Keyboard, screen readers, menus

- **F6** moves from pane to pane, and through each pane's own regions, in reading order. The active pane is announced by kind and
  title.
- **Commands** for everything the pointer does: Split Right, Split Down, Move Pane Left, Right, Up and Down, Move to New Group, Close
  Pane, Next and Previous Pane, Maximize Pane (toggle), Even Out Panes. Moving or closing a pane is announced.
- **Menus**: a Window menu (or View › Panes) with the split and move commands in one group, Show Files, Pages, Comments, Chats and Chat
  in another, Maximize and Even Out in a third (the menu rules in AGENTS.md: grouped, no group of one). Each pane's header has a menu
  with the same commands for that pane, in the same order.
- Dividers and tabs work in High Contrast and forced colours; nothing animates when reduced motion is asked for.

### Address and automation

- `?doc=` names the active document pane's document, as today, so links keep working. The layout is not in the address.
- `window.golem.panes`: `list()`, `split(paneId, direction, kind, state)`, `move(paneId, target)`, `focus(paneId)`, `close(paneId)`.
  `golem.doc.*` acts on the active document pane, and `golem.doc.in(paneId)` on another. The e2e specs read panes through this.

## Stages

Each stage ships on its own, behind the full e2e suite, with the app working as before at the end of it.

| | Stage | What changes for people | Size |
| --- | --- | --- | --- |
| 1 | **Pane layout, one document.** The layout tree, dividers, groups with tabs, moving, the commands, F6, kept per device. Pane kinds: the document area (as one pane, holding today's single document), Chat, Chats, Files, Pages, Comments, Search. `sidebarResize.ts` and the panels' own toggles go. | Chats beside the document, any number of them; panels moved and sized anywhere | 1–2 weeks |
| 2 | **`DocumentSession` extracted.** Pure refactor: one session, everything per-document moved into it. No behaviour change. | Nothing | 1–2 weeks; the riskiest |
| 3 | **Drawing several sessions** on the one canvas, by pane rectangle; the worker's map of documents. A second document pane opens read-only. | Two documents side by side, the second for reading | 1 week |
| 4 | **Editing in any pane**: the overlay editors per session (text, sheet, slides, media, page), selection, undo, find, rooms and autosave per session. | Edit any document in any pane | 1–2 weeks |
| 5 | **Memory limits**: textures given back for hidden panes, documents closed past the limit and reopened when shown. | Many documents open without slowing down | days |
| 6 | **One document in two panes**: one session, a camera per pane. | The same document in two places (top and bottom of a long report) | days to a week |

Stage 1 doesn't wait on the rest: the pane kinds it adds are the same ones the later stages use, and the document pane is written
against the session interface from the start, with one session behind it.

## Risks

- **Stage 2 touches most of `main.ts`.** Done as a series of small moves (state by state into the session object), each run through
  the full e2e suite, never as one big change. Other agents edit `main.ts` constantly, so each move is merged quickly.
- **Rendering bugs** at pane edges (scissoring, device pixel ratios, overlays placed wrong in a split). The e2e suite gains specs
  for two document panes of each kind.
- **Worker contention** with several large documents. Measured in stage 3; the second worker is ready as a fallback.
- **The older shell** (`desktop/`) is unaffected: panes are page code only.

## Questions for David

1. **Tabs in a group** (recommended, as above), or one pane per split only?
2. **Phones**: one pane at a time with a switcher, as proposed?
3. **The same document twice** (stage 6): needed early, or last as planned?
4. **A Window menu**, or the pane commands under View?
5. **Stage 1 first, now**, so chats sit beside documents within a couple of weeks, while stages 2 onward are planned in detail?
