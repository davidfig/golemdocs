// Messages between the page (renderer, input) and the layout worker (document model, fonts,
// layout, editing). The worker owns the document; the page sends input as commands and gets
// back encoded pages and selection geometry. Remote edits (multiplayer) will arrive in the
// worker the same way local ones do.

import type { DocumentProperties, MathEquation } from '@golemdocs/docx';
import type { Command } from '@golemdocs/editor';
import type { Operation, Pointer, RoomRole } from '@golemdocs/ops';
import type { AnnotationKind, FormField } from '@golemdocs/pdf';
import type { EncodedPage, FaceDescriptor } from '@golemdocs/layout';
import type { Format } from '../formats/convert.ts';
import type { Shape } from '../formats/imageDraw.ts';
import type { ObjectHistory } from './objectSync.ts';
import type { Scene } from '../vector/model.ts';
import type { DocumentInfo, FormatState } from '../ui/actions.ts';
import type { FormatAction } from './formatting.ts';
import type { LiveOwner } from '../live/owner.ts';
import type { AutoCorrectOptions } from './autocorrect.ts';
import type { PickedStyle } from './pdfAnnotator.ts';
import type { LookUp } from '../spelling/thesaurus.ts';
import type { SiteLinks } from '../site.ts';
import type { A11yHeading, A11yPage, CaretContext, OutlineNode } from './a11y.ts';

export type DocumentSource =
  /** A .docx file's bytes (transferred to the worker). */
  | { kind: 'docx'; name: string; bytes: ArrayBuffer }
  /** A Word 97-2003 (.doc) file, read into the same model. */
  | { kind: 'doc'; name: string; bytes: ArrayBuffer }
  /** A .docx file to fetch. */
  | { kind: 'docx-url'; name: string; url: string }
  /** A plain-text file to fetch and turn into a document (paragraphs at blank lines). */
  | { kind: 'text-url'; name: string; url: string }
  /** A PDF file: shown as its pages, read-only. */
  | { kind: 'pdf'; name: string; bytes: ArrayBuffer }
  /** A Markdown file, edited as a document that can hold what Markdown can. */
  | { kind: 'md'; name: string; bytes: ArrayBuffer }
  /** A web page. */
  | { kind: 'html'; name: string; bytes: ArrayBuffer }
  /** An OpenDocument text file. */
  | { kind: 'odt'; name: string; bytes: ArrayBuffer }
  /** A picture (PNG, JPEG, WebP or GIF), opened as a page showing it. */
  | { kind: 'image'; name: string; bytes: ArrayBuffer; /** The shapes drawn over it (the same picture opened again with its layers). */ shapes?: Shape[] }
  /** A vector drawing (SVG, or gzip-compressed .svgz), opened as a page showing it. */
  | { kind: 'svg'; name: string; bytes: ArrayBuffer }
  /** LaTeX source. */
  | { kind: 'tex'; name: string; bytes: ArrayBuffer }
  /** AsciiDoc source. */
  | { kind: 'adoc'; name: string; bytes: ArrayBuffer }
  /** reStructuredText source. */
  | { kind: 'rst'; name: string; bytes: ArrayBuffer }
  /** An email message. */
  | { kind: 'eml'; name: string; bytes: ArrayBuffer }
  /** A Jupyter notebook. */
  | { kind: 'ipynb'; name: string; bytes: ArrayBuffer }
  /** MediaWiki markup. */
  | { kind: 'mediawiki'; name: string; bytes: ArrayBuffer }
  /** Textile markup. */
  | { kind: 'textile'; name: string; bytes: ArrayBuffer }
  /** Typst markup. */
  | { kind: 'typst'; name: string; bytes: ArrayBuffer }
  /** DocBook XML. */
  | { kind: 'docbook'; name: string; bytes: ArrayBuffer }
  /** A JATS (journal article) XML file. */
  | { kind: 'jats'; name: string; bytes: ArrayBuffer }
  /** A FictionBook e-book. */
  | { kind: 'fb2'; name: string; bytes: ArrayBuffer }
  /** An OPML outline. */
  | { kind: 'opml'; name: string; bytes: ArrayBuffer }
  /** Org mode source. */
  | { kind: 'org'; name: string; bytes: ArrayBuffer }
  /** Comma-, semicolon- or pipe-delimited text, opened as a table. */
  | { kind: 'csv'; name: string; bytes: ArrayBuffer }
  /** A workbook: opened by the spreadsheet editor (client/src/sheet), never sent to the layout worker. */
  | { kind: 'xlsx'; name: string; bytes: ArrayBuffer }
  /** A PowerPoint deck: opened by the slides editor (client/src/slides, docs/slides.md); the layout worker only sees one turned into a document. */
  | { kind: 'pptx'; name: string; bytes: ArrayBuffer }
  /** Tab-delimited text, opened as a table. */
  | { kind: 'tsv'; name: string; bytes: ArrayBuffer }
  /** An e-book. */
  | { kind: 'epub'; name: string; bytes: ArrayBuffer }
  /** A web page saved as one MIME message. */
  | { kind: 'mhtml'; name: string; bytes: ArrayBuffer }
  /** A Rich Text Format file. */
  | { kind: 'rtf'; name: string; bytes: ArrayBuffer }
  /** A plain-text file, edited one paragraph per line. */
  | { kind: 'txt'; name: string; bytes: ArrayBuffer }
  /** An audio or video file: played in the media viewer (../media), never sent to the worker. */
  | { kind: 'audio' | 'video'; name: string; bytes: ArrayBuffer }
  /** The app's own file (see ../formats/wdoc.ts): the whole document, opened in the format it was being edited as. */
  | { kind: 'wdoc'; name: string; bytes: ArrayBuffer }
  /** A new, empty document. */
  | { kind: 'blank'; name: string }
  /** Every font we ship, as a sample document. */
  | { kind: 'fonts' }
  /** What Golem Docs is: shown when there are no documents yet. `links`: this server's, in place of golemdocs.com's (../site.ts). */
  | { kind: 'welcome'; links?: SiteLinks }
  /** The privacy policy or the terms of service, written as documents like the welcome one. */
  | { kind: 'legal'; page: LegalPage };

