import type { Operation } from '@golemdocs/ops';
import { pageTask } from '../pageTasks.ts';
import type { Shape } from '../formats/imageDraw.ts';
import type { Scene } from '../vector/model.ts';
import type { FaceDescriptor } from '@golemdocs/layout';
import type { Pointer } from '@golemdocs/ops';
import type { Format } from '../formats/convert.ts';
import { t } from '../i18n/index.ts';
import type { LookUp } from '../spelling/thesaurus.ts';
import type { A11yHeading, A11yPage, OutlineNode } from './a11y.ts';
import { clock } from './taskLog.ts';
import { layoutWorkerName, type DocumentSource, type FromWorker, type LayoutTimings, type LayoutUpdate, type RoomOptions, type RoomState, type SelectionUpdate, type SpellIssue, type TextMark, type ToWorker, type WireCommand } from './protocol.ts';

/** Callbacks for one document. None fire after another document is opened. */
export interface DocumentListener {
  /** `format`: what the document is edited as; `annotating`: a PDF's own pages, which take markup annotations. */
  opened(name: string, format: Format, annotating: boolean, outdated: boolean): void;
  layout(update: LayoutUpdate): void;
  /** The document is a book: `key` is what its reading place is kept under. */
  book?(key: string): void;
  /** The first full layout finished. */
  done(pages: number, timings: LayoutTimings): void;
  /** An edit made, for the page to keep until a save holds it (see storage/editJournal.ts). */
  journal?(seq: number, ops: Operation[] | null): void;
  selection(update: SelectionUpdate): void;
  /** Collaboration status (documents opened in a room). */
  /** The multiplayer room changed (cloud documents). */
  roomState(state: RoomState): void;
  /** The room has its own copy of the document, and nothing typed here yet: reopen from the room. */
  roomReplace(): void;
  /** The document has no room after all (it could not be joined, or was lost while alone in it). */
  roomGone(): void;
  /** A document edited one person at a time: the holder saved it (watching: open it again). */
  roomSaved(updatedAt: number): void;
  /** Holding it, someone takes over: save what there is, then `roomReleased()`. */
  roomRelease(): void;
  /** Holding it, someone started watching: save now. */
  roomFlush(): void;
  /** Another person's edit changed the document. */
  remoteEdit(): void;
  /** Other people's mouse pointers moved. */
  pointers(pointers: { page: number; x: number; y: number; color: number; name: string; picture: string | null }[]): void;
  error(message: string): void;
  notice(message: string): void;
  selectionHtml(text: string, html: string): void;
  shapes(state: { shapes: Shape[]; width: number; height: number; canUndo: boolean; canRedo: boolean }): void;
  vectorScene(state: { scene: Scene | null; canUndo: boolean; canRedo: boolean }): void;
}

/** The page's side of the layout worker. One document is open at a time. */
export class LayoutClient {
  private readonly worker: Worker;
  private doc = 0;
  private listener: DocumentListener | null = null;
  private nextRequest = 1;
  private readonly requests = new Map<number, (bytes: ArrayBuffer | null, error?: string) => void>();
  /** What a `saved` answer said of its `seq`, for `saveMarked`. */
  private readonly savedSeqs = new Map<number, number>();
  /** The undo steps as of the last save, and of which document: the worker sends them only when they change. */
  /**
   * The last undo steps the worker sent for each recent document (it sends them only when they changed). By document, not
   * just the open one: a save asked for just before switching documents is answered after the switch.
   */
  private readonly lastUndo = new Map<number, string | null>();
  /** The undo steps sent with each save's answer, by request. */
  private readonly savedUndo = new Map<number, string | null>();
  private readonly savedChanges = new Map<number, number>();
  private readonly thesaurusRequests = new Map<number, (answer: { result: LookUp | null; failed?: boolean }) => void>();
  private readonly linkRequests = new Map<number, (found: { url: string | null; text: string; checkbox: boolean }) => void>();
  private readonly textRequests = new Map<number, (place: [number, number] | null) => void>();
  private readonly partRequests = new Map<number, (part: string | null) => void>();
  private readonly outlineRequests = new Map<number, (nodes: OutlineNode[] | null) => void>();
  private readonly headingRequests = new Map<number, (headings: A11yHeading[] | null) => void>();
  private readonly pongs = new Map<number, () => void>();
  private readonly spellRequests = new Map<number, (answer: { marks: TextMark[][]; issue: SpellIssue | null; loading: boolean }) => void>();
  private readonly refreshRequests = new Map<number, (done: boolean | 'typed') => void>();

