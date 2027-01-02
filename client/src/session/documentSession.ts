// The document session (docs/panes-stage-2.md): what the app holds about one open document. Stage 2 moves main.ts's per-document
// state in here step by step; for now it holds the `OpenDocument` and the types an open is asked with.

import { t } from '../i18n/index.ts';
import { stem } from '../formats/source.ts';
import type { LayoutChannel, PictureState } from '../layout/layoutClient.ts';
import type { LayoutUpdate, RoomState, SelectionUpdate, WordStats } from '../layout/protocol.ts';
import { QuietRunner } from '../quietRunner.ts';
import type { BookReading } from '../reading.ts';
import type { SheetRoom } from '../sheet/sheetSync.ts';
import type { TextRoom } from '../textEditor/view.ts';
import type { TextEditor } from '../textEditor/handle.ts';
import type { SheetEditor } from '../sheet/handle.ts';
import type { SlidesEditor } from '../slides/handle.ts';
import type { MediaViewer } from '../media/viewer.ts';
import type { PageController } from '../pages/controller.ts';
import type { LoadingScreen } from '../ui/loadingScreen.ts';
import type { NothingOpenScreen } from '../ui/nothingOpen.ts';
import type { SelectionHandles } from '../ui/selectionHandles.ts';
import type { PointerLayer } from '../ui/pointerLayer.ts';
import type { PictureFrame } from '../ui/pictureFrame.ts';
import type { WatchBanner } from '../ui/watchBanner.ts';
import type { CropLayer } from '../ui/cropLayer.ts';
import type { DrawLayer } from '../ui/drawLayer.ts';
import type { PictureLayersPanel } from '../ui/pictureLayersPanel.ts';
import type { VectorSession } from '../ui/vectorSession.ts';
import type { FormLayer } from '../ui/formLayer.ts';
import type { PdfTextLayer } from '../ui/pdfTextLayer.ts';
import type { PdfEditTools } from '../ui/pdfEditTools.ts';
import type { Scene } from '../vector/model.ts';
import type { DocumentWords } from '../wordHistory.ts';
import type { MediaMoment } from '../media/timecode.ts';
import type { Ignored } from '../spelling/ignored.ts';
import type { OpenClock } from '../openTimes.ts';
import type { EditJournal } from '../storage/editJournal.ts';
import type { SavedInfo } from '../storage/local.ts';
import type { DocumentSession as PaneSession } from '../panes/documentPane.ts';
import type { Region } from '../ui/focusRegions.ts';
import type { DocumentKind, FormatState, FormMode } from '../ui/index.ts';
import { GpuPage } from '../webgl/gpuPage.ts';
import { PageShelf } from '../webgl/pageShelf.ts';
import { SelectionLayer } from '../webgl/selectionLayer.ts';
import { DocumentView } from './documentView.ts';
import type { ImageRenderer } from '../webgl/shapes/imageRenderer.ts';
import type { AtlasLibrary } from '../webgl/text/gpuFace.ts';

/** Where to go once a document opens: a search hit's paragraph, or a place a link names (see `openVaultLink`). */
export type Jump = { source: string; paragraph?: number; find: string; place?: { text?: string; headings?: string[]; line?: number } };
/** A picture edited away from its document (see `editPicture`), put in place of the old one once the document is open again. */
export type EditedPicture = { source: string; at: { paragraph: number; offset: number }; bytes: Uint8Array; ext: string; aspect: number };
/**
 * A document File › New is making: how many documents have opened for it so far, and how many it takes (a conversion opens a blank, then
 * what it becomes). `asked`: its open has been asked for, so any other document that opens after that has taken its place.
 * `current`: whether nothing else has been asked for in its pane since; a New overtaken is given up, so it never opens over what came after it.
 */
export type Making = { opens: number; needs: number; asked: boolean; readonly pane: string; /** The account it is for, when who is signed in may not be heard yet (today's diary entry). */ readonly owner?: string; current(): boolean };

/**
 * What an open is for, besides the document: the source it was asked for by (taken as the session's `viewKey`), and where to go or what to say
 * once it is open. Handed to `openSource` or in `OpenOptions.ask`, and taken by `beginOpen` into the document (`OpenDocument.asked`).
 */