/** The built-in legal documents, at `/privacy` and `/terms`. */
export type LegalPage = 'privacy' | 'terms';

/** An editor command as sent from the page: pages are referred to by id. */
export type WireCommand =
  | Exclude<Command, { kind: 'pointer' | 'select' | 'moveDrawing' | 'resizeDrawing' | 'formatText' | 'formatParagraphs' | 'changeCase' }>
  /** `quiet`: the view is left where it is (a selection put back as a document reopens, where the view was put back too). */
  | (Extract<Command, { kind: 'select' }> & { quiet?: boolean })
  | (Omit<Extract<Command, { kind: 'pointer' }>, 'page'> & { page: number })
  | (Omit<Extract<Command, { kind: 'moveDrawing' }>, 'page'> & { page: number })
  | (Omit<Extract<Command, { kind: 'resizeDrawing' }>, 'page'> & { page?: number })
  | { kind: 'undo' }
  | { kind: 'redo' }
  /** Stop Updating: the live block of `source` the caret is in becomes ordinary content (one undoable step). */
  | { kind: 'stopLive'; source: string }
  /** Formatting from the menus and toolbars (see formatting.ts). */
  | { kind: 'format'; action: FormatAction }
  /**
   * Spelling and Grammar: selects the next thing wrong, from the start of the document, the start
   * or the end of the selection, and reports it (see `SelectionUpdate.spell`).
   */
  | { kind: 'spellNext'; from: 'documentStart' | 'selectionStart' | 'selectionEnd'; grammar: boolean }
  /** Edit › Next / Previous Heading or Table: the caret goes to its start (see `SelectionUpdate.jump` when there is none). */
  | { kind: 'jump'; to: 'heading' | 'table'; backward: boolean }
  /** A link into the note (desktop/vaultLink.ts): the caret goes to the paragraph that shows `text`, else to the first of `headings` found (see `SelectionUpdate.placeMissed`). */
  | { kind: 'goToPlace'; text?: string; headings?: string[] }
  /** The answer is `SelectionUpdate.heading`: the heading the caret is under, for a link to it. */
  | { kind: 'getHeading' }
  /** Words to accept as spelled correctly in every document (the user's dictionary). */
  | { kind: 'spellWords'; words?: string[] }
  /** What is ignored in the open document: the words and grammar rules, replacing what was ignored before. */
  | { kind: 'spellIgnored'; words: string[]; rules: string[] }
  /** Check-as-you-type: what to underline in the document, and the user's dictionary words to accept. */
  | { kind: 'spellCheck'; spelling: boolean; grammar: boolean; words?: string[] }
  /** Whether typed Markdown shortcuts ("# ", "- ", "**bold**") turn into formatting (see autoformat.ts). */
  | { kind: 'autoFormat'; on: boolean }
  /** Which autocorrect rules are on: smart quotes, dashes, symbols and so on (see autocorrect.ts). */
  | { kind: 'autoCorrect'; options: AutoCorrectOptions; /** The user's replacement list: text, and what replaces it. */ replacements: [string, string][] }
  /** Who live blocks pasted here belong to (live/owner.ts): they are signed as this person's. */
  | { kind: 'liveOwner'; owner: LiveOwner }
  /** Right click at a point of a page: selects the mistake there and reports it (see `SelectionUpdate.spell`, `menu`). */
  /** The mistake under a point, for a menu. Selected in the document (a right click), unless `select` is false (the pointer only rests on it). */
  | { kind: 'spellAt'; page: number; x: number; y: number; select?: boolean; /** False while spell checking is off: only whether the point is in a table is reported. */ check?: boolean; /** At the caret rather than the point (the menu key, Shift+F10): the worker's own caret, which the page's may not have caught up with. */ caret?: boolean }
  /** Count the words, characters, paragraphs, lines and pages of the document (or of the selection): the answer is `SelectionUpdate.stats`. */
  | { kind: 'countWords'; /** Count the whole document even if there is a selection. */ whole?: boolean; /** The status bar is asking: the answer comes back as `footerStats`, not `stats`. */ footer?: boolean }
  /** Paste formatted text from the clipboard's HTML (`text` is its plain text, used if the HTML can't be read). */
  | { kind: 'pasteHtml'; html: string; text: string }
  /** Ask for the document's properties (title, author…): the answer is `SelectionUpdate.docProperties`. */
  | { kind: 'getProperties' }
  /** The answer is `SelectionUpdate.documentInfo`. `builtIn` are the style names the style box offers for this kind of document. */
  | { kind: 'getDocumentInfo'; builtIn: readonly string[] }
  /** The pointer was released: with the Format Painter picked up, paint the selection (if there is one). */
  | { kind: 'applyPainter' }
  /**
   * On a PDF shown as its own pages: mark the selected text, or put a note there (see
   * pdfAnnotator.ts). With an annotation selected, changes it instead.
   */
  | { kind: 'annotate'; annotation: AnnotationKind; color?: string | null; text?: string }
  /**
   * On a PDF shown as its own pages: its form fields are now these (filled in, moved, added or
   * removed). Edits with the same `merge` key as the last one undo together (typing in a field).
   */
  | { kind: 'setFields'; fields: WireField[]; merge?: string }
  /** On a PDF in Edit PDF mode: pick the text at a point of a page (by id) to edit it in place. */
  | { kind: 'pdfPick'; page: number; x: number; y: number }
  /** The picked text now reads this (typing in the editor over it). */
  | { kind: 'pdfText'; text: string }
  /** Done editing the picked text. */
  | { kind: 'pdfPutDown' }
  /** The picked text is shown in another look (whole block): a family (one of the app's, or Helvetica, Times or Courier), style, size and color (#rrggbb). */
  | { kind: 'pdfStyle'; font?: string; bold?: boolean; italic?: boolean; size?: number; color?: string }
  /** The picked text is moved this far (points, page coordinates: x right, y down). */
  | { kind: 'pdfMoveText'; dx: number; dy: number }
  /** The selected object is now in this box, on its page (page coordinates). */
  | { kind: 'pdfMove'; box: WireBox }
  /** The selected shape's look (colors #rrggbb, null for none). */
  | { kind: 'pdfShape'; stroke?: string | null; fill?: string | null; width?: number }
  /** Adds a shape to a page (by id), in this box (page coordinates), and selects it. A whiteout is a white rectangle. */
  | { kind: 'pdfAddShape'; page: number; shape: 'rect' | 'ellipse' | 'line' | 'check' | 'cross' | 'whiteout' | 'redact'; box: WireBox; flip?: boolean }
  /** Adds a picture (a PNG or JPEG file, base64) to a page, in this box, and selects it. */
  | { kind: 'pdfAddImage'; page: number; box: WireBox; data: string; /** It shows a live block: its tag. */ live?: string }
  /** Adds a text box with its top left at a point of a page, and picks it to type in. */
  | { kind: 'pdfAddText'; page: number; x: number; y: number; /** What it says to begin with (a date, say). */ text?: string; /** It shows a live block: its tag. */ live?: string }
  /** Changes the pages of the PDF: the page (by id) is deleted, turned, moved (a step, or to index `to` of the new order), copied, or a blank one is put after it. */
  | { kind: 'pdfPageOp'; page: number; op: 'delete' | 'rotateLeft' | 'rotateRight' | 'moveUp' | 'moveDown' | 'duplicate' | 'insert' }
  | { kind: 'pdfPageOp'; page: number; op: 'move'; to: number };