  /** Takes the reading layer's pages for the open document (Screen Reader Mode: see `a11yPages`). */
  onA11yPages: ((pages: A11yPage[], headings: A11yHeading[] | undefined) => void) | null = null;

  /** Finds the stored document an embed (`![[Note]]`) names, as its name and bytes (set by the page, which knows what is stored). */
  embeds: ((title: string) => Promise<{ name: string; bytes: ArrayBuffer } | null>) | null = null;

  constructor(
    /** New faces, before any page that uses them. Called for every document, stale or not. */
    private readonly onFaces: (faces: FaceDescriptor[]) => void,
    /**
     * `fontBase`: where the worker loads fonts from, when not the site's own. `startWorker`: starts the worker (given its name) in
     * place of the usual way (the embeddable viewer, whose frame may have no origin to start one from).
     */
    options: { fontBase?: string; startWorker?: (name: string) => Worker } = {},
  ) {
    const name = layoutWorkerName(options.fontBase);
    this.worker = options.startWorker ? options.startWorker(name) : new Worker(new URL('./layoutWorkerEntry.ts', import.meta.url), { type: 'module', name });
    this.worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
    this.worker.onerror = (event) => this.listener?.error(event.message || t('app.workerFailed'));
  }

  /**
   * Tells the worker the page's language, so the errors and default names it makes are in it.
   * Call once the language is loaded, before opening any document.
   */
  setLocale(locale: string): void {
    this.send({ type: 'locale', locale });
  }

  /** A document is being downloaded: lets the worker fetch the default fonts meanwhile. */
  warm(): void {
    this.send({ type: 'warm' });
  }

  /** Opens a document, cancelling any layout in progress; in a collaboration room if given. */
  /** Lets go of the open document with nothing to replace it: messages of the old one are ignored from now on. */
  close(): void {
    this.doc++;
    this.listener = null;
    this.send({ type: 'close' });
  }

  open(source: DocumentSource, listener: DocumentListener, room?: RoomOptions, keepRoom?: boolean, version?: number): void {
    this.doc++;
    this.listener = listener;
    const transfer: Transferable[] = 'bytes' in source ? [source.bytes] : [];
    this.send({ type: 'open', doc: this.doc, source, room, ...(keepRoom && { keepRoom }), ...(version !== undefined && { version }) }, transfer);
  }

  /** Opens a document read-only from the start (the embeddable viewer): it can be selected, searched and copied, never edited. */
  openReadOnly(source: DocumentSource, listener: DocumentListener): void {
    this.doc++;
    this.listener = listener;
    const transfer: Transferable[] = 'bytes' in source ? [source.bytes] : [];
    this.send({ type: 'open', doc: this.doc, source, readOnly: true }, transfer);
  }

  /** Stops the worker for good (the embeddable viewer was taken down). */
  terminate(): void {
    this.close();
    this.worker.terminate();
  }

  /** Tells the room where this user's mouse is (null: it left the document). */
  pointer(pointer: Pointer | null): void {
    this.send({ type: 'pointer', doc: this.doc, pointer });
  }

  /** The open document is now in the cloud: join its multiplayer room (it had none when it opened). */
  joinRoom(room: RoomOptions): void {
    this.send({ type: 'joinRoom', doc: this.doc, room });
  }

  /** Watching a document someone else holds: ask to hold it. */
  takeOver(): void {
    this.send({ type: 'takeOver', doc: this.doc });
  }

  /** What there was is saved (someone takes over this document): let it go. */
  roomReleased(): void {
    this.send({ type: 'roomReleased', doc: this.doc });
  }

  /** The page is going away: leave any collaboration room. */
  leave(): void {
    this.send({ type: 'leave' });
  }

  /** Show or hide formatting marks (paragraph marks, spaces, tabs) on the pages. */
  setMarks(on: boolean): void {
    this.send({ type: 'marks', on });
  }