export type OpenAsk = {
  /** The source (`local:<id>`, ...), or null for an open that names none. */
  key: string | null;
  /** Where to go once it is open. */
  jump?: Jump;
  /** The moment of audio or video to play from. */
  moment?: MediaMoment;
  /** An edited picture to put back. */
  picture?: EditedPicture;
  /** The view View › HTML as … picked, for an HTML file (a page shown as a document is not remembered: openingView). */
  htmlView?: { key: string; view: 'page' | 'document' | 'source' };
  /** Said once it has loaded (what a conversion that made it left out, say), in place of Ready. */
  notice?: string;
  /** A drawing was just embedded in it (a Markdown note's Insert › Drawing): the drawings it had before, so the new one is opened for drawing once it shows. */
  newDrawing?: Set<string>;
  /** What opens is still a new document's blank: stored as one (`SavedInfo.blank`), or made from one. A New's own first document always is. */
  blank?: boolean;
  /** What is typed while it is on its way is held for it, and the person may go on in another pane, which keeps the keyboard (today's diary entry). */
  meanwhile?: boolean;
  /** The File › New that is making it, for what is typed meanwhile. */
  making?: Making;
  /** What was typed into it before its room was heard from, where others are editing it: put into the room's copy once that is open. */
  typed?: TypedEarly;
  /**
   * The copy here as it was read, when it has edits the account hasn't got, and the version they were made to (null: not known): they go
   * into what the others have, if that is what opens.
   */
  unsent?: { mine: Uint8Array; base: Uint8Array | null };
  /** Times the open (openTimes.ts). */
  clock?: OpenClock;
  /** What is known of the copy here when it was read to be opened: whether it is still that one is looked at once it is open. */
  read?: { updatedAt: number; cloudUpdatedAt?: number; /** Its contents, for a merge: not those of a big file. */ bytes?: Uint8Array };
  /** Someone else's: the version it is opened from, and its bytes (`OpenDocument.holds`, `held`). */
  holds?: { at: number; bytes: Uint8Array };
  /** It was just downloaded, and the copy here is still being written: settles once it is. */
  downloaded?: Promise<unknown>;
  /** That copy has edits the account hasn't got, from before this opening (`OpenDocument.olderEdits`). */
  older?: boolean;
  /** The document pane it opens in, by its session's id (Open to the Side, a pane brought back after a restart); none: the active one. */
  pane?: string;
  /** The copy in this browser it is opened from (still being written, for one just downloaded). */
  stored?: Pick<SavedInfo, 'updatedAt' | 'name'> | Promise<Pick<SavedInfo, 'updatedAt' | 'name'> | undefined>;
  /** The document open there is this one: the changes shown in it stay, with what is different if an outside change is why (`changed`). See the worker's `open`. */
  again?: 'changed' | 'same';
};

/** See `OpenAsk.typed`. */
export interface TypedEarly {
  /** The document with what was typed, as stored. */
  mine: Uint8Array;
  /** What it was before: the version it was opened from, or its room was lost at (none if that isn't known); then those sent since, as far as kept. */
  bases: Uint8Array[];
  /** Not all of those are known. */
  unsure: boolean;
  /** `mine` as a version of the document (null: it has no history here). */
  version: number | null;
  /** Some of it is from before this opening (offline, say): if it can't be merged it is a "(conflicted copy)", as offline edits are. */
  older: boolean;
}

/** A version of the account's that a save of an open document takes the place of. */
export interface Overtaken {
  cloudId: string;
  /** Null: still to be fetched from the account's history. */
  bytes: Uint8Array | null;
  /** The version both went on from (null: not known). */
  base: Uint8Array | null;
  /** The account's history keeps it as this. */
  version: number | null;
  /** It was given a name there for this, to be taken away once it is in the document. */
  named: boolean;
  /** A save of this page's no answer had come for: it may be that one, which is on screen. */
  own?: Uint8Array | null;
}