/** The commands only a PDF shown as its own pages takes (not the editor). */
export type PdfWireCommand = Extract<WireCommand, { kind: 'annotate' | 'setFields' | 'pdfPick' | 'pdfText' | 'pdfPutDown' | 'pdfStyle' | 'pdfMoveText' | 'pdfMove' | 'pdfShape' | 'pdfAddShape' | 'pdfAddImage' | 'pdfAddText' | 'pdfPageOp' }>;

const PDF_COMMANDS: ReadonlySet<string> = new Set(['annotate', 'setFields', 'pdfPick', 'pdfText', 'pdfPutDown', 'pdfStyle', 'pdfMoveText', 'pdfMove', 'pdfShape', 'pdfAddShape', 'pdfAddImage', 'pdfAddText', 'pdfPageOp']);

/**
 * What a `selectionHtml` message is matched to the selection by: its text, or for a selection with no text (a picture or an
 * equation on its own) where it is, so the HTML of one object is never copied for another.
 */
export const selectionKey = (update: Pick<SelectionUpdate, 'text' | 'at'>): string => update.text || `\uFFFC${JSON.stringify(update.at ?? null)}`;

export const isPdfCommand = (command: WireCommand): command is PdfWireCommand => PDF_COMMANDS.has(command.kind);

/** A box on a page: points from its top left, y down. */
export interface WireBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A picture, shape or drawing selected on a PDF's page, as the page sees it. */
export interface WirePickedObject {
  pageId: number;
  id: string;
  kind: 'image' | 'path' | 'form' | 'shape' | 'picture' | 'redact';
  box: WireBox;
  /** An added shape's look (colors #rrggbb). */
  shape?: { shape: 'rect' | 'ellipse' | 'line' | 'check' | 'cross'; stroke: string | null; fill: string | null; width: number };
}

/** Text of a PDF's page being edited in place, as the page sees it: on a page (by id), boxes in page coordinates (points, y down). */
export interface WirePickedText {
  pageId: number;
  id: string;
  /** Added to the page (a text box), not the file's own text: it can be deleted. */
  added: boolean;
  text: string;
  box: { x: number; y: number; width: number; height: number };
  /** Where the first line's baseline is, on the page. */
  baseline: number;
  style: PickedStyle;
  /** A text box showing a live block: its source (it can be moved, not typed in). */
  live?: string;
}

/** A form field as the page sees it: on a page (by id), its box in page coordinates (points, y down). */
export type WireField = FormField & { pageId: number; box: { x: number; y: number; width: number; height: number } };

/** A collaboration room to open the document in (see ../collab). */
export interface RoomOptions {
  /** The cloud document whose multiplayer room this is. */
  docId: string;
  /** How this user appears to others. */
  user: string;
  color: number;
  /** How long opening the document waits for the room to answer, ms, before it opens as it is (the worker's own choice when left out). */
  wait?: number;
}

/** Where a document stands in the multiplayer server's room. */
export interface RoomState {
  /** solo: saved to the cloud from here. shared: the server saves. offline: connection lost for good. */
  mode: 'solo' | 'shared' | 'offline';
  role: RoomRole;
  /** Everyone in the room, including this user. */
  people: { name: string; picture: string | null; color: number; /** This user. */ me: boolean }[];
  /** Edits the server hasn't confirmed (shared only). */
  unconfirmed: number;
  /** A document edited by one person at a time (a PDF, a picture): who holds it (`mine`: this account, on this device or another), or null. */
  holder: { name: string; mine: boolean } | null;
  /** Someone else holds it: this person looks, and sees it again each time it is saved. */
  watching: boolean;
  /** It was saved since it was opened here: nothing may be changed until the newer one is open. */
  catchingUp: boolean;
  /**
   * This session updates the document's live blocks while it is edited together (docs/live-blocks.md §6): it is the owner's,
   * and of the owner's sessions in the room, the one there longest. No one else can: only the owner has what blocks read.
   */
  liveUpdater: boolean;
  /** Alone again after it was shared: the account's version of the document as the room left it, which is what is open here (see RoomClient). */
  left?: number;
}

/**
 * Messages from the page to the worker. The worker handles them in the order they were sent: one
 * for a document sent straight after asking to open it finds that document (still being set up,
 * perhaps), never the one before. Messages for an older document are ignored.
 */