  /** Screen Reader Mode: selections carry the text around the caret, and `a11yPages` is answered. */
  setScreenReader(on: boolean): void {
    this.send({ type: 'a11y', on });
  }

  /** Asks for the structure of these pages of the open document (and its headings), answered through `onA11yPages`. */
  a11yPages(pages: number[], headings: boolean): void {
    this.send({ type: 'a11yPages', doc: this.doc, pages, headings });
  }

  /**
   * Lay pages out `width` points wide (Flow view), or at the document's own sizes (null). `measure` caps a line at that many
   * characters of body text (null: the whole width) and `breaks` draws a rule where a page break falls; left out, they stay as they were.
   */
  setReflow(width: number | null, measure?: number | null, breaks?: boolean, view?: { page: number; x: number; y: number; screen: number }): void {
    this.send({ type: 'reflow', width, ...(measure !== undefined && { measure }), ...(breaks !== undefined && { breaks }), ...(view && { view }) });
  }

  /** Focus mode: whether selections carry the band of the paragraph being written (`SelectionUpdate.band`). */
  setFocusBand(on: boolean): void {
    this.send({ type: 'reflow', focus: on });
  }

  command(command: WireCommand): void {
    this.send({ type: 'command', doc: this.doc, command, sentAt: clock() });
  }

  /** Puts a picture in the open document at the caret. */
  insertImage(bytes: Uint8Array, ext: string, width: number, height: number, description?: string): void {
    const copy = bytes.slice().buffer;
    this.send({ type: 'insertImage', doc: this.doc, bytes: copy, ext, width, height, description }, [copy]);
  }

  /** A picture's shapes are now these. */
  setShapes(shapes: Shape[], base?: Shape[]): void {
    this.send({ type: 'shapes', doc: this.doc, shapes, base });
  }

  /** A drawing edited together is now this. */
  setVectorScene(scene: Scene, base?: Scene): void {
    this.send({ type: 'vectorScene', doc: this.doc, scene, base });
  }

  /** Steps back over, or forward again over, the person's own changes to a drawing edited together. */
  stepVector(action: 'undo' | 'redo'): void {
    this.send({ type: 'vectorStep', doc: this.doc, action });
  }

  /** Steps back over, or forward again over, the person's own changes to a picture's shapes. */
  stepShapes(action: 'undo' | 'redo'): void {
    this.send({ type: 'shapesStep', doc: this.doc, action });
  }

  /** Puts a vector drawing (its SVG text and a picture of it) in the open document at the caret, or in place of the one whose SVG is part `replace`. */
  putDrawing(drawing: { svg: string; png: Uint8Array; width: number; height: number; description?: string }, replace?: string): void {
    const png = drawing.png.slice().buffer;
    this.send({ type: 'putDrawing', doc: this.doc, svg: drawing.svg, png, width: drawing.width, height: drawing.height, description: drawing.description, replace }, [png]);
  }

  /** Shows the selected picture of the open document as other bytes (it was edited in the image editor). */
  replacePicture(bytes: Uint8Array, ext: string, aspect: number): void {
    const copy = bytes.slice().buffer;
    this.send({ type: 'replacePicture', doc: this.doc, bytes: copy, ext, aspect }, [copy]);
  }

  /** An image part of the open document. */
  media(part: string): Promise<Uint8Array> {
    return this.request((request) => ({ type: 'media', doc: this.doc, request, part })).then((bytes) => new Uint8Array(bytes));
  }

  /** What is under a point on a page: the address of a link (null when there is none), and whether it is a check box that a click changes. */
  /** The positions of the pages in or near the view (see the `view` message): squiggles are found on these. Sent only when they change. */
  view(from: number, to: number): void {
    const sent = this.viewSent;
    if (sent.doc === this.doc && sent.from === from && sent.to === to) return;
    this.viewSent = { doc: this.doc, from, to };
    this.send({ type: 'view', doc: this.doc, from, to });
  }
  private viewSent = { doc: -1, from: -1, to: -1 };

  linkAt(page: number, x: number, y: number): Promise<{ url: string | null; text: string; checkbox: boolean }> {
    const request = this.nextRequest++;
    return new Promise((resolve) => {
      this.linkRequests.set(request, resolve);
      this.send({ type: 'linkAt', doc: this.doc, request, page, x, y });
    });
  }