export interface OpenDocument {
  /** The File › New that made it (see `Making`). */
  making?: Making;
  /** Opened with edits the account hadn't got (made offline, or put back after a crash): they never give way to a newer version. */
  olderEdits?: boolean;
  /** The account's version the copy it was opened from was. */
  from?: number;
  /** Something was changed in it since it was opened. */
  changed?: boolean;
  /**
   * The version the account and the copy here last agreed on as it was opened, or as its room was lost, until its room is heard from. (An
   * upload that goes in just before that moves it on, and what was typed here would no longer count as a change.)
   */
  agreed?: Promise<Uint8Array | null>;
  /**
   * What was sent to the account since then, oldest first, also what no answer came for: the others may have started from any of it, and
   * what was undone here since is a change to them. Null for any that aren't kept (a very big one, those in the middle of many, or any of a kind that isn't compared).
   */
  sentEarly?: (Uint8Array | null)[];
  /** It couldn't be changed when it opened, as a newer version of this copy (its id) is on its way (`NewerVersion.held`). */
  heldFor?: string;
  /** Its room answered that others are editing it, and it waits to be opened again from there: nothing can be typed into it. */
  roomHas?: boolean;
  /** How often that was tried again. */
  roomTries?: number;
  /** It is to be opened again from its copy, but something else was on its way to its pane: once that isn't coming after all. */
  reopen?: boolean;
  /** Someone else's document: what was typed before its room answered, until that is in the room's copy (`putTypedIn`): nothing else has it. */
  early?: Uint8Array;
  /**
   * What it was opened from, for a merge with what its room has: someone else's document (or the last sent while its room was there), and one's
   * own that is too big for `agreed` to have it, until its room is heard from.
   */
  openedFrom?: Uint8Array;
  /** The account's version what is on screen goes on from: another one there is a save made elsewhere. Not known while the room is the one saving. */
  holds?: number;
  /** The bytes of that version, once the copy here has a newer one that isn't on screen yet. */
  held?: { at: number; bytes: Uint8Array };
  /** The save of it that is on its way to the account, or that no answer came for (`at`: the copy's `updatedAt`). */
  sending?: { at: number; bytes: Uint8Array | null };
  /** Saves made elsewhere that what is on screen went over in the account, unseen: put into it as soon as they can be, or kept apart (`putOvertakenIn`). */
  overtaken?: Overtaken[];
  puttingIn?: boolean;
  /** When it was last asked to give its room the document (`performance.now()`): from then on what others have goes in through the room. */
  handing?: number;
  /** What the room was given, or may have been (no answer came): what others have may have begun as this. `in`: it is in the account. */
  gave?: { bytes: Uint8Array; in: boolean };
  /** Alone again in a room that doesn't say which version it left (one from before 0.71.3): settles once the account has. */
  resuming?: Promise<void>;
  /** What was typed in it goes into its room with the document opened in its place. */
  handedOn?: boolean;
  /** Whether someone else holds it isn't known yet: it can't be changed for a moment (the worker's `checking`). */
  checking?: boolean;
  /** Its id among the documents saved in this browser (null until first saved). */
  localId: string | null;
  /** When its oldest unsaved edit was made (performance.now()), or 0 when everything is saved. */
  unsavedSince: number;
  /** The welcome, legal or fonts document: only worth saving once the user has changed it. */
  builtIn: boolean;
  /** Where it stands in the multiplayer server's room (cloud documents), once joined. */
  room: RoomState | null;
  /** A multiplayer room has been asked for (at open, or once the document was first uploaded). */
  roomRequested: boolean;
  /** It never has a room, though one counts as asked for (a web page, a film): nothing waits to hear from it. */
  roomless?: boolean;
  /** What the person chose to ignore in it (Ignore All, Ignore Rule): kept with it, see `ignoredKeys`. */
  ignored: Ignored;
  /**
   * A document someone else owns, opened straight from the cloud: it has no copy in this browser
   * and edits go to the cloud directly (or through the room), never to a copy of it here.
   */
  shared: SharedState | null;
  /** Made with New, with nothing changed in it since: what is saved of it is a blank (`SavedInfo.blank`). */
  blank?: boolean;
  /** It has been in a room shared with others: it may hold what they typed, so nothing saved of it is taken for a blank, a save asked for before it joined included. */
  sharedOnce?: boolean;
  /** The folder a new document goes in when it is first saved (null: the top level). */
  newFolder: string | null;
  /** The item key it is encrypted with when it is first saved: it is made from an encrypted document (docs/encrypted-folders.md). */
  newKey?: string;
  /** Its name, as the title shows it and it is saved under. */
  name: string;
  /** While the layout worker, the slides editor or page view is still reading it: the name it began opening with, so one given meanwhile is told apart, and kept. */
  openingAs?: string;
  /** What it is edited as: Word, PDF, Markdown, text… It decides which tools are on offer. */
  kind: DocumentKind;
  /** A picture taken from a document to be edited, and put back when done: never saved on its own (see `editPicture`). */
  detour?: boolean;
  /** What it was opened with (`OpenOptions.ask`): each part is used once. */
  asked: OpenAsk;
  /** Said once it has finished loading, which would otherwise replace it. */
  notice?: string;
  /** Audio or video too big to keep (media/mediaFiles.ts), or a vault file kept nowhere else: it plays from where it is and is never saved. */
  inPlace?: boolean;
  /** It could not be read, or its worker is gone: asking for it again opens it afresh (`alreadyOpen` in main.ts). */
  failed?: boolean;
  /** Shown in a way it doesn't open in by itself: a text file as a document, for printing, or a web page as one. */
  passing?: boolean;
  /** Its copy in this browser as it was opened from, or last saved: another one there now was saved elsewhere (another tab). */
  stored?: Pick<SavedInfo, 'updatedAt' | 'name'>;
  /**
   * What is on screen goes on from the copy as it was saved then (its `updatedAt`; undefined: not known), and what that said, and what was
   * saved from here since (`bases`; not a big one). Another one there when this is saved is another tab's: it is merged, never gone over
   * (`withSavedElsewhere`). The saves taken from it share it, until what another tab saved is put on screen: that is a new one.
   */
  on?: { at: number | undefined; bases: Uint8Array[] };
  /** It has opened, and its editor has taken the keyboard if it was going to. */
  settled?: boolean;
  /** Nothing is open (File › Close): an empty document the No Document screen covers, which nothing can change. */
  none?: boolean;
  /** The edits since its last save, kept where the page going away can't lose them (see storage/editJournal.ts). */
  journal: EditJournal | null;
  /** Earlier sessions' journals put back into it: done with once a save holds them. */
  absorbing?: string[];
  /** A merge with the account's copy is being put into it (see `mergeHost`): its saves wait for it, or they would save over the merge. */
  merging?: Promise<void>;
  /**
   * What is stored of it has a merge that what is on screen doesn't, until it is opened again: a save meanwhile goes to the "(conflicted
   * copy)" that has what was typed (`copy`, or a new one), never over the merge.
   * `changed`: that came from outside the app, so it is shown as a change once it is opened again.
   */
  behind?: { copy?: SavedInfo; changed?: boolean };
  /** The last save asked for while a merge is on its way (`merging`): the one to write if the document is left before it is in. */
  taken?: object;
  /**
   * Encrypted, or in an encrypted folder (docs/encrypted-folders.md): saved sealed, never in a room, with no edit journal (it would keep the edits
   * readable in this browser), and closed when the session locks.
   */
  encrypted?: boolean;
  /**
   * A PDF locked with a password (formats/pdfUnlock.ts): the password it was opened with, in memory only, so it opens again in place
   * (a watched save, a conversion) without asking. It stays locked wherever it is kept; no thumbnail of it is made and its words are
   * not sent to the account.
   */
  pdfPassword?: string;
}