export type ToWorker =
  /** Flow view: lay pages out this many points wide, with slim margins (null: the document's own page sizes), and lay the open document out again. */
  /** Flow view's settings, and focus mode's (`focus`); a field left out stays as it was (no `width`: the layout is left alone). */
  | {
      type: 'reflow';
      /** The document whose layout this is (every open document when left out, as a page with one document sends it). */
      doc?: number;
      width?: number | null;
      measure?: number | null;
      breaks?: boolean;
      focus?: boolean;
      /** Where the reader is: a point of a page as laid out now, kept `screen` points below the top of the view through the new layout. */
      view?: { page: number; x: number; y: number; screen: number };
    }
  /** The document's headings; with `places`, where each one's first line is (for Flow's map). */
  | { type: 'headings'; doc: number; request: number; places?: boolean }
  /** Draw formatting marks (¶, dots for spaces, tab arrows) on pages laid out from now on, and lay the open document out again. */
  | { type: 'marks'; on: boolean }
  /** Screen Reader Mode: send the text around the caret with each selection (`SelectionUpdate.context`), and answer `a11yPages`. */
  | { type: 'a11y'; on: boolean }
  /** Screen Reader Mode: the structure of these pages (by id) for the reading layer, and the document's headings when `headings` is set. */
  | { type: 'a11yPages'; doc: number; pages: number[]; headings: boolean }
  /**
   * The pages in or near the view, by position in the page order (`from` inclusive, `to` exclusive): positions, not ids, as a page
   * laid out again after an edit gets a new id. Spelling and grammar squiggles are found only on these, not on every page: in a book
   * of tens of thousands of pages that took more memory than the tab has, and work on every move of the caret. Until it is first
   * sent, every page is checked.
   */
  | { type: 'view'; doc: number; from: number; to: number }
  /** The page's language, so errors and default names the worker makes are in it. Sent before any `open`. */
  | { type: 'locale'; locale: string }
  /** A document is on its way (still downloading): load the faces nearly every document uses now, so they are there when its bytes are. */
  | { type: 'warm' }
  /** `keepRoom`: the same picture or drawing, changed, opened in place of the open one: it keeps that one's room. */
  | {
      type: 'open';
      doc: number;
      source: DocumentSource;
      room?: RoomOptions;
      keepRoom?: boolean;
      /** With `keepRoom`: the saved version this is. */
      version?: number;
      /** Shown read-only from the start (the embeddable viewer): selecting, finding and copying only, with no room and no squiggles. */
      readOnly?: boolean;
      /** The open document this one takes the place of (in the same pane), which is dropped; every other one when left out. */
      replaces?: number;
      /** The password of a PDF locked with one (the page asked for it): it opens decrypted and is saved locked again. Kept in memory only. */
      pdfPassword?: string;
      /**
       * The document it replaces is this one, opened again: the changes shown in it stay shown (docs/unread.md), and what is different is
       * shown with them if it came from outside the app (`changed`: a change that edits couldn't make).
       */
      again?: 'changed' | 'same';
      /** A document someone else shares with the person: what it embeds isn't looked up in their library, but stays as its file has it. */
      theirs?: boolean;
    }
  /** What was edited here and not saved when the page last went away, to put back into the open document (see storage/editJournal.ts). */
  /** Undo steps kept with the copy just opened (see docs/undo-history.md), to put back before anything else changes it. */
  | { type: 'restoreUndo'; doc: number; undo: string }
  | { type: 'replayJournal'; doc: number; batches: Operation[][] }
  /** The same, into a copy of what `source` holds rather than the open document: answered with `saved`. */
  | { type: 'journalCopy'; request: number; source: DocumentSource; batches: Operation[][] }
  /**
   * A document that is not open, exported as a file of a format (a live export: docs/live-blocks.md §3). `guarded`: its key in the library,
   * to leave out what its file kept of documents that may not be shown in it (encrypted since).
   */
  | { type: 'exportCopy'; request: number; source: DocumentSource; to: Format; guarded?: string }
  /**
   * A stored Markdown document (`from`: its key in the library) without what its file kept of documents that may not be shown in it, as it
   * is about to be readable: answered with `saved`, with no bytes when it kept nothing of the kind. `alike`: to be compared with others of
   * the same note, so always with bytes (for a Markdown document), and what was hidden before is as what is hidden now (`collapseAlike`).
   */
  | { type: 'withheldCopy'; request: number; source: DocumentSource; from: string; alike?: true }
  /** Whether the person has encrypted documents: sent again whenever which ones changes, to look at what is open for embeds of them. */
  | { type: 'guardEmbeds'; on: boolean }
  /** Where this user's mouse is (null: it left the document), for the other people in the room. */
  | { type: 'pointer'; doc: number; pointer: Pointer | null }
  /** The open document has just been uploaded to the cloud: join its multiplayer room now. */
  | { type: 'joinRoom'; doc: number; room: RoomOptions }
  /** Watching a document someone else holds: ask to hold it. */
  | { type: 'takeOver'; doc: number }
  /** Holding a document someone takes over: what there was is saved, so let it go. */
  | { type: 'roomReleased'; doc: number }
  /** The document is in the account for its room to start from (`giveToRoom`), or couldn't be put there. */
  | { type: 'gaveToRoom'; doc: number; give: number; error?: string }
  /** Leaving the page: tell the room (of `doc`, or of every open document when left out). */
  | { type: 'leave'; doc?: number }
  /** Leaves the room of `doc`, which stays open: it may join again (`joinRoom`). */
  | { type: 'leaveRoom'; doc: number }
  /** A newer version of `doc` is on its way, and what is typed couldn't be merged with it: nothing may be changed until it is in (or given up). */
  | { type: 'hold'; doc: number; on: boolean }
  /**
   * The open document is closed and none replaces it (the page now shows something the worker does not hold: a plain text file):
   * `doc`, or every open document when left out.
   */
  | { type: 'close'; doc?: number }
  /** Bytes of an image part of the open document. */
  | { type: 'media'; doc: number; request: number; part: string }
  /** The address of the link under a page point (for the hover tip). */
  | { type: 'linkAt'; doc: number; request: number; page: number; x: number; y: number }
  /** Copy as Live Link: the part of the document at the caret, as an address's part after `#` (live/partAddress.ts). */
  | { type: 'livePart'; doc: number; request: number }
  /** Puts text at the end of the document, on a line of its own, with the caret after it ('': only the caret goes there): answered with `appendText`. */
  | { type: 'appendText'; doc: number; request: number; text: string; /** Refused when its turn comes later than this (`Date.now()`). */ until: number }
  /** The automation API (`window.golem`, automation.ts): the open document's paragraphs in order, with what kind each is. */
  | { type: 'outline'; doc: number; request: number }
  /** The automation API's `waitIdle`: answered once every message sent before it has been handled. */
  | { type: 'ping'; request: number }
  /** The text at a page point (the top of the view, where a book is being read): answered with `textAt`. */
  | { type: 'textAt'; doc: number; request: number; page: number; x: number; y: number }
  /** Brings a place in the text (paragraph index, offset) to the top of the view, through the layout updates' `keep`, while the pages up to it are laid out. */
  | { type: 'goTo'; doc: number; place: [number, number] }
  | { type: 'command'; doc: number; command: WireCommand; /** When the page sent it (`clock()` in taskLog.ts), for View › Debug › Edit times. */ sentAt?: number }
  /** Puts a picture in the document at the caret (its bytes go into the document; its size is in EMUs). */
  | { type: 'replacePicture'; doc: number; bytes: ArrayBuffer; ext: string; aspect: number }
  | { type: 'insertImage'; doc: number; bytes: ArrayBuffer; ext: string; width: number; height: number; description?: string }
  /** A vector drawing at the caret, or (`replace`: the part of the SVG it replaces) in place of the one it is an edited version of; sizes in EMUs. */
  /** A picture's shapes are now these (the person drew, erased or moved something); or step back over (undo) or forward again (redo) over the person's own changes to them. */
  | { type: 'shapes'; doc: number; shapes: Shape[]; base?: Shape[] }
  | { type: 'shapesStep'; doc: number; action: 'undo' | 'redo' }
  /** A drawing edited together is now this (the person changed it); or step back over, or forward again over, the person's own changes to it. */
  | { type: 'vectorScene'; doc: number; scene: Scene; base?: Scene }
  | { type: 'vectorStep'; doc: number; action: 'undo' | 'redo' }
  | { type: 'putDrawing'; doc: number; svg: string; png: ArrayBuffer; width: number; height: number; description?: string; replace?: string }
  /** The whole document as a .wdoc; `lens` records a different format to edit it as next time. */
  | { type: 'save'; doc: number; request: number; lens?: Format; /** Only once it has all its room has (`RoomClient.caughtUp`); fails if that can't be had. */ caughtUp?: boolean }
  /** The document exported as a file of a format (the open document is left as it is). */
  | { type: 'convert'; doc: number; request: number; to: Format; title?: string; /** A locked PDF as it opens, not locked again (to print). */ unlocked?: boolean }
  /** The open picture's own file, without the shapes drawn over it. */
  | { type: 'pictureBase'; doc: number; request: number }
  /** The open picture's own file, its shapes and the person's steps over them: answered with `pictureState`. */
  | { type: 'pictureState'; doc: number; request: number }
  /** The picture was opened again in place of itself: the person's steps over its shapes from then are put back. */
  | { type: 'restoreLayerHistory'; doc: number; history: ObjectHistory }
  /**
   * The open document's file changed outside the app: its new content (`source`) is put in as edits, keeping the view on the text at
   * `view` (a point on a page: the top of the view). Answered with `refreshed`; not done (`ok` false) means it should be opened again.
   */
  | {
      type: 'refresh';
      doc: number;
      request: number;
      source: DocumentSource;
      view: { page: number; x: number; y: number } | null;
      /**
       * A live block update made from the open document as it was at this many changes (`snapshot`), applied even while it is
       * edited together: refused ('typed') if anything changed since, so no one's edit is undone.
       */
      changes?: number;
      /** The person's own edit (the Markdown Source view's text, put back): one step that Undo takes back. */
      undoable?: boolean;
      /** Not a change to keep showing (a live block brought up to date): highlighted for a moment only. */
      quiet?: boolean;
    }
  /**
   * What changed since the person last looked (docs/unread.md): `source` is the document as they last saw it. Its changes are shown
   * (with those made outside the app since it was opened) until `clearSince`; answered with `changedSince`.
   */
  | { type: 'changedSince'; doc: number; request: number; source: DocumentSource }
  /** The changes being shown go: the person is done with them. */
  | { type: 'clearSince'; doc: number }
  /**
   * The edits between `begin` and the end are made for someone other than the person (the AI chat's model): once they are made, what
   * they changed is shown, as a change made outside the app is.
   */
  | { type: 'outsideChanges'; doc: number; begin: boolean }
  /** Puts the caret at the next (or previous) section of the changes being shown; answered with `goneToSince`. */
  | { type: 'goToSince'; doc: number; request: number; backward: boolean }
  /** Removed text among the changes being shown is drawn where it was, struck through (else marked by a triangle). */
  | { type: 'showRemoved'; doc: number; on: boolean }
  /** Accepts the change at the point of the last right-click menu (`spellAt`), or every change (`all`): it is no longer shown. */
  | { type: 'acceptChange'; doc: number; all: boolean }
  /** Rejects the change at the point of the last right-click menu, or every change (`all`): an edit undoes it (docs/track-changes.md). */
  | { type: 'rejectChange'; doc: number; all: boolean }
  /** The stored document an embed asked for (`embed`), or none; its bytes are the file as stored. */
  | { type: 'embedFile'; request: number; file: { name: string; bytes: ArrayBuffer } | null; withheld?: boolean }
  /** What is wrong in each of some lines of a plain text file (no document is involved): `sample` is the beginning of the file, which says its language. `at` asks instead for the problem under an offset of the line `texts[at.index]`. */
  | { type: 'spellText'; request: number; texts: string[]; sample: string; spelling: boolean; grammar: boolean; at?: { index: number; offset: number } }
  /** The meanings of a word in the thesaurus (fetched and read here the first time, so the page never parses it). Answered with `thesaurus`. */
  | { type: 'thesaurus'; request: number; word: string };

