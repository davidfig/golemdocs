// Connects the menu bar and toolbars (./ui) to this app: which actions exist today, and how each
// one reaches the camera, the layout worker or the editor. As the editor grows operations
// (formatting, undo, tables…), add them to SUPPORTED and to perform(); the UI enables them.

import type { WireCommand } from './layout/protocol.ts';
import type { ToastKind } from './ui/toast.ts';
import { FORMAT_ACTIONS, TABLE_EDITS, type FormatAction } from './layout/formatting.ts';
import type { DocumentSource } from './layout/protocol.ts';
import { WDOC_EXTENSION } from './formats/wdoc.ts';
import { isZipName, sourceFromFile, stem } from './formats/source.ts';
import { isMediaName } from './media/mediaFiles.ts';
import type { DocumentEngine } from './documentEngine.ts';
import { writeClipboardRich } from './ui/clipboard.ts';
import { toPng } from './formats/imageCodec.ts';
import type { DrawStyle } from './formats/imageDraw.ts';
import { looksLikeText, usesTextEngine } from './formats/textFiles.ts';
import { nearestPage, type Bounds } from './document/arrange.ts';
import type { GpuPage } from './webgl/gpuPage.ts';
import { CSS_PX_PER_POINT, zoomAnchor, type Camera } from './view/camera.ts';
import type { FindTab } from './ui/findDialog.ts';
import type { Making, OpenAsk } from './session/documentSession.ts';
import { blankSource, lastNewKind, rememberNewKind, untitledNumber } from './ui/newKinds.ts';
import { PICTURE_KINDS, VECTOR_KINDS } from './ui/formats.ts';
import { acceptList, worksWithoutDocument, type ImageOp, type SheetOp, type SlidesOp, type MediaOp, type AudioOp, type VectorOp, type Action, type DocumentKind, type ActionKind, type ChromeHost, type FormMode, type ListedDocument, type HistoryStep, type Sample, type ViewMode, type ZoomTarget } from './ui/index.ts';
import { t } from './i18n/index.ts';

/** The types New makes by drawing a blank document's pages as a new document of its own (see `convertToPicture` in main.ts). */
const SEPARATE_KINDS = [...PICTURE_KINDS, ...VECTOR_KINDS];

/** A file asked for: the pane it opens in, whether it still is (nothing else was asked for there since), and the end of its loading screen. */
export type Asked = { pane: string; current(): boolean; end(): void };