/** See `OpenDocument.shared`. A changed drawing or picture opened again in its own place keeps the same one. */
export interface SharedState {
  /** Empty while it is being made in a shared folder. */
  id: string;
  role: 'editor' | 'viewer';
  /** Edited since the last contents taken to send. */
  dirty: boolean;
  /** How many uploads of it are running or waiting. */
  uploading: number;
  error: string | null;
  known?: Set<string>;
  /** The upload that hasn't begun, which takes newer contents if there are any by then; and when the last one asked for is done. */
  /** To be tried again by itself: when, how, and how often it has been (`sendSharedAgain`). */
  again?: number;
  retry?: () => void;
  tries?: number;
  waiting?: { bytes: Promise<Uint8Array>; sent: Promise<void> };
  sent?: Promise<void>;
  /** Its contents as last taken before it had an `id`: sent once it has, if it isn't open any more. */
  early?: Promise<Uint8Array>;
}

/** A save's thumbnail waits this long after the last edit (and for an idle moment) before it is drawn. */
const THUMBNAIL_QUIET_MS = 3000;

/** The document before anything is opened: nothing in it, saved nowhere. */
export function noDocument(): OpenDocument {
  return { localId: null, journal: null, unsavedSince: 0, builtIn: false, room: null, roomRequested: false, ignored: { words: [], rules: [] }, shared: null, newFolder: null, name: '', kind: 'docx', asked: { key: null } };
}