/** A mistake in a line of text: where it is, and whether it is spelling (0) or grammar (1). */
export interface TextMark {
  start: number;
  end: number;
  kind: 0 | 1;
}

export interface LayoutTimings {
  /** Reading and parsing the file. */
  read: number;
  /** Waiting for the pictures and notes it embeds. */
  embeds: number;
  /** Waiting to hear from its room. */
  room: number;
  /** Loading font metrics. */
  fonts: number;
  body: number;
  headers: number;
}

/**
 * Page updates. `pages` are pages the page thread hasn't seen; `order` is every page to show,
 * by id, in order; `drop` are ids it can dispose. Pages keep their id when re-layout keeps
 * them (even if they move), so an edit only sends the pages it changed.
 */
export interface LayoutUpdate {
  faces: FaceDescriptor[];
  pages: EncodedPage[];
  /** Header/footer content drawn over a page, replacing any it had. */
  overlays: { page: number; content: EncodedPage }[];
  order: Int32Array;
  drop: number[];
  /** The selection on these pages, so text and caret change in the same frame. */
  selection?: SelectionUpdate;
  /** While the document is first laid out: how many pages it will have (exact for a PDF, an estimate otherwise), when more than `order` holds. */
  expected?: number;
  /** After a change made outside the app: scroll so this point (page id, y on it) is at the top of the view, as the text there was before. */
  /** `screen`: how far below the top of the view that point goes, in points (none: at the top). */
  keep?: { page: number; y: number; screen?: number };
}