export interface AppHooks {
  /** Show (or hide) the dashboard of all documents. */
  dashboard(): void;
  /** Puts the open document away, leaving no document open. */
  closeDocument(): void;
  /** No document is open (it was closed): only what needs none can be done. */
  nothingOpen(): boolean;
  /** Chooses the folder a new document is filed in: `folderId`, or (left out) the open document's. */
  prepareNew(folderId: string | null | undefined, making?: Making): Promise<void>;
  /**
   * New begins: the open document is covered by the loading screen, and what is typed is held for the one being made (ui/typeAhead.ts).
   * Gives what `open` is told, to know that document by.
   */
  beginNew(): Making;
  /** Runs something on the document being made, once it is open and its pane has the keyboard; false (not run) if something else has taken its place. */
  onceOpen(making: Making, run: () => Promise<void> | void): Promise<boolean>;
  /** The active document's view: its camera, and its size in CSS pixels (the pane's, not the canvas's). */
  view(): { camera: Camera; width: number; height: number };
  /** The caret's place in the view (CSS pixels from its top left), if the document has one: a zoom keeps it where it is. */
  caretInView?(): { x: number; y: number } | null;
  /** The zoom shown per camera zoom: 1, but for a picture whose page isn't its pixels' size (see `pictureZoomScale` in main.ts). */
  zoomScale?(): number;
  pages(): readonly GpuPage[];
  bounds(): Bounds;
  /** Opens a new document; `store: false` keeps it out of the library until it is edited (a blank that only becomes a picture or drawing). */
  open(source: DocumentSource, options?: { store?: boolean; making?: Making; pane?: string }): void;
  /** The names of the documents in the library, so a new one is not given a name already there. */
  documentNames(): string[];
  /** Opens a picked or dropped audio or video file, played from the file itself (and kept only if it is small enough: see media/mediaFiles.ts). */
  openMediaFile(file: File): void;
  /** A file is asked for: covers the editor with the loading screen for `name`. */
  loading(name: string): Asked;
  /** Takes a pane's loading screen away: nothing is opening there after all. */
  uncover(pane: string): void;
  openSample(id: string): void;
  /** Send changes that haven't reached the account yet, now. */
  syncNow(): Promise<void>;
  /** Share the open cloud document with other people. */
  share(): void;
  /** Mark the open document read if it is unread, unread if not (docs/unread.md). */
  toggleRead?(): void;
  /** Download a copy of the document as a file, in its own format. */
  download(): Promise<void>;
  /** Ask for a link to make of the selection (Insert ▸ Hyperlink). */
  showLinkDialog(): void;
  /** Ask for an equation, then insert it. */
  showMathDialog(): void;
  /** Ask for a table's size, then insert it. */
  showTableDialog(): void;
  /** Ask how many columns and rows to split the cell into, then do it. */
  showSplitDialog(): void;
  /** Paste what is on the clipboard (formatted, if the document can hold it). */
  paste(): Promise<void>;
  /** Delete the selection that Cut has just put on the clipboard (its words don't count as deleted today). */
  cutSelection(): void;
  /** Show what is on the clipboard and paste it in the form the user picks. */
  showPasteSpecial(): void;
  /** Give the document a new name (cleaned for use in a file name). Returns the name kept, or null if it can't be renamed. */
  renameDocument(name: string): string | null;
  /** What gives the document open now a new name later, whichever is the open one by then. */
  documentRenamer(): (name: string) => void;
  /** Show the document's properties (title, author…) to look at or change. */
  showProperties(): void;
  /** File ▸ Version History: the earlier versions of the open document. */
  showVersionHistory(): void;
  /** File ▸ Trash: the account's deleted documents. */
  showTrash(): void;
  /** File ▸ Vault Folder (desktop app): choose the folder that keeps a copy of the documents. */
  showVault(): void;
  /** The vault folder (desktop app), or null in a browser. */
  vaultFolder(): { path: string | null; problem?: string | null; held?: number; reveal(): void; retry(): void } | null;
  /** File › Copy Link to Note (desktop app). */
  copyNoteLink(): void;
  /** File › Show in Finder (desktop app): whether the vault keeps files here, and showing the open document's file. */
  canShowInVault(): boolean;
  showInVault(): void;
  /** The library's entry for the open document, for File › Encrypt Document… and Decrypt Document… (null for none). */
  openEntry(): import('./sync.ts').LibraryEntry | null;
  /** Help ▸ Check for Updates (desktop app): look for a newer version of the app and offer to install it. */
  showUpdates(): void;
  /** Ask for the page size, margins and orientation, then set them. */
  showPageSetup(): void;
  /** Show the document's word, character, paragraph, line and page counts. */
  showWordCount(): void;
  /** Show Tools › Options. */
  showOptions(): void;
  /** Ask for columns of text, then set them. */
  showColumnsDialog(): void;
  showParagraphDialog(): void;
  showFontDialog(): void;
  showListDialog(): void;
  showBordersDialog(): void;
  showTabsDialog(): void;
  showStylesDialog(): void;
  showPageNumbersDialog(): void;
  showBookmarkDialog(): void;
  /** Insert › Live Block's dialog, then the block it sets up at the caret. */
  showLiveBlockDialog(): void;
  makeLivePdf(): void;
  showScripts(): void;
  runScript(): void;
  /** Show the Spelling and Grammar dialog and look for the first problem. */
  showSpelling(): void;
  showThesaurus(): void;
  /** Show the Find, Replace or Go To dialog on that tab. */
  showFind(tab: FindTab): void;
  /** Search every document by its words and #tags (Edit ▸ Search All Documents). */
  showSearchAll(): void;
  /** Print the document (as a PDF), or open that PDF in a new tab to preview it. */
  print(preview: boolean): Promise<void>;
  /** Make a copy of the document in another format next to the original, and open it. */
  convert(to: DocumentKind): Promise<void>;
  /** A picture tool (rotate, flip, crop, resize, adjust) on the open picture. */
  imageAction(op: ImageOp): Promise<void>;
  /** The spreadsheet editor's commands (Sheet menu, context menus). */
  sheetAction(op: SheetOp): void;
  /** The media viewer's commands (Playback menu). */
  mediaAction(op: MediaOp): void;
  /** The audio editor's commands (Audio menu). */
  audioAction(op: AudioOp): void;
  /** File › New Audio Recording. */
  newRecording(): Promise<void>;
  /** File › New Chat: a conversation with an AI model, in the chat panel (docs/ai-chat.md). */
  newChat(): Promise<void>;
  /** Window › Chat: shows or hides the chat pane last used. */
  toggleChat(): void;
  /** Window › Chats: shows or hides the list of chats. */
  toggleChats(): void;
  /** Window › New Chat Pane: a new chat in a pane of its own. */
  newChatPane(): Promise<void>;
  /** Whether chats can reach a model here (the desktop app). */
  chatsAvailable(): boolean;
  /** File › Today's Diary Entry. */
  openToday(): Promise<void>;
  /** File › New Folder: opens the Files sidebar and starts a folder there, ready to be named. */
  newFolder(): void;
  /** File › New Project: a folder with a Project.md in the Files sidebar, ready to be named (docs/ai-chat.md, Projects). */
  newProject(): void;
  /** Edit › Copy Link to This Moment, for the open audio or video. */
  copyMomentLink(): Promise<void>;
  slidesAction(op: SlidesOp): void;
  /** A vector editor tool or command (select, draw a shape, group, order...). */
  vectorAction(op: VectorOp): void;
  /** The look of the selected shapes and of the next ones. */
  vectorStyle(change: { fill?: string | null; stroke?: string | null; strokeWidth?: number; strokeStyle?: string; fillType?: 'solid' | 'linear' | 'radial' }): void;
  /** Picks, adds, removes or moves a stop of the selected shape's gradient, or reverses it. */
  vectorGradient(change: { op: 'select' | 'add' | 'remove' | 'move' | 'reverse'; index?: number; offset?: number }): void;
  /** The open document is a vector drawing. */
  isDrawing(): boolean;
  /** The Draw tools' colour and thickness step. */
  drawStyle(change: Partial<DrawStyle>): void;
  /** Insert ▸ Picture: choose a picture file and put it in the document. */
  pickPicture(): void;
  /** Insert › Comment on a PDF: the form for a note's text over the page, for a new note at the selection or the selected one. */
  editPdfNote(): void;
  /** Puts a new blank vector drawing in the text and starts editing it. */
  insertDrawing(): void;
  /** The editor of the open file when it is not a document (the text editor), else null. */
  engine(): DocumentEngine | null;
  /** Opens the large-text editor's selected lines as an ordinary document. */
  openSelection(): void;
  /** Open a text file too big to be a document: in the viewer. */
  openLarge(name: string, bytes: Uint8Array, options?: { ask?: OpenAsk }): void | Promise<void>;
  /** The open document is a picture (its own undo history, and no text editing). */
  isPicture(): boolean;
  stepPicture(direction: 'undo' | 'redo'): Promise<void>;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  /** Pay for sync (signing in first if needed), or manage the subscription. */
  subscribe(): Promise<void>;
  manageSubscription(): Promise<void>;
  /** Delete every document and setting kept in this browser, once the user confirms. */
  clearLocalData(): Promise<void>;
  /** Download every saved document as one ZIP. */
  downloadAll(): Promise<void>;
  /** Import the documents in a ZIP, keeping its folders. */
  importZip(file: File): Promise<void>;
  /** Import the documents in a folder picked from the computer, keeping its folders. */
  importPicked(files: FileList): Promise<void>;
  /** The documents opened lately, newest first, for File › Open Recent (ids are sources: `local:…` or `cloud:…`; recentDocs.ts). */
  saved(): Sample[];
  /** Go Back (`-1`) and Go Forward (`1`): the documents they can go to, nearest first, and how far through the history each is. */
  history(direction: -1 | 1): HistoryStep[];
  canGoHistory(direction: -1 | 1): boolean;
  /** Steps `delta` entries through the history (navHistory.ts). */
  goHistory(delta: number): void;
  /** Every document the user can open, for the command palette. */
  documents(): ListedDocument[];
  send(command: WireCommand): void;
  /** A PDF is shown as its own pages, which take markup annotations. */
  annotating(): boolean;
  /** Fill in a PDF's form, or edit the form itself. */
  setFormMode(mode: FormMode): void;
  /** Who new comments are from. */
  author(): string;
  /** Opens a new comment beside the selection, to be written in the comments panel. */
  startComment(): void;
  /** The selected text (for copy and cut). */
  selectedText(): string;
  /** The selection as HTML, if it has been written yet. */
  selectedHtml(): string | undefined;
  /** A picture is selected: puts it on the clipboard (and, for a cut, takes it out of the document); whether one was. */
  copyPicture(cut: boolean): boolean;
  /** Edit › Copy as Live Link in a document: the part at the caret (a titled table, a bookmark, a section). */
  copyLiveLink(): Promise<void>;
  focusEditor(): void;
  notify(message: string, kind?: ToastKind): void;
  toggleGrid(): void;
  /** Pull the pages panel out beside the document, or push it back. */
  togglePagesPanel(): void;
  /** Pull the files sidebar (the account's folders and documents) out beside the document, or push it back. */
  toggleFilesPanel(): void;
  /** Show or hide the status bar under the document. */
  toggleFooter(): void;
  toggleToolbars(): void;
  toggleRuler(): void;
  /** Hide or show the space between pages. */
  toggleCollapsePages(): void;
  /** Edit the selected picture's alt text. */
  altText(): void;
  /** Show or hide formatting marks (¶, spaces, tabs). */
  toggleFormattingMarks(): void;
  /** Show a Markdown document as its Markdown source, or go back to it formatted (the source merged in). */
  toggleMarkdownSource(): Promise<void>;
  /** Whether a Markdown document's source is showing, and going back from it (before what needs the document itself). */
  markdownSource(): boolean;
  leaveMarkdownSource(): Promise<void>;
  /** Shows an HTML file as the page it makes, as a document, or as its HTML (docs/html-pages.md §2). */
  setHtmlView(view: 'page' | 'document' | 'source'): Promise<void>;
  /** Print layout (pages), Flow (the text reflowed to the window) or the page grid. */
  setViewMode(mode: ViewMode): void;
  /** The camera moved: stop auto-placing it, and redraw. */
  viewChanged(): void;
  fonts(): Promise<string[]>;
  samples(): Sample[];
}