/**
 * A document pane's editors (docs/panes-stage-4.md, step 8): built once for the pane, on its viewport and camera, and handed from
 * session to session with the pane's view. One by one they move here from `main.ts`'s singletons, which are the first pane's.
 */
export interface PaneEditors {
  /** The large-text editor (plain text files, a Markdown document's source). */
  text?: TextEditor;
  /** The spreadsheet editor (workbooks, CSV and TSV files). */
  sheet?: SheetEditor;
  /** The slides editor (decks). */
  slides?: SlidesEditor;
  /** The audio and video player. */
  media?: MediaViewer;
  /** The page view (HTML pages shown as pages), built the first time the pane shows one. */
  page?: PageController;
  /** What is laid over the pane's view: the loading and No Document screens, a finger's selection handles, other people's
   *  pointers, the frame of a selected picture, who holds a watched document, and cropping a picture. */
  loading?: LoadingScreen;
  nothing?: NothingOpenScreen;
  handles?: SelectionHandles;
  pointers?: PointerLayer;
  frame?: PictureFrame;
  watch?: WatchBanner;
  crop?: CropLayer;
  /** Drawing on a picture, and the picture's shapes as a list in the Layers pane (only the active pane's list shows). */
  draw?: DrawLayer;
  pictureLayers?: PictureLayersPanel;
  /** The vector editor (drawings), loaded the first time the pane shows one; its list goes in the Layers pane too. */
  vector?: VectorSession;
  vectorLoading?: Promise<VectorSession>;
  /** A PDF's own pages: its form fields, the text being edited, and the PDF tools (which sit in the form layer). */
  form?: FormLayer;
  pdfText?: PdfTextLayer;
  pdfTools?: PdfEditTools;
}

/** What the page gives a session for showing it in a document pane: where it is drawn, and how it takes the keyboard. */
export interface SessionView {
  readonly id: string;
  readonly el: HTMLElement;
  /** The element the document is drawn in (the document pane's viewport): the view's size is its size. */
  readonly viewport: HTMLElement;
  /** Where the document shows in the viewport, taking the pointer (it is drawn on the one canvas under the panes). */
  readonly surface: HTMLElement;
  focus(): boolean;
  regions(): Region[];
  /** Draws the frame again (a page's glyphs were unpacked). */
  redraw(): void;
  /** The canvas's context, which its pages' buffers and textures live in. */
  readonly gl: WebGL2RenderingContext;
  /** The app's glyph atlases, shared by every session. */
  readonly atlases: AtlasLibrary;
  /** The pane's channel to the layout worker: every document opened in the pane goes through it. */
  readonly channel: LayoutChannel;
}

/**
 * One open document and what the app holds about it, which is also what a document pane shows (panes/documentPane.ts). There is
 * one session today (`session` in main.ts); several, one per document pane, from stage 3. `doc` is replaced on each open, so work
 * that captured the old one can tell it is no longer open.
 */
export class DocumentSession implements PaneSession {
  readonly id: string;
  readonly el: HTMLElement;
  /** How it is looked at: the camera, the arrangement of its pages and the place being read. The pane's: the next session shown there takes it over. */
  readonly view: DocumentView;
  /** What the layout worker is asked about this document (the pane's channel). */
  readonly channel: LayoutChannel;
  /** The pane's editors, handed to the next session in the pane. */
  editors: PaneEditors = {};

  /** Its pages in display order. */
  pages: GpuPage[] = [];
  /** Every page the worker has sent that's still alive, by id. */
  readonly pagesById = new Map<number, GpuPage>();
  /** While the document is first laid out, how many pages it will have (the worker's count or estimate); 0 when not known. */
  expectedPages = 0;
  /** The pages of the document before this one are still showing, until the first layout of the new one arrives (see `open`). */
  keepPages = false;
  /** A PDF is shown as its own pages, which take markup annotations. */
  annotating = false;
  /** A PDF's pages: filling in its form, or editing the form itself. */
  formMode: FormMode = 'fill';
  /** Layout finished for the document. */
  loaded = false;
  /** The source it was opened by (`local:<id>`, ...; null: none named), which its view is remembered under (see `viewMemoryKey`). */
  viewKey: string | null = null;
  /** The glyphs of its pages away from the view are kept packed small (a book of tens of thousands of pages ran out of memory otherwise). */
  shelf: PageShelf;
  /** Its pictures' textures, made as they come into view (the renderer draws with the shown session's). */
  images: ImageRenderer | null = null;

