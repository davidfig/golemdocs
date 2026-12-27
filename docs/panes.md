# Panes and several documents at once

Plan, 2026-11-28. Stage 1 is built (see [Stage 1, as built](#stage-1-as-built)); stages 2 to 6 are still to do. Golem Docs gets a pane system: the window is split into any number of panes, side by side and one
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
interface Split { type: 'split'; direction: 'row' | 'column'; children: Layout[]; sizes: number[] /* px each child wants */ }
interface Group { type: 'group'; id: string; panes: PaneRef[]; active: number }
interface PaneRef { id: string; kind: string /* 'document' | 'files' | 'pages' | 'outline' | 'comments' | 'search' | 'layers' ... */; state?: unknown }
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
| Chat | `chat/mount.ts`, `chat/view.ts` | any number; each its own conversation, and a conversation in one at most |
| Chats | `chat/mount.ts`, `chat/list.ts` | opens a chat where it is shown, else in the chat pane last used, or (⌥, or Open in New Pane) a new one |
| Files | `ui/filesPanel.ts` | opens a document in the last document pane |
| Overview (`pages`) | `ui/pagesPanel.ts`, `ui/flowMap.ts` | thumbnails of the active document's pages; in Flow view, a map of the whole document |
| Comments | `ui/commentsPanel.ts` | of the active document |
| Search | `ui/searchPanel.ts` | Search All; results open in the last document pane |
| Layers | `ui/layersPanel.ts`, `ui/pictureLayersPanel.ts` | of the active picture or drawing |
| Frames | `ui/framesPanel.ts` | of the active GIF, below it; opens by itself with an animated GIF (`openFramesByDefault`) until the person closes it (`golem.framesPaneClosed`, this device only) |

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
| 2 | **`DocumentSession` extracted** ([plan](panes-stage-2.md)). Pure refactor: one session, everything per-document moved into it. No behaviour change. | Nothing | 1–2 weeks; the riskiest |
| 3 | **Drawing several sessions** ([plan](panes-stage-3.md)) on the one canvas, by pane rectangle; the worker's map of documents. Ground work only (steps 1–4: the worker's documents by number, Flow per document, a channel per document, drawing in a rectangle); the canvas, pointers, sessions by pane and the second pane itself go with stage 4 (decided with David). | Nothing yet | days |
| 4 | **Editing in any pane** ([plan](panes-stage-4.md)): the overlay editors per session (text, sheet, slides, media, page), selection, undo, find, rooms and autosave per session. Takes in stage 2's steps 11 and 15 ([plan](panes-stage-2.md)): the session builds its editors and is made after what it uses. Done: Split Right and Split Down on a document (the new pane and the one it splits share its room equally), and Open to the Side (Alt-click, Alt+Enter, a menu item in Files and on the Documents screen). | Edit any document in any pane | 1–2 weeks |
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

## Stage 1, as built

The code is in `client/src/panes/`:

| File | What it does |
| --- | --- |
| `layout.ts` | The tree and every change to it, pure (tested in `client/test/paneLayout.test.ts`): `insert`, `move`, `remove`, `activate`, `resize`, `evenOut`, `normalize`, `parse` (a saved layout is checked: unknown kinds and duplicates are dropped), and `place`, which turns the tree and the workspace's box into a rectangle per group and per divider |
| `kinds.ts` | The registry: `registerPaneKind` with a `PaneKind` (`id`, `title`, `min`, `size`, `grows`, `single`, `fixed`, `splits` (a kind of one that Split still makes another of: the document pane), `available`, `home`, `create`, `closed`). `create` gets a `PaneHost` and returns a `PaneView` (`el`, `lead`, `actions`, `title`, `focus`, `regions`, `setVisible`, `resized`, `dispose`). Chat and Chats register here later, with no change to the core |
| `paneSystem.ts` | `PaneSystem`: draws the groups, tab bars and dividers in `#workspace`; dragging tabs, dividers, the keyboard, the pane menu, maximizing, the narrow-window switcher, F6 regions and saving the layout |
| `documentPane.ts` | The document pane, written against `DocumentSession` / `DocumentSessions`; the session behind it is `session/documentSession.ts`'s class (one, `main`, until stage 3) |
| `commands.ts` | The Window menu's commands (`window.*`) and the menu itself |
| `panes.css` | Frames, tab bars, dividers, the drop indicator, the switcher; forced colours and reduced motion |

How it differs from the plan above, and the rules it keeps:

- **Sizes are pixels, not fractions**: each child of a split asks for a width (or height); what is left over, or missing, goes to the
  groups that grow (the document's), so side panes keep their size as the window changes. With no growing group, every child
  grows in proportion. A pane is never made smaller than its kind's `min`.
- **Frames are never moved in the DOM** once made: each is absolutely placed in `#workspace`, so the WebGL canvas, an HTML page's
  frame and a playing video are never reparented. For reading order (and F6) the other frames are put before or after the document's.
- **A pane can be dormant**: a kind's `available()` says whether it has anything to show (Overview only beside a document with pages, in any view; Comments
  only when there are comments, Layers only for a picture or drawing, Outline only when Window › Outline is on). A group whose panes
  are all dormant takes no room and keeps its place for when they come back.
- **Showing a pane from the menu** (Window › Files Sidebar, Overview, Comments...; `PaneSystem.toggle`): a pane on the screen is
  closed; one open but out of sight (behind another tab, or with another group maximized) is brought forward; a dormant one is
  kept, taking no room until it has something to show.
- **Headers**: a group of several panes shows its tabs; a group of one shows its title as a single tab. With only one pane in the
  window (or on a narrow window) there is no header at all, so the app with only the document open looks as it did. The document
  (a kind with `titledByWindow`) alone in its group has no header either, since the window's title already names it; it gets one
  when it shares its group with other tabs, or when another document is showing beside it. With the Mac app's title row hidden
  (`PaneSystem.setWindowBar`), every pane on the screen has a header, the document's included, and the active document's holds
  the save indicator and the account (docs/architecture/desktop.md, Title bar). With nothing open in the only document pane
  (`PaneView.empty`) that header shows just the account: no name, format or save indicator. A single tab's title has all the room the header
  leaves (tabs among several are capped at 220 px) and ends in "…" only without it. A view that can be renamed (`PaneView.renamable`
  and `rename`: the document's) is renamed in place on its tab: double-click the title, or F2 on the tab, puts a field over it;
  Enter or a press elsewhere keeps the name (the pane's session becomes the active one), Escape leaves it.
- **Drop targets**: within 24 px of a side another group is beyond (the divider between them included, and the header row
  too), the pane goes beside the group on that side: aiming for the line between two panes puts it between them, even while
  the tab is dragged along the headers. Otherwise, over a group, its tab bar stacks; the quarter of it nearest an edge splits
  there; the middle stacks. The window's own sides take only their outermost 6 px (and, at the bottom, the status bar below the
  panes), so a group reaching the window's edge (Files down to the bottom) keeps its own edge there.
- **The drop box**: while a tab is dragged, the box shows where the pane will be and how big: beside a group or along the
  window's edge, its own rect in the layout the drop would make (`layoutAfter`, placed as `draw` places), and, going between two
  groups, at that size but centred on the line between them, over both (`straddle`), so it reads as between them rather than as a
  smaller copy of one; onto tabs, the group it joins.
- **Moving without dragging**: Move Pane Left/Right/Up/Down step into the neighbouring group; Move Next To › a pane › a side (or As a
  Tab) puts it straight beside any other pane (`PaneSystem.nextToChoices`, shared by the Window menu and each pane's menu). Along a
  split, a pane put beside another asks for its own size and neither is halved: the document takes up the difference.
- **Swapping**: Swap With › a pane trades two panes' places (`layout.swap`, `PaneSystem.swapChoices`). Two panes alone in their
  groups trade whole groups, and along one split each takes its size with it (Files above Pages becomes Pages above Files, each as
  tall as before); across splits each keeps the room of its place. Panes among tabs trade places in the tab stacks.
- **A pane closed and shown again** comes back where it was: the system remembers the group it was stacked in, or the pane it was
  beside, the side and its size (`places`). A kind with no remembered place goes to its first `home` that exists.
- **Pane kinds in stage 1**: document (fixed, cannot be closed), Files, Pages, Outline, Comments, Search (Search All Documents, no
  longer a dialog), Layers, Chat and Chats (`chat/mount.ts`; see [ai-chat.md](ai-chat.md)) (the picture tools' and the vector editor's panels in one pane). Their own close buttons, headers and
  resize handles are gone (`ui/sidebarResize.ts` is removed); a pane's own buttons go in its
  header: `lead` right after its title (Files' Back, New Folder), `actions` at the far end by its menu (Files' Collapse All), kept
  apart so buttons with different jobs aren't pressed for each other. A pane alone in its group keeps its title its own width
  (`.wm-pane-single`) for this; when the bar folds, both sets go in the pane's menu.
- **Kept per device** in `localStorage` under `word.panes` (`{ version: 1, layout, places }`), not in `SYNCED_KEYS`. The first time,
  the layout is built from the old `word.filesPanel`, `word.pagesPanel` and `word.layersPanel` choices and widths.
- **Narrow windows** (`narrow()` from `ui/popup.ts`) show the active pane alone, with a list at the top (`choiceButton`) to pick
  another; opening a document from Files or Search shows the document.
- **Automation**: `window.golem.panes` has `list`, `layout`, `active`, `show`, `split`, `move`, `focus`, `close`, `maximize`,
  `evenOut`, `resize` and `restore` (see [automation](architecture/automation.md)). The e2e specs are `e2e/panes/panes.spec.ts` and
  `e2e/accessibility/panes.spec.ts`.

## Decisions

David's answers to the plan's open questions (2026-11-28):

1. **Tabs in a group**: yes. A group stacks panes as tabs; a group of one shows a slim header instead of a tab bar.
2. **Phones and narrow windows**: one pane at a time with a switcher, the layout kept for when the window is wide again.
3. **The same document twice**: last, as planned (stage 6). Until then, opening a document that is already open focuses its pane.
4. **Menus**: a new Window menu holds the pane commands.
5. **Stage 1 first, now**: yes. The pane system is split off from the AI chat work (the `worktree-local-brain-sync` branch) and lands
   first; Chat and Chats become pane kinds on top of it afterwards.