  /** The text at a point on a page (the top of the view, where a book is being read): its paragraph's index among the document's, and the offset in it. */
  textAt(page: number, x: number, y: number): Promise<[number, number] | null> {
    const request = this.nextRequest++;
    return new Promise((resolve) => {
      this.textRequests.set(request, resolve);
      this.send({ type: 'textAt', doc: this.doc, request, page, x, y });
    });
  }

  /** The part of the document at the caret, as an address's part after `#` (Copy as Live Link), or null when there is none. */
  livePart(): Promise<string | null> {
    const request = this.nextRequest++;
    return new Promise((resolve) => {
      this.partRequests.set(request, resolve);
      this.send({ type: 'livePart', doc: this.doc, request });
    });
  }

  /** The open document's headings (none in tables), for the outline panel (with `places`, where each is laid out, for Flow's map); null when it has none to give (a PDF's own pages). */
  headings(places = false): Promise<A11yHeading[] | null> {
    const request = this.nextRequest++;
    return new Promise((resolve) => {
      this.headingRequests.set(request, resolve);
      this.send({ type: 'headings', doc: this.doc, request, ...(places && { places }) });
    });
  }

  /** The open document's paragraphs in order (the automation API's `doc.outline()`), or null when the worker has no document of paragraphs. */
  outline(): Promise<OutlineNode[] | null> {
    const request = this.nextRequest++;
    return new Promise((resolve) => {
      this.outlineRequests.set(request, resolve);
      this.send({ type: 'outline', doc: this.doc, request });
    });
  }

  /** Resolves once the worker has handled every message sent before this one (the automation API's `waitIdle`). */
  ping(): Promise<void> {
    const request = this.nextRequest++;
    return new Promise((resolve) => {
      this.pongs.set(request, resolve);
      this.send({ type: 'ping', request });
    });
  }

  /** Brings a place in the text (`textAt`'s) to the top of the view, through the layout updates' `keep`, as the pages up to it are laid out. */
  goTo(place: [number, number]): void {
    this.send({ type: 'goTo', doc: this.doc, place });
  }

  /** The meanings of a word in the thesaurus, or null when it doesn't have the word. Rejects when the thesaurus could not be loaded (it is tried again next time). */
  thesaurus(word: string): Promise<LookUp | null> {
    const request = this.nextRequest++;
    return new Promise((resolve, reject) => {
      this.thesaurusRequests.set(request, (answer) => (answer.failed ? reject(new Error('thesaurus')) : resolve(answer.result)));
      this.send({ type: 'thesaurus', request, word });
    });
  }

  /** The whole open document as a .wdoc; `lens` records a different format to edit it as when next opened. */
  save(lens?: Format): Promise<Uint8Array> {
    let request = 0;
    return this.request((r) => {
      request = r;
      return { type: 'save', doc: this.doc, request: r, lens };
    }).then((bytes) => {
      this.savedSeqs.delete(request);
      this.savedChanges.delete(request);
      this.savedUndo.delete(request);
      return new Uint8Array(bytes);
    });
  }

  /** `save`, and how far through the edit journal the bytes reach. */
  saveMarked(): Promise<{ bytes: Uint8Array; seq: number; undo: string | undefined }> {
    let request = 0;
    const doc = this.doc;
    return this.request((r) => {
      request = r;
      return { type: 'save', doc, request: r };
    }).then((bytes) => {
      const seq = this.savedSeqs.get(request) ?? 0;
      this.savedSeqs.delete(request);
      this.savedChanges.delete(request);
      const sent = this.savedUndo.has(request) ? this.savedUndo.get(request) : this.lastUndo.get(doc);
      this.savedUndo.delete(request);
      const undo = sent ?? undefined;
      return { bytes: new Uint8Array(bytes), seq, undo };
    });
  }

  /** Puts back undo steps kept with the copy just opened (see docs/undo-history.md). Send before `replayJournal`. */
  restoreUndo(undo: string): void {
    this.keepUndo(this.doc, undo);
    this.send({ type: 'restoreUndo', doc: this.doc, undo });
  }