  /** Its caret and highlights (and other people's), as the worker last gave them, ready to draw. */
  readonly selection: SelectionLayer;
  /** Formatting at the selection (from the worker), for the toolbar. */
  selectionFormat: FormatState = {};
  /** Its comments, in order (for Go To). */
  comments: SelectionUpdate['comments'] = [];
  /** The Format Painter is waiting for a selection to paint. */
  painting = false;
  /** The selection is in a table cell. */
  inTable = false;
  /** The columns of the section the selection is in. */
  sectionColumns: SelectionUpdate['columns'];
  /** The page setup of the section the selection is in. */
  sectionPage: SelectionUpdate['page'];
  /** The link the selection is in. */
  link: SelectionUpdate['link'] = null;
  /** The equation the selection is. */
  math: SelectionUpdate['math'] = null;
  /** What Undo and Redo can do in it (the layout worker's documents). */
  canUndo = false;
  canRedo = false;
  /** Twips, for the Tabs dialog. Word's default until the document has said. */
  defaultTabStop = 720;
  private selectionListeners: ((update: SelectionUpdate, from: DocumentSession) => void)[] = [];
  /** The last selection the worker gave it, shown again when its pane becomes the active one. */
  lastSelection: SelectionUpdate | null = null;

  /** The save scheduled for once editing pauses. */
  autosaveTimer = 0;
  /** The upload of a shared document scheduled for a moment after its last edit (this person editing it alone). */
  sharedTimer = 0;
  /** Draws the thumbnail once editing has been quiet a while. */
  readonly thumbnailQuiet = new QuietRunner(THUMBNAIL_QUIET_MS);
  /** The thumbnail being drawn now, if any. */
  thumbnailDrawing: Promise<void> = Promise.resolve();
  /** The text editor's room, for a text file edited together. */
  textRoomHandle: TextRoom | null = null;
  /** The spreadsheet or slides editor's room. */
  sheetRoomHandle: SheetRoom | null = null;
  /** The open workbook the room is for: a watcher opens it again after each save (a new open document, the same room). */
  sheetRoomDoc: OpenDocument | null = null;
  /** The newest version of a watched document asked to be shown, while one is being opened (it is opened next). */
  watchedNext: number | null = null;
  /** A newer version of a watched document is being opened. */
  watchedOpening = false;

  /** Its blocks someone else made (live/owner.ts), by source, from the last check. */
  readonly liveForeign = new Set<string>();
  /** Why each of its blocks could not be updated, by source, from the last check (shown on its card). */
  readonly liveProblems = new Map<string, string>();
  /** Whether a problem with its blocks was just told (Update Now then doesn't say all is well over it). */
  liveProblemTold = false;

  /** A picture's earlier and later versions (its own file, the shapes over it and the steps over those), for Undo and Redo of what changes its pixels. */
  pictureHistory: { undo: PictureState[]; redo: PictureState[] } = { undo: [], redo: [] };
  /** Whether the picture's layers (the shapes drawn over it) have changes to step back over or forward again. */
  layerSteps = { canUndo: false, canRedo: false };
  /** A drawing edited together: whether the person's own changes to it can be stepped back over or forward again. */
  vectorSteps = { canUndo: false, canRedo: false };
  /** A drawing edited together: the drawing as the room last had it (with the ids its nodes have there). */
  latestVectorScene: Scene | null = null;
  /** The picture whose own pixels the Draw layer has been given (a fill finds its region in them), or null. */
  baseFor: object | null = null;
  /** The animated GIF's frame those pixels are of (none: not a GIF). */
  baseFrame: number | undefined = undefined;
  /** The drawings the text had before a new one was put in: the one that isn't among them, once the pages arrive, is edited. */
  newDrawingSince: Set<string> | null = null;
  /** The picture the selection is, with the frame around it. */
  selectedPicture: SelectionUpdate['picture'] = null;
  /**
   * A vector drawing inside the document, being edited in place: the drawing is lit and everything else dimmed, and the whole
   * vector toolbar is there. Edits are kept in `latest`; leaving puts the result in the document as one change (one undo).
   */
  embeddedDrawing: { svg: string; page: number; latest: string | null; width: number; embed?: string } | null = null;