/** Actions the app implements today, whatever the document. */
/** Actions that need the document itself, not its Markdown source shown in the text editor (see `markdownSource`). */
const LEAVES_SOURCE = new Set<ActionKind>(['print', 'printPreview', 'convert', 'share', 'viewMode', 'toggleGrid', 'copyLiveLink']);

const SUPPORTED = new Set<ActionKind>([
  'sheet',
  'media',
  'audio',
  'copyMomentLink',
  'slides',
  'new',
  'newRecording',
  'openToday',
  'newFolder',
  'open',
  'close',
  'import',
  'importFolder',
  'openSample',
  'openSaved',
  'syncNow',
  'share',
  'toggleRead',
  'download',
  'downloadAll',
  'openSelection',
  'print',
  'printPreview',
  'signIn',
  'signOut',
  'subscribe',
  'manageSubscription',
  'clearLocalData',
  'cut',
  'copy',
  'copyLiveLink',
  'paste',
  'selectAll',
  'undo',
  'redo',
  'image',
  'drawStyle',
  'vector',
  'vectorStyle',
  'vectorGradient',
  'insertImage',
  'insertDrawing',
  'zoom',
  'zoomBy',
  'toggleGrid',
  'togglePagesPanel',
  'toggleFilesPanel',
  'toggleFooter',
  'toggleToolbars',
  'toggleRuler',
  'toggleCollapsePages',
  'altText',
  'jump',
  'toggleFormattingMarks',
  'toggleMarkdownSource',
  'htmlView',
  'insertText',
  'convert',
  'insertComment',
  'insertLink',
  'insertBookmark',
  'insertLiveBlock',
  'livePdf',
  'scripts',
  'runScript',
  'insertMath',
]);