/** Caret and selection highlight, in page-relative points. */
/** The changes shown in a document (docs/unread.md, "What changed"), as the note about them tells of them. */
export interface ReviewSummary {
  /** Sections: changes that follow one another in the document. */
  sections: number;
  /** Some were made outside the app while the document was open (an agent, the vault, the AI chat). */
  outside: boolean;
  /** This summary is because of a change made outside the app just now. */
  fresh?: boolean;
}

/** A section of the changes, gone to: which one, of how many, and its new and gone text. */
export interface SectionAt {
  index: number;
  count: number;
  added: string;
  removed: string;
}

export interface SelectionUpdate {
  caret: { page: number; x: number; y: number; height: number } | null;
  /** Highlight rectangles: page id, x, y, width, height per rectangle. */
  rects: Float64Array;
  focus: { page: number; x: number; y: number; height: number } | null;
  /** The selection as positions in the text (paragraph index, offset), or null when it is outside the body. */
  at?: { anchor: [number, number]; focus: [number, number] } | null;
  /** Scroll the focus into view (keyboard and edits, not clicks). */
  reveal: boolean;
  /** Selected text, for copy and cut. */
  text: string;
  /** Something is selected (not just a caret), even when it holds no text: a picture or an equation on its own. */
  selected?: boolean;
  /** Formatting at the caret or across the selection, for the toolbar. */
  format: FormatState;
  /** Set once after a `spellNext`: what is wrong at the selection, or null when nothing more is. */
  spell?: { issue: SpellIssue | null; /** After a `spellAt`: for the right-click menu, not the dialog. */ menu?: boolean; /** After a `spellAt`: the point is in an editable table (the caret is moved there unless it was already in the selection), so the menu can offer the table's commands. */ table?: boolean; /** After a right-click `spellAt` on no mistake in editable text: the word under the point (its paragraph among the document's, and where it is in it), for its synonyms. */ word?: { text: string; paragraph: number; from: number; to: number }; /** After a right-click `spellAt` in a live block of an editable document: its source, for Stop Updating (the caret is put in it). */ live?: string; /** After a right-click `spellAt` on a change being shown in an editable document (new text, or removed text): for Accept and Reject Change. */ change?: 'added' | 'removed' };
  /** The squiggles under what is wrong (check-as-you-type): page id, x, y, width, height, kind (0 spelling, 1 grammar) per mark. */
  spellMarks?: Float64Array;
  /** Set once after `getProperties`. */
  docProperties?: DocumentProperties;
  /** Set once after `getDocumentInfo`. */
  documentInfo?: DocumentInfo;
  /** Set once after `countWords`: the counts, or null when this document has none to give (a PDF shown as pages). */
  stats?: WordStats | null;
  /** Set once after a `countWords` the status bar asked for. */
  footerStats?: WordStats | null;
  /** The page size and margins of the section the selection is in, for the Page Setup dialog (twips). */
  page?: { width: number; height: number; landscape: boolean; top: number; bottom: number; left: number; right: number; gutter: number; header: number; footer: number };
  /** The columns of the section the selection is in, for the Columns dialog (spacing and width in twips). */
  columns?: { count: number; space: number; sep: boolean; width: number };
  /** The selection is in a table cell (the Table menu works on it). */
  inTable?: boolean;
  /** The live block the caret is in, for its label (docs/live-blocks.md §9). */
  live?: { source: string } | null;
  /** The link the selection is in (or starts in), for Insert Hyperlink and Ctrl+click. */
  link?: { url: string; text: string } | null;
  /** The equation the selection is (exactly), for Insert Equation to change. */
  math?: MathEquation | null;
  /** The picture the selection is exactly, and where it is: page id and rectangle in points (for the frame around it). */
  picture?: { page: number; x: number; y: number; width: number; height: number; floating: boolean; /** Which picture of the text it is: its paragraph (among the document's) and its offset in it. */ at: { paragraph: number; offset: number }; /** The picture's part of the package, to fetch its bytes. */ part: string; svg?: string; /** Its alt text. */ description?: string } | null;
  /** The Format Painter has picked up formatting and is waiting for a selection. */
  painting?: boolean;
  /** Set once after a Find (whether it found a match) or Replace All (how many it replaced). */
  search?: { found?: boolean; replaced?: number };
  /** Whether Undo and Redo have anything to do. */
  canUndo: boolean;
  canRedo: boolean;
  /** Worker time from receiving the last command to sending this, ms (0 if not after a command). */
  workerMs: number;
  /** Of `workerMs`, how long finding the squiggles took (only after a command). */
  spellMs?: number;
  /** How long the command waited before the worker took it up, and the tasks it waited behind (only after a command). */
  waited?: { ms: number; behind: { name: string; ms: number }[] };
  /** When the worker sent this (`clock()` in taskLog.ts), so the page can tell how long it was held up (only after a command). */
  postedAt?: number;
  /** Other people's carets (in a collaboration room). */
  remote: { page: number; x: number; y: number; height: number; color: number; name: string }[];
  /** What other people have selected: rectangles per person, as (page, x, y, width, height) runs. */
  remoteRects: { color: number; rects: number[] }[];
  /** The document's comments, in order, and where each one's text starts (page id, y, and its first line's x, width and height), if laid out. */
  comments: { id: string; author: string; initials?: string; date?: string; parentId?: string; resolved?: boolean; text: string; page: number | null; y: number; x?: number; width?: number; height?: number }[];
  /** Focus mode: the band each page gives the paragraph the selection ends in (page id, top and bottom from the page's top). */
  band?: { page: number; top: number; bottom: number }[];
  /** The thread (its first comment's id) the caret is in. */
  activeComment: string | null;
  /** Highlight over commented text: page id, x, y, width, height per rectangle. */
  commentRects: Float64Array;
  /** The thread (its first comment's id) each of `commentRects` belongs to, one per rectangle: the page draws the one being looked at stronger. */
  commentThreads?: string[];
  /** Text a change made outside the app just put in (its file changed on disk), highlighted for a moment: page id, x, y, width, height per rectangle, and how long ago it came (ms). */
  changes?: {
    rects: Float64Array;
    age: number;
    /** The changes being shown (docs/unread.md): shown as they are until the person is done with them, not faded. */
    still?: boolean;
    /** Where text is gone: page id, x, y, height per place (the caret there). */
    removed?: Float64Array;
  };
  /** A PDF shown as its own pages: its form fields on the pages laid out so far. */
  fields?: WireField[];
  /** A PDF shown as its own pages: the text picked to edit in place (null: none). */
  pdfText?: WirePickedText | null;
  /** A PDF shown as its own pages: the picture or shape selected (null: none). */
  pdfObject?: WirePickedObject | null;
  /** A PDF shown as its own pages: the selected note's text, when a note is selected. */
  pdfNote?: string;
  /** Set once when a redaction couldn't take out all it covers (a picture only partly under it stays whole). */
  pdfNotice?: 'partialRedaction';
  /** Set once for fonts in PDF edits that the app has no equivalent of, so different ones were used. */
  pdfFontNotice?: string[];
  /** Screen Reader Mode: the text around the caret, for the hidden textarea (null: no text is selected, a picture or a PDF's page say). */
  context?: CaretContext | null;
  /** Screen Reader Mode: the spelling or grammar mistake the caret is in (null: none). */
  mistake?: { kind: 'spelling' | 'grammar'; text: string; paragraph: number; start: number } | null;
  /** After a `jump` that found nothing that way: what was looked for. */
  jumpMissed?: 'heading' | 'table';
  /** After a `goToPlace` that found nothing: the caret stays where it was. */
  placeMissed?: true;
  /** Set once after `getHeading`: the heading the caret is under, or null (none, or not a document with headings). */
  heading?: string | null;
}