  /**
   * View › Markdown Source, while it shows: of which document, that document as it was then (what the text is merged into) and
   * how many changes the layout worker had had then, the text then, where the view was, and whether putting the text in was refused
   * once (edited together, with a change operations can't make: a second ask goes back without it).
   */
  markdownSource: { doc: OpenDocument; base: Uint8Array; changes: number; text: string; view: { x: number; y: number; zoom: number }; refused?: boolean } | null = null;
  /** Showing or leaving the source, which takes a moment: a second ask meanwhile is let go. */
  sourceSwitching = false;

  /** What its audio or video plays from: a blob of its bytes (kept when saved), or a vault file's address; and the caption blobs to let go of. */
  mediaInput: { blob: Blob | null; /** The file as last saved from the audio editor. */ edited?: Blob; url: string; captions: string[]; key: string | null } | null = null;
  /** Its audio may only be listened to (shared with this person to look at, or held by another session). */
  audioReadOnly = false;

  /** The book it is, and where it is being read. */
  reading: BookReading | null = null;

  /** The counts of the whole document and of the selection, as the worker last gave them (null: none, or not asked for yet). */
  footerWords: WordStats | null = null;
  footerSelection: WordStats | null = null;
  /** Asks for the counts again once editing pauses. */
  footerTimer = 0;
  /** Its word history (wordHistory.ts), when its writing is kept; and the account id it was opened with. */
  docWords: DocumentWords | null = null;
  docWordsCloudId: string | null = null;

  /**
   * `before`: the session the pane showed until now, whose view, selection layer and pictures' textures this one takes over (they
   * are the pane's, drawn by whichever document it shows). Made by `next`, which says what else is handed over.
   */
  constructor(
    private readonly host: SessionView,
    public doc: OpenDocument,
    before?: DocumentSession,
  ) {
    this.id = host.id;
    this.el = host.el;
    this.view = before?.view ?? new DocumentView(host.viewport);
    this.channel = host.channel;
    this.shelf = new PageShelf(() => host.redraw());
    this.selection = before?.selection ?? new SelectionLayer(host.gl);
    this.images = before?.images ?? null;
  }

  /**
   * The session for the next document opened in this pane, taking over what goes on from this one, which is let go of: its timers
   * stop (whatever they would have saved was saved as the open began), its word history is closed, and its pages are freed.
   * `keep.pages`: a changed drawing opened again in place, whose old pages show until its new ones are laid out (so nothing flashes).
   * `keep.picture`: a changed picture or drawing opened again, whose picture history and in-place drawing go on. What else goes on: the room (a watched document opened again at a newer
   * save keeps it, and which save is being opened), those who listen to its selection, and its blocks' problems, kept by source
   * until they are checked again.
   */
  next(doc: OpenDocument, keep: { pages: boolean; picture: boolean }): DocumentSession {
    const next = new DocumentSession(this.host, doc, this);
    next.selectionListeners = this.selectionListeners;
    next.editors = this.editors;
    next.textRoomHandle = this.textRoomHandle;
    next.sheetRoomHandle = this.sheetRoomHandle;
    next.sheetRoomDoc = this.sheetRoomDoc;
    next.watchedNext = this.watchedNext;
    next.watchedOpening = this.watchedOpening;
    for (const [source, problem] of this.liveProblems) next.liveProblems.set(source, problem);
    for (const source of this.liveForeign) next.liveForeign.add(source);
    next.liveProblemTold = this.liveProblemTold;
    if (keep.pages) {
      next.pages = this.pages;
      for (const [id, page] of this.pagesById) next.pagesById.set(id, page);
      next.shelf.clear();
      next.shelf = this.shelf;
      next.keepPages = true;
    } else {
      for (const page of this.pagesById.values()) page.dispose(this.host.gl);
      this.shelf.clear();
    }
    if (keep.picture) {
      next.pictureHistory = this.pictureHistory;
      next.embeddedDrawing = this.embeddedDrawing;
    }
    this.pagesById.clear();
    this.pages = [];
    clearTimeout(this.autosaveTimer);
    clearTimeout(this.sharedTimer);
    clearTimeout(this.footerTimer);
    this.docWords?.close();
    this.docWords = null;
    return next;
  }