/** Actions that mark up a PDF shown as its own pages (see layout/pdfAnnotator.ts). */
const ANNOTATION_ACTIONS = new Set<ActionKind>(['setHighlight', 'toggleMark']);

/** The formats a document can be converted to. */
const CONVERTIBLE = new Set<DocumentKind>(['docx', 'odt', 'rtf', 'html', 'epub', 'mhtml', 'xlsx', 'csv', 'tsv', 'tex', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'typst', 'docbook', 'jats', 'fb2', 'opml', 'eml', 'ipynb', 'png', 'jpeg', 'webp', 'gif', 'svg', 'svgz', 'pdf', 'md', 'txt', 'pptx']);

export function createChromeHost(app: AppHooks): ChromeHost & { openFile(file: File): void } {
  let untitled = 0;

  /** Takes the loading screen away and says the file can't be opened. */
  const unsupported = (file: File, asked: Asked): void => {
    const dot = file.name.lastIndexOf('.');
    // Nothing opens, so nothing is filed: the folder it was to go in isn't left for the next document (unless that is on its way already).
    if (asked.current()) {
      void app.prepareNew(null);
      asked.end();
    }
    app.notify(t('app.unsupportedOpen', { kind: dot >= 0 ? file.name.slice(dot + 1).toUpperCase() : '?', name: file.name }));
  };

  const openFile = (file: File): void => {
    // Audio and video play straight from the file, never read into memory: they can be gigabytes (see docs/media.md).
    if (isMediaName(file.name)) return app.openMediaFile(file);
    const asked = app.loading(file.name);
    const known = sourceFromFile(file.name, new ArrayBuffer(0)) !== null;
    void file
      .arrayBuffer()
      .then(async (bytes) => {
        // Something else was asked for while it was read: it doesn't open over that.
        if (!asked.current()) return;
        if (!known) {
          // An extension we don't know: text is text whatever it is called, binary files are not opened.
          if (!looksLikeText(new Uint8Array(bytes))) return unsupported(file, asked);
          return app.open({ kind: 'txt', name: file.name, bytes }, { pane: asked.pane });
        }
        const source = sourceFromFile(file.name, bytes)!;
        // A table too big to be a document opens in the text editor instead (plain text always does, through `open`).
        if (source.kind !== 'txt' && usesTextEngine(source.kind, bytes.byteLength)) return app.openLarge(file.name, new Uint8Array(bytes), { ask: { key: null, pane: asked.pane } });
        if (source.kind !== 'image') return app.open(source, { pane: asked.pane });
        // BMP and SVG open as PNG; PNG, JPEG, WebP and GIF as they are.
        const picture = await toPng(source.name, new Uint8Array(bytes));
        if (!asked.current()) return;
        app.open({ kind: 'image', name: picture.name, bytes: picture.bytes.slice().buffer }, { pane: asked.pane });
      })
      .catch((e: unknown) => {
        // Unreadable (moved or deleted since it was picked), or a picture that can't be decoded.
        console.error(e);
        unsupported(file, asked);
      });
  };

  const pickFile = (folderId: string | null): void => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: `${acceptList()},${WDOC_EXTENSION},.zip` });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      // Only once a file is picked: cancelled, nothing is waiting to be filed in the folder.
      await app.prepareNew(folderId);
      void (isZipName(file.name) ? app.importZip(file) : openFile(file));
    });
    input.click();
  };

  const pickFolder = (folderId: string | null): void => {
    const input = Object.assign(document.createElement('input'), { type: 'file', webkitdirectory: true });
    input.addEventListener('change', async () => {
      const files = input.files;
      if (!files?.length) return;
      await app.prepareNew(folderId);
      void app.importPicked(files);
    });
    input.click();
  };

  /** The page at the middle of the view (or nearest to it). */
  const currentPage = (): GpuPage | null => {
    const { camera, width, height } = app.view();
    const center = camera.toDocument(width / 2, height / 2);
    return nearestPage(app.pages(), center.x, center.y);
  };

  const zoomTo = (to: ZoomTarget): void => {
    const { camera, width, height } = app.view();
    if (typeof to === 'number') {
      const at = zoomAnchor(app.caretInView?.() ?? null, width, height);
      camera.zoomAt(at.x, at.y, to / (app.zoomScale?.() ?? 1) / camera.zoom);
    } else if (to === 'allPages') {
      // A text file has no pages: its whole length is fitted.
      camera.fitAll(app.bounds(), app.engine() ? null : currentPage(), width, height);
    } else if (app.engine()) {
      // A big text file has no pages: "page width" and "whole page" both fit its text to the window's width, from the left.
      const area = app.bounds();
      const top = camera.toDocument(0, 0).y;
      camera.zoom = Math.min(Math.max((width - 32) / (area.width * CSS_PX_PER_POINT), camera.minZoom), camera.maxZoom);
      camera.x = area.x;
      camera.y = top;
    } else {
      const page = currentPage();
      if (!page) return;
      if (to === 'wholePage') {
        camera.fit(page, width, height, 16);
      } else {
        // Page width: fill the view with the page, keeping the top of the view where it was, or, coming in from far out (All
        // Pages), the middle: the top of a view of many pages is pages away from the one being read.
        const before = camera.toDocument(0, 0).y;
        const middle = camera.toDocument(width / 2, height / 2).y;
        camera.zoom = Math.min(Math.max((width - 32) / (page.width * CSS_PX_PER_POINT), camera.minZoom), camera.maxZoom);
        const pointsPerCss = 1 / (camera.zoom * CSS_PX_PER_POINT);
        camera.x = page.x + page.width / 2 - (width / 2) * pointsPerCss;
        camera.y = middle - before > page.height ? middle - (height / 2) * pointsPerCss : before;
      }
    }
    app.viewChanged();
  };

  return {
    openFile,

    supports(action: Action): boolean {
      if (app.nothingOpen() && !worksWithoutDocument(action)) return false;
      if (ANNOTATION_ACTIONS.has(action.kind) && app.annotating()) return true;
      // Table commands: only the ones the editor can do yet.
      if (action.kind === 'table') return TABLE_EDITS.has(action.op) && !app.annotating();
      if (FORMAT_ACTIONS.has(action.kind as FormatAction['kind'])) return !app.annotating();
      if (action.kind === 'setFormMode') return app.annotating();
      if (action.kind === 'dialog') return action.name === 'find' || action.name === 'replace' || action.name === 'goTo' || action.name === 'spelling' || action.name === 'thesaurus' || action.name === 'columns' || action.name === 'paragraph' || action.name === 'font' || action.name === 'bulletsAndNumbering' || action.name === 'bordersAndShading' || action.name === 'tabs' || action.name === 'styles' || action.name === 'pageNumbers' || action.name === 'wordCount' || action.name === 'options' || action.name === 'pageSetup' || action.name === 'properties' || action.name === 'versionHistory' || action.name === 'trash' || action.name === 'vault' || action.name === 'updates' || action.name === 'pasteSpecial' || action.name === 'searchAll';
      if (action.kind === 'convert') return CONVERTIBLE.has(action.to);
      if (action.kind === 'newChat' || action.kind === 'toggleChat' || action.kind === 'toggleChats' || action.kind === 'newChatPane' || action.kind === 'newProject') return app.chatsAvailable();
      if (action.kind === 'insertBreak') return action.break === 'line' || action.break === 'page' || action.break === 'column';
      if (action.kind === 'viewMode') return action.mode !== 'flow' || !(app.annotating() || app.isPicture());
      return SUPPORTED.has(action.kind);
    },

    async perform(action: Action): Promise<void> {
      // What needs the document itself (printing, converting, sharing, another view of it) goes back from its Markdown source first.
      if (LEAVES_SOURCE.has(action.kind) && app.markdownSource()) await app.leaveMarkdownSource();
      switch (action.kind) {
        case 'setFormMode':
          return app.setFormMode(action.mode);
        case 'new': {
          const making = action.making ?? app.beginNew();
          try {
            await app.prepareNew(action.folderId, making);
            // Something else was asked for meanwhile (another New, a file): opening this one now would replace it.
            if (!making.current()) {
              making.needs = 0;
              return;
            }
            const kind = action.docKind ?? lastNewKind();
            let name = action.name && stem(action.name);
            if (!name) {
              const base = t('app.blankDocumentName');
              untitled = untitledNumber(base, app.documentNames(), untitled);
              name = `${base}${untitled}`;
            }
            const { source, converted } = blankSource(kind, name);
            // With its extension, so a name with a dot in it ("2026.12.29") isn't taken to end there.
            if (action.name && source.kind === 'blank') source.name = `${name}.docx`;
            // A conversion opens the blank, then what it becomes.
            if (converted) making.needs = 2;
            // A picture or drawing is made from the blank's pages as a document of its own: the blank is not kept beside it.
            app.open(source, { store: !SEPARATE_KINDS.includes(kind), making });
            if (converted) {
              // Gone on to something else: that is not what is to be converted.
              if (!(await app.onceOpen(making, () => app.convert(kind)))) {
                making.needs = 1;
                if (making.current()) app.uncover(making.pane);
                return;
              }
            }
            // Made, so New makes it next (opening the blank it started from noted a Word document).
            rememberNewKind(kind);
          } catch (e) {
            // Nothing opened: what was typed is let go. The conversion failed: the blank stays, and is the new document.
            making.needs = making.opens ? 1 : 0;
            if (making.current()) app.uncover(making.pane);
            throw e;
          }
          return;
        }
        case 'newChat':
          return app.newChat();
        case 'toggleChat':
          return app.toggleChat();
        case 'toggleChats':
          return app.toggleChats();
        case 'newChatPane':
          return app.newChatPane();
        case 'newRecording':
          await app.prepareNew(undefined);
          return app.newRecording();
        case 'openToday':
          return app.openToday();
        case 'newFolder':
          return app.newFolder();
        case 'newProject':
          return app.newProject();
        case 'open':
          return app.dashboard();
        case 'close':
          return app.closeDocument();
        case 'import':
          return pickFile(action.folderId ?? null);
        case 'importFolder':
          return pickFolder(action.folderId ?? null);
        case 'openSample':
          return app.openSample(action.id);
        case 'openSaved':
          return app.openSample(action.id);
        case 'download':
          return app.download();
        case 'insertLink':
          if (app.engine()?.link) return app.engine()!.link!();
          return app.showLinkDialog();
        case 'insertMath':
          return app.showMathDialog();
        case 'dialog':
          if (action.name === 'spelling') return app.showSpelling();
          if (action.name === 'thesaurus') return app.showThesaurus();
          if (action.name === 'columns') return app.showColumnsDialog();
          if (action.name === 'paragraph') return app.showParagraphDialog();
          if (action.name === 'font') return app.showFontDialog();
          if (action.name === 'bulletsAndNumbering') return app.showListDialog();
          if (action.name === 'bordersAndShading') return app.showBordersDialog();
          if (action.name === 'tabs') return app.showTabsDialog();
          if (action.name === 'styles') return app.showStylesDialog();
          if (action.name === 'pageNumbers') return app.showPageNumbersDialog();
          if (action.name === 'wordCount') return app.showWordCount();
          if (action.name === 'options') return app.showOptions();
          if (action.name === 'pageSetup') return app.showPageSetup();
          if (action.name === 'properties') return app.showProperties();
          if (action.name === 'versionHistory') return app.showVersionHistory();
          if (action.name === 'trash') return app.showTrash();
          if (action.name === 'vault') return app.showVault();
          if (action.name === 'updates') return app.showUpdates();
          if (action.name === 'pasteSpecial') return app.showPasteSpecial();
          if (action.name === 'searchAll') return app.showSearchAll();
          if (action.name === 'find' || action.name === 'replace' || action.name === 'goTo') return app.showFind(action.name);
          return app.notify(t('app.notAvailable', { name: action.name }), 'info');
        case 'print':
        case 'printPreview':
          return app.print(action.kind === 'printPreview');
        case 'convert':
          return app.convert(action.to);
        case 'syncNow':
          return app.syncNow();
        case 'share':
          return app.share();
        case 'toggleRead':
          return app.toggleRead?.();
        case 'signIn':
          return app.signIn();
        case 'signOut':
          return app.signOut();
        case 'subscribe':
          return app.subscribe();
        case 'manageSubscription':
          return app.manageSubscription();
        case 'downloadAll':
          return app.downloadAll();
        case 'openSelection':
          return app.openSelection();
        case 'clearLocalData':
          return app.clearLocalData();
        case 'viewMode':
          return app.setViewMode(action.mode);
        case 'copyLiveLink':
          return app.engine() ? app.engine()!.copyLiveLink?.() : app.copyLiveLink();
        case 'copy':
          if (app.engine()) return app.engine()!.copy();
          if (app.copyPicture(false)) return;
          {
            const text = app.selectedText();
            const html = app.selectedHtml();
            // An equation on its own has no text, and its HTML comes a moment after it is picked: the clipboard is left alone till then.
            if (!text && !html) return;
            await writeClipboardRich(text, html);
          }
          return;
        case 'cut': {
          if (app.engine()) return app.engine()!.cut();
          if (app.copyPicture(true)) return;
          const text = app.selectedText();
          const html = app.selectedHtml();
          // An equation on its own has no text: its HTML is what is copied.
          if (!text && !html) return;
          await writeClipboardRich(text, html);
          app.cutSelection();
          return;
        }
        case 'paste':
          if (app.engine()) return app.engine()!.paste();
          return app.paste();
        case 'undo':
        case 'redo':
          if (app.engine()) return app.engine()![action.kind]();
          return app.isPicture() ? app.stepPicture(action.kind) : app.send({ kind: action.kind });
        case 'image':
          return app.imageAction(action.op);
        case 'sheet':
          return app.sheetAction(action.op);
        case 'media':
          return app.mediaAction(action.op);
        case 'audio':
          return app.audioAction(action.op);
        case 'copyMomentLink':
          return app.copyMomentLink();
        case 'slides':
          return app.slidesAction(action.op);
        case 'drawStyle':
          {
          const { kind: _kind, ...change } = action;
          return app.drawStyle(change);
        }
        case 'vector':
          return app.vectorAction(action.op);
        case 'vectorStyle':
          return app.vectorStyle(action);
        case 'vectorGradient':
          return app.vectorGradient(action);
        case 'insertImage':
          return app.pickPicture();
        case 'insertDrawing':
          return app.insertDrawing();
        case 'selectAll':
          if (app.engine()) return app.engine()!.selectAll();
          return app.isDrawing() ? app.vectorAction('selectAll') : app.send({ kind: 'selectAll' });
        case 'zoom':
          return zoomTo(action.to);
        case 'zoomBy': {
          const { camera, width, height } = app.view();
          const at = zoomAnchor(app.caretInView?.() ?? null, width, height);
          camera.zoomAt(at.x, at.y, action.factor);
          app.viewChanged();
          return;
        }
        case 'toggleFormattingMarks':
          return app.toggleFormattingMarks();
        case 'toggleMarkdownSource':
          return app.toggleMarkdownSource();
        case 'htmlView':
          return app.setHtmlView(action.view);
        case 'toggleGrid':
          return app.toggleGrid();
        case 'togglePagesPanel':
          return app.togglePagesPanel();
        case 'toggleFilesPanel':
          return app.toggleFilesPanel();
        case 'toggleFooter':
          return app.toggleFooter();
        case 'toggleToolbars':
          return app.toggleToolbars();
        case 'toggleRuler':
          return app.toggleRuler();
        case 'toggleCollapsePages':
          return app.toggleCollapsePages();
        case 'altText':
          return app.altText();
        case 'jump':
          return app.send({ kind: 'jump', to: action.to, backward: action.backward });
        case 'insertText':
          return app.engine() ? app.engine()!.insert(action.text) : app.send({ kind: 'insertText', text: action.text });
        case 'insertBreak':
          if (action.break === 'line') app.send({ kind: 'insertLineBreak' });
          else if (action.break === 'page' || action.break === 'column') app.send({ kind: 'insertLineBreak', type: action.break });
          return;
        case 'setHighlight':
          if (app.engine()?.format?.(action)) return;
          if (!app.annotating()) return app.send({ kind: 'format', action });
          return app.send({ kind: 'annotate', annotation: 'highlight', color: action.color });
        case 'toggleMark':
          if (app.engine()?.format?.(action)) return;
          if (!app.annotating()) return app.send({ kind: 'format', action });
          if (action.mark === 'underline') return app.send({ kind: 'annotate', annotation: 'underline' });
          if (action.mark === 'strikethrough') return app.send({ kind: 'annotate', annotation: 'strikeout' });
          return app.notify(t('app.notAvailable', { name: action.mark }), 'info');
        case 'setFont':
        case 'setFontSize':
        case 'growFont':
        case 'shrinkFont':
        case 'setColor':
        case 'changeCase':
        case 'clearFormatting':
        case 'formatPainter':
        case 'setStyle':
        case 'setAlignment':
        case 'setLineSpacing':
        case 'setParagraph':
        case 'toggleList':
        case 'indent':
          if (app.engine()?.format?.(action)) return;
          return app.send({ kind: 'format', action });
        case 'table':
          // Splitting cells needs to know into how many.
          return action.op === 'splitCells' && !(action.columns && action.rows) ? app.showSplitDialog() : app.send({ kind: 'format', action });
        case 'insertHorizontalRule':
        case 'insertCodeBlock':
          return app.send({ kind: 'format', action });
        case 'insertTable':
          // Without a size, ask for one.
          return action.rows && action.columns ? app.send({ kind: 'format', action }) : app.showTableDialog();
        case 'insertBookmark':
          return app.showBookmarkDialog();
        case 'insertLiveBlock':
          return app.showLiveBlockDialog();
        case 'livePdf':
          return app.makeLivePdf();
        case 'scripts':
          return app.showScripts();
        case 'runScript':
          return app.runScript();
        case 'insertComment': {
          return app.annotating() ? app.editPdfNote() : app.startComment();
        }
        default:
          app.notify(t('app.notAvailable', { name: action.kind }), 'info');
      }
    },

    focusEditor: app.focusEditor,
    notify: app.notify,
    renameDocument: app.renameDocument,
    documentRenamer: app.documentRenamer,
    samples: app.samples,
    saved: app.saved,
    history: app.history,
    canGoHistory: app.canGoHistory,
    goHistory: app.goHistory,
    documents: app.documents,
    vaultFolder: app.vaultFolder,
    copyNoteLink: app.copyNoteLink,
    canShowInVault: app.canShowInVault,
    showInVault: app.showInVault,
    openEntry: app.openEntry,
    fonts: app.fonts,
  };
}