export type FromWorker =
  /**
   * `format`: what the document is edited as (for a .wdoc, known only once it has been read).
   * `annotating`: a PDF shown as its own pages, which takes markup annotations. `outdated`: those
   * pages are the original's, and the text has been edited since (as Word, Markdown...).
   */
  | { type: 'opened'; doc: number; name: string; format: Format; annotating: boolean; outdated: boolean }
  /** The open document is a book (an EPUB): `key` is what its reading place is kept under (see src/reading.ts). */
  | { type: 'book'; doc: number; key: string }
  | ({ type: 'layout'; doc: number } & LayoutUpdate)
  /** The first full layout finished. */
  /** `fromRoom`: it is what the others editing it have, rather than the file given. */
  | { type: 'done'; doc: number; pages: number; timings: LayoutTimings; fromRoom?: boolean }
  | ({ type: 'selection'; doc: number } & SelectionUpdate)
  /** The selected text as HTML (`text` is the plain text it was made from, to match it with the selection), for copy. */
  | { type: 'selectionHtml'; doc: number; /** The selection it is for (`selectionKey`). */ text: string; html: string }
  /** The answer to `a11yPages`: the pages' structure (those still laid out), and the headings when asked for. */
  | { type: 'a11yPages'; doc: number; pages: A11yPage[]; headings?: A11yHeading[] }
  | { type: 'error'; doc: number; message: string }
  /** Something to tell the person that isn't a failure to open (a picture that could not be shared, say). */
  | { type: 'notice'; doc: number; message: string }
  /** A picture's shapes (opening, or changed by others or by undo), its size in pixels, and whether its shapes can be undone or redone. */
  | { type: 'shapes'; doc: number; shapes: Shape[]; width: number; height: number; canUndo: boolean; canRedo: boolean }
  /** A drawing being edited together: as it stands now (null: it has not changed, only what can be undone) after others' changes or an undo, and whether the person's own changes can be undone or redone. */
  | { type: 'vectorScene'; doc: number; scene: Scene | null; canUndo: boolean; canRedo: boolean }
  /** Collaboration status: people in the room, and edits not yet confirmed by the server. */
  /** The multiplayer room changed: who is in it, what this user may do, who saves. */
  | ({ type: 'roomState'; doc: number } & RoomState)
  /** Its room answered once it was open, and others are editing it: it is to be opened again, with what was typed meanwhile (see `OpenAsk.typed`). */
  | { type: 'roomReplace'; doc: number }
  /** Whether someone else holds the document isn't known yet: it can't be changed for a moment (a PDF, a picture). */
  | { type: 'checking'; doc: number; on: boolean }
  /** A document edited one person at a time: the person holding it saved it (open it again, watching); someone takes over (save
   * what there is, then answer `roomReleased`); someone started watching (save now). */
  | { type: 'roomSaved'; doc: number; updatedAt: number }
  | { type: 'roomRelease'; doc: number }
  | { type: 'roomFlush'; doc: number }
  /** Someone else comes into the room, which is to be given the document as it is here: save it in the account, then answer `gaveToRoom`. */
  | { type: 'giveToRoom'; doc: number; give: number; bytes: Uint8Array }
  /** There is no room for the document after all (it could not be joined, or was lost while this user was alone in it): it is edited and saved as if it had none. */
  /** (`others`: but others share another version of it there: see `RoomHost.lost`.) */
  | { type: 'roomGone'; doc: number; others?: boolean }
  /** Where other people's mouse pointers are (page positions in display order, points). */
  | { type: 'pointers'; doc: number; pointers: { page: number; x: number; y: number; color: number; name: string; picture: string | null }[] }
  /** Someone else's edit changed the document (it needs saving here too). */
  | { type: 'remoteEdit'; doc: number }
  /** The changes being shown, as the note about them tells of them (null: none any more). */
  | { type: 'review'; doc: number; review: ReviewSummary | null }
  | { type: 'media'; request: number; bytes: ArrayBuffer | null }
  /**
   * A Markdown document (`doc`; none: a stored one that isn't open) embeds a picture or note (`![[title]]`): the stored document of that
   * title, as `embedFile`. It is `withheld` when it may not be shown in that document; `check`: only that is asked, no file is sent.
   * `live`: for a live block pasted in it, not an embed. `within`: it is in the note that is embedded by that title. `from`: the stored
   * document's key in the library.
   */
  | { type: 'embed'; request: number; title: string; doc?: number; from?: string; within?: string; for?: 'check' | 'live' }
  /** Embeds of `doc` became links, as what they showed is encrypted (docs/encrypted-folders.md). `stored`: its file still shows them. */
  | { type: 'embedsHidden'; doc: number; stored: boolean }
  /** `embed`: the link stands for an embed whose document isn't shown. */
  | { type: 'linkAt'; request: number; url: string | null; text: string; checkbox: boolean; embed?: boolean }
  | { type: 'livePart'; request: number; part: string | null }
  /** Whether the text an `appendText` gave is in the document (it can't be changed otherwise, or not yet). */
  | { type: 'appendText'; request: number; done: boolean }
  /** The answer to `outline`: null when no document is open in the worker (a PDF, a plain text file, a workbook). */
  | { type: 'outline'; request: number; nodes: OutlineNode[] | null }
  /** The document's headings for the outline panel, or null when it has none to give. */
  | { type: 'headings'; request: number; headings: A11yHeading[] | null }
  | { type: 'pong'; request: number }
  /** The text at the point a `textAt` asked about: paragraph index and offset, or null (no text there, or no document). */
  | { type: 'textAt'; request: number; place: [number, number] | null }
  /** `seq`: the last edit (see `journal`) the bytes hold. */
  | {
      type: 'saved';
      request: number;
      bytes: ArrayBuffer | null;
      error?: string;
      /** To `withheldCopy`: the error is the file's, which can't be read. Without it, it says nothing about the file. */
      damaged?: true;
      seq?: number;
      /** How many changes the open document had had when it was written (any, from anyone). */
      changes?: number;
      /** The undo steps as the bytes stand (see docs/undo-history.md): null for none, absent when unchanged since the last save. */
      undo?: string | null;
      /** The document `undo` is of. */
      doc?: number;
    }
  | { type: 'pictureState'; request: number; bytes: ArrayBuffer | null; shapes: Shape[]; history: ObjectHistory | null; error?: string }
  /** An edit made here, in order, for the page to keep until a save holds it; `ops` null when what was done can't be replayed (see storage/editJournal.ts). */
  | { type: 'journal'; doc: number; seq: number; ops: Operation[] | null }
  /** `typed`: not put in, because the document was edited here meanwhile (those edits win; `ok` is true, as nothing needs opening again). */
  | { type: 'refreshed'; request: number; ok: boolean; typed?: boolean }
  /** The answer to `changedSince`: the changes now shown, or null when it can't be compared. */
  | { type: 'changedSince'; request: number; result: ReviewSummary | null }
  /** The answer to `goToSince`: what is in the section the caret went to, which one it is and how many there are (null: none). */
  | { type: 'goneToSince'; request: number; result: SectionAt | null }
  /** The answer to a `spellText`: the marks of every line (a language whose dictionary is still loading has none yet, and `loading` says so), or the problem at `at`. */
  | { type: 'spellText'; request: number; marks: TextMark[][]; issue: SpellIssue | null; loading: boolean }
  /** The answer to a `thesaurus`: the word's meanings, null when the thesaurus doesn't have it, or `failed` when the thesaurus could not be loaded. */
  | { type: 'thesaurus'; request: number; result: LookUp | null; failed?: boolean };