  /** The element the document is drawn in (its pane's viewport), where its overlays and editors go. */
  get viewport(): HTMLElement {
    return this.host.viewport;
  }

  /** Where the document shows in its pane, taking the pointer: the view's surface (it is drawn on the canvas under the panes). */
  get surface(): HTMLElement {
    return this.host.surface;
  }

  /** The document's name, or what the pane is called with none open. */
  title(): string {
    return this.doc.none || !this.doc.name ? t('panes.kind.document') : this.doc.name;
  }

  /** Nothing is open in it (File › Close). */
  empty(): boolean {
    return !!this.doc.none;
  }

  /** Its name without the extension, as the title row shows it beside the format chip, which shows a text file's own (".py") too. */
  shortTitle(): string {
    return this.doc.none || !this.doc.name ? this.title() : stem(this.doc.name);
  }

  focus(): boolean {
    return this.host.focus();
  }

  regions(): Region[] {
    return this.host.regions();
  }

  /** Lets go of everything it holds for good (its pane was closed): its document in the worker, its pages and textures, its timers. */
  dispose(): void {
    this.channel.close();
    for (const page of this.pagesById.values()) page.dispose(this.host.gl);
    this.pagesById.clear();
    this.pages = [];
    this.shelf.clear();
    this.images?.clear();
    clearTimeout(this.autosaveTimer);
    clearTimeout(this.sharedTimer);
    clearTimeout(this.footerTimer);
    this.docWords?.close();
    this.docWords = null;
  }

  /**
   * Takes a selection from the worker: what is selected and what is true there (its format, table, section, link, equation, what
   * can be undone), then tells those listening (`onSelectionChanged`), which show it.
   */
  takeSelection(update: SelectionUpdate): void {
    this.lastSelection = update;
    this.selection.update(update);
    this.selectionFormat = update.format;
    this.comments = update.comments.filter((c) => !c.parentId);
    this.painting = update.painting ?? false;
    this.inTable = update.inTable ?? false;
    this.sectionColumns = update.columns;
    this.sectionPage = update.page;
    this.link = update.link ?? null;
    this.math = update.math ?? null;
    this.canUndo = update.canUndo;
    this.canRedo = update.canRedo;
    if (update.documentInfo) this.defaultTabStop = update.documentInfo.defaultTabStop;
    for (const listener of this.selectionListeners) listener(update, this);
  }

  /**
   * Calls `listener` with each selection the worker gives this session, once the session has taken it. The panels, dialogs and the
   * caret listen here; once there are several sessions, they listen to the active one only (docs/panes-stage-2.md).
   */
  onSelectionChanged(listener: (update: SelectionUpdate, from: DocumentSession) => void): void {
    this.selectionListeners.push(listener);
  }

  /**
   * Takes the pages of a layout from the worker: new and changed ones are made ready to draw, dropped ones are let go of, and
   * `pages` is put in the order given. The first layout of a document replaces the last document's pages, kept until then.
   */
  applyPages(update: LayoutUpdate): void {
    const { gl, atlases } = this.host;
    if (this.keepPages) {
      this.keepPages = false;
      for (const page of this.pagesById.values()) page.dispose(gl);
      this.pagesById.clear();
      this.shelf.clear();
    }
    const added: GpuPage[] = [];
    for (const encoded of update.pages) {
      const page = new GpuPage(encoded, atlases);
      const old = this.pagesById.get(encoded.id);
      if (old) this.shelf.removed(old);
      this.pagesById.set(encoded.id, page);
      added.push(page);
    }
    this.shelf.added(added);
    for (const { page, content } of update.overlays) this.pagesById.get(page)?.setOverlay(gl, content);
    for (const id of update.drop) {
      const page = this.pagesById.get(id);
      if (page) {
        page.dispose(gl);
        this.shelf.removed(page);
      }
      this.pagesById.delete(id);
    }
    this.expectedPages = update.expected ?? 0;
    this.pages = [];
    for (const id of update.order) {
      const page = this.pagesById.get(id);
      if (page) this.pages.push(page);
    }
  }
}