  private keepUndo(doc: number, undo: string | null): void {
    this.lastUndo.delete(doc);
    this.lastUndo.set(doc, undo);
    // Only the open document and the ones just left can still be saved.
    for (const key of this.lastUndo.keys()) if (this.lastUndo.size > 3 && key !== this.doc) this.lastUndo.delete(key);
  }

  /** `save`, and how many changes the open document had had then (for a live block update made from it, `refresh`). */
  snapshot(): Promise<{ bytes: Uint8Array; changes: number }> {
    let request = 0;
    return this.request((r) => {
      request = r;
      return { type: 'save', doc: this.doc, request: r };
    }).then((bytes) => {
      const changes = this.savedChanges.get(request) ?? -1;
      this.savedChanges.delete(request);
      this.savedSeqs.delete(request);
      this.savedUndo.delete(request);
      return { bytes: new Uint8Array(bytes), changes };
    });
  }

  /** Puts edits kept from before the page last went away back into the open document. They are in turn with the commands sent after this. */
  replayJournal(batches: Operation[][]): void {
    this.send({ type: 'replayJournal', doc: this.doc, batches });
  }

  /** What `source` holds with those edits in it, as a .wdoc, leaving the open document alone. */
  journalCopy(source: DocumentSource, batches: Operation[][]): Promise<Uint8Array> {
    return this.request((request) => ({ type: 'journalCopy', request, source, batches })).then((bytes) => new Uint8Array(bytes));
  }

  /** A document that is not open exported as a file of a format (a live export); the open document doesn't change. */
  exportCopy(source: DocumentSource, to: Format): Promise<Uint8Array> {
    return this.request((request) => ({ type: 'exportCopy', request, source, to })).then((bytes) => new Uint8Array(bytes));
  }

  /** The open document exported as a file of a format (lossy); the open document doesn't change. */
  convert(to: Format): Promise<Uint8Array> {
    return this.request((request) => ({ type: 'convert', doc: this.doc, request, to })).then((bytes) => new Uint8Array(bytes));
  }

  /** The open picture's own file, without the shapes drawn over it (what a fill finds its region in). */
  pictureBase(): Promise<Uint8Array> {
    return this.request((request) => ({ type: 'pictureBase', doc: this.doc, request })).then((bytes) => new Uint8Array(bytes));
  }

  /**
   * The open document's file changed outside the app: puts its new content in as edits, keeping the text at `view` (a point on a page,
   * the top of the view) where it is. False when that can't be done: open the document again instead. 'typed' when it was edited here
   * meanwhile: those edits win and nothing was put in.
   */
  refresh(source: DocumentSource, view: { page: number; x: number; y: number } | null, changes?: number, undoable = false): Promise<boolean | 'typed'> {
    const request = this.nextRequest++;
    return new Promise((resolve) => {
      this.refreshRequests.set(request, resolve);
      this.send({ type: 'refresh', doc: this.doc, request, source, view, ...(changes !== undefined && { changes }), ...(undoable && { undoable }) });
    });
  }

  /** What is wrong in each of some lines of a plain text file, or (`at`) the problem under an offset of one of them. */
  spellText(texts: string[], sample: string, what: { spelling: boolean; grammar: boolean }, at?: { index: number; offset: number }): Promise<{ marks: TextMark[][]; issue: SpellIssue | null; loading: boolean }> {
    const request = this.nextRequest++;
    return new Promise((resolve) => {
      this.spellRequests.set(request, resolve);
      this.send({ type: 'spellText', request, texts, sample, ...what, ...(at && { at }) });
    });
  }

  private request(message: (request: number) => ToWorker): Promise<ArrayBuffer> {
    const request = this.nextRequest++;
    return new Promise((resolve, reject) => {
      this.requests.set(request, (bytes, error) => (bytes ? resolve(bytes) : reject(new Error(error ?? t('app.documentNotOpen')))));
      this.send(message(request));
    });
  }