/** What Tools ▸ Word Count shows. `selection`: they are for the selected text, not the document. */
export interface WordStats {
  pages: number;
  words: number;
  charactersWithSpaces: number;
  charactersWithoutSpaces: number;
  paragraphs: number;
  lines: number;
  selection: boolean;
  /** A CSV or TSV document's size, for the status bar. */
  table?: { rows: number; columns: number };
}

/** A problem the Spelling and Grammar check found, with the sentence around it. */
export interface SpellIssue {
  kind: 'spelling' | 'grammar';
  /** The sentence before the problem, the problem, and the sentence after it. */
  before: string;
  text: string;
  after: string;
  /** "Not in Dictionary", or what the grammar rule says. */
  message: string;
  suggestions: string[];
  /** Grammar only, to ignore the rule. */
  rule?: string;
}

/** Where the spelling dictionaries are served from. */
export const DICTIONARY_BASE = `${(import.meta.env?.BASE_URL ?? "/")}dictionaries/`;

/** Font files, relative to the site root (the worker and the page both load from here). */
export const FONT_BASE = `${(import.meta.env?.BASE_URL ?? "/")}fonts/`;

/**
 * The layout worker's name, which carries where it loads fonts from when that isn't `FONT_BASE` (the embeddable viewer, whose host
 * serves them). The name is read as the worker starts, before any message: the fonts are being fetched by then.
 */
export function layoutWorkerName(fontBase?: string): string {
  return fontBase && fontBase !== FONT_BASE ? `layout ${fontBase}` : 'layout';
}

/** Where a layout worker of this name loads fonts from (see `layoutWorkerName`). Always ends in a slash. */
export function fontBaseOf(workerName: string | undefined): string {
  const base = workerName?.startsWith('layout ') ? workerName.slice('layout '.length).trim() : '';
  if (!base) return FONT_BASE;
  return base.endsWith('/') ? base : `${base}/`;
}