  private send(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  private receive(message: FromWorker): void {
    pageTask(message.type);
    if (message.type === 'embed') {
      const reply = (file: { name: string; bytes: ArrayBuffer } | null): void => this.send({ type: 'embedFile', request: message.request, file }, file ? [file.bytes] : []);
      (this.embeds?.(message.title) ?? Promise.resolve(null)).then(reply, () => reply(null));
      return;
    }
    if (message.type === 'textAt') {
      this.textRequests.get(message.request)?.(message.place);
      this.textRequests.delete(message.request);
      return;
    }
    if (message.type === 'livePart') {
      this.partRequests.get(message.request)?.(message.part);
      this.partRequests.delete(message.request);
      return;
    }
    if (message.type === 'headings') {
      this.headingRequests.get(message.request)?.(message.headings);
      this.headingRequests.delete(message.request);
      return;
    }
    if (message.type === 'outline') {
      this.outlineRequests.get(message.request)?.(message.nodes);
      this.outlineRequests.delete(message.request);
      return;
    }
    if (message.type === 'pong') {
      this.pongs.get(message.request)?.();
      this.pongs.delete(message.request);
      return;
    }
    if (message.type === 'linkAt') {
      this.linkRequests.get(message.request)?.({ url: message.url, text: message.text, checkbox: message.checkbox });
      this.linkRequests.delete(message.request);
      return;
    }
    if (message.type === 'thesaurus') {
      this.thesaurusRequests.get(message.request)?.(message);
      this.thesaurusRequests.delete(message.request);
      return;
    }
    if (message.type === 'spellText') {
      this.spellRequests.get(message.request)?.(message);
      this.spellRequests.delete(message.request);
      return;
    }
    if (message.type === 'refreshed') {
      this.refreshRequests.get(message.request)?.(message.typed ? 'typed' : message.ok);
      this.refreshRequests.delete(message.request);
      return;
    }
    if (message.type === 'media' || message.type === 'saved') {
      if (message.type === 'saved' && message.seq !== undefined) this.savedSeqs.set(message.request, message.seq);
      // The worker sends the undo steps only when they have changed: the last ones are kept here for every save.
      if (message.type === 'saved' && message.undo !== undefined) {
        this.savedUndo.set(message.request, message.undo);
        if (message.doc !== undefined) this.keepUndo(message.doc, message.undo);
      }
      if (message.type === 'saved' && message.changes !== undefined) this.savedChanges.set(message.request, message.changes);
      this.requests.get(message.request)?.(message.bytes, message.type === 'saved' ? message.error : undefined);
      this.requests.delete(message.request);
      return;
    }
    // Faces are registered whatever document they came with: the worker won't send them again.
    if (message.type === 'layout' && message.faces.length) this.onFaces(message.faces);
    if (message.doc !== this.doc || !this.listener) return;
    if (message.type === 'a11yPages') {
      this.onA11yPages?.(message.pages, message.headings);
      return;
    }
    switch (message.type) {
      case 'opened':
        this.listener.opened(message.name, message.format, message.annotating, message.outdated);
        break;
      case 'book':
        this.listener.book?.(message.key);
        break;
      case 'layout':
        this.listener.layout(message);
        break;
      case 'journal':
        this.listener.journal?.(message.seq, message.ops);
        break;
      case 'done':
        this.listener.done(message.pages, message.timings);
        break;
      case 'selection':
        this.listener.selection(message);
        break;
      case 'roomState':
        this.listener.roomState(message);
        break;
      case 'roomReplace':
        this.listener.roomReplace();
        break;
      case 'roomGone':
        this.listener.roomGone();
        break;
      case 'roomSaved':
        this.listener.roomSaved(message.updatedAt);
        break;
      case 'roomRelease':
        this.listener.roomRelease();
        break;
      case 'roomFlush':
        this.listener.roomFlush();
        break;
      case 'remoteEdit':
        this.listener.remoteEdit();
        break;
      case 'pointers':
        this.listener.pointers(message.pointers);
        break;
      case 'error':
        this.listener.error(message.message);
        break;
      case 'selectionHtml':
        this.listener.selectionHtml(message.text, message.html);
        break;
      case 'notice':
        this.listener.notice(message.message);
        break;
      case 'vectorScene':
        this.listener.vectorScene({ scene: message.scene, canUndo: message.canUndo, canRedo: message.canRedo });
        break;
      case 'shapes':
        this.listener.shapes({ shapes: message.shapes, width: message.width, height: message.height, canUndo: message.canUndo, canRedo: message.canRedo });
        break;
    }
  }
}
