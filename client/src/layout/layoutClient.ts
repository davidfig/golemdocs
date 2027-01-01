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
import type { ObjectHistory } from './objectSync.ts';
import { layoutWorkerName, type DocumentSource, type FromWorker, type LayoutTimings, type LayoutUpdate, type ReviewSummary, type RoomOptions, type SectionAt, type RoomState, type SelectionUpdate, type SpellIssue, type TextMark, type ToWorker, type WireCommand } from './protocol.ts';

/** Callbacks for one document. None fire after another document is opened. */
/** A picture as it stands: its own file, the shapes over it, and this person's steps over them. */
export interface PictureState {
  bytes: Uint8Array;
  shapes: Shape[];
  history: ObjectHistory | null;
}

export interface DocumentListener {
  /** `format`: what the document is edited as; `annotating`: a PDF's own pages, which take markup annotations. */
  opened(name: string, format: Format, annotating: boolean, outdated: boolean): void;
  layout(update: LayoutUpdate): void;
  /** The document is a book: `key` is what its reading place is kept under. */
  book?(key: string): void;
  /** The first full layout finished. */
  /** `fromRoom`: what opened is what the others editing it have, rather than the file given. */
  done(pages: number, timings: LayoutTimings, fromRoom: boolean): void;
  /** An edit made, for the page to keep until a save holds it (see storage/editJournal.ts). */
  journal?(seq: number, ops: Operation[] | null): void;
  selection(update: SelectionUpdate): void;
  /** Collaboration status (documents opened in a room). */
  /** The multiplayer room changed (cloud documents). */
  roomState(state: RoomState): void;
  /** The room has its own copy of the document, and nothing typed here yet: reopen from the room. */
  roomReplace(): void;
  /** Whether someone else holds the document isn't known yet: it can't be changed for a moment. */
  checking?(on: boolean): void;
  /** The document has no room after all (it could not be joined, or was lost while alone in it). */
  roomGone(others: boolean): void;
  /** A document edited one person at a time: the holder saved it (watching: open it again). */
  roomSaved(updatedAt: number): void;
  /** Holding it, someone takes over: save what there is, then `roomReleased()`. */
  roomRelease(): void;
  /** Holding it, someone started watching: save now. */
  roomFlush(): void;
  /** Someone else comes into its room, which starts from the document as it is here (`bytes`): it is to be saved in the account. */
  giveToRoom(bytes: Uint8Array): Promise<void>;
  /** Another person's edit changed the document. */
  remoteEdit(): void;
  /** Embeds became links, as what they showed is encrypted; `stored`: the document's file still shows them. */
  embedsHidden?(stored: boolean): void;
  /** The changes shown in the document changed: a change came from outside the app (`fresh`), or one went with its text; null when none are left. */
  review?(review: ReviewSummary | null): void;
  /** Other people's mouse pointers moved. */
  pointers(pointers: { page: number; x: number; y: number; color: number; name: string; picture: string | null }[]): void;
  /** The document failed to open or update. `crashed`: the worker itself failed (not the file), and `message` is what it said or the app's own words for it. */
  error(message: string, crashed?: boolean): void;
  notice(message: string): void;
  selectionHtml(text: string, html: string): void;
  shapes(state: { shapes: Shape[]; width: number; height: number; canUndo: boolean; canRedo: boolean }): void;
  vectorScene(state: { scene: Scene | null; canUndo: boolean; canRedo: boolean }): void;
}

type Answer = Extract<FromWorker, { request: number }>;

/**
 * The page's connection to the layout worker: the worker itself, the requests waiting for answers (by number), the faces it sends,
 * the embeds it asks for, and which channel each open document is (docs/panes-stage-3.md, step 3). What is about one document goes
 * through its `LayoutChannel`; `LayoutClient` is a connection with one channel, as the app and the embeddable viewer use it.
 */
export class LayoutConnection {
  private readonly worker: Worker;
  private nextRequest = 1;
  private nextDoc = 1;
  private readonly answers = new Map<number, (answer: Answer) => void>();
  /** The channel of each open document, by its number. */
  private readonly channels = new Map<number, LayoutChannel>();
  /**
   * The last undo steps the worker sent for each recent document (it sends them only when they changed). By document, not just the
   * open ones: a save asked for just before switching documents is answered after the switch.
   */
  readonly lastUndo = new Map<number, string | null>();

  /**
   * Finds the stored document an embed (`![[Note]]`) names, as its name and bytes, or says it is `withheld`: it may not be shown in the
   * document that asks (the one open in the channel; null: one that isn't open). Set by the page, which knows what is stored. `check`: only
   * whether it is withheld is asked; `live`: for a live block, not an embed. `within`, `from`: see the `embed` message.
   */
  embeds: ((title: string, asker: LayoutChannel | null, ask: { for?: 'check' | 'live'; within?: string; from?: string }) => Promise<{ name: string; bytes: ArrayBuffer } | 'withheld' | null>) | null = null;

  constructor(
    /** New faces, before any page that uses them. Called for every document, stale or not. */
    private readonly onFaces: (faces: FaceDescriptor[]) => void,
    options: { fontBase?: string; startWorker?: (name: string) => Worker } = {},
  ) {
    const name = layoutWorkerName(options.fontBase);
    this.worker = options.startWorker ? options.startWorker(name) : new Worker(new URL('./layoutWorkerEntry.ts', import.meta.url), { type: 'module', name });
    this.worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
    this.worker.onerror = (event) => {
      for (const channel of new Set(this.channels.values())) channel.workerFailed(event.message || t('app.workerFailed'));
    };
  }

  /** A new document number, unique on this connection. */
  takeDoc(): number {
    return this.nextDoc++;
  }

  /** Messages about `doc` go to `channel` from now on; `before`, its document until now, is forgotten. */
  route(doc: number, channel: LayoutChannel, before: number): void {
    this.channels.delete(before);
    if (doc > 0) this.channels.set(doc, channel);
  }

  send(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  /** Sends a request and waits for its answer (the worker's message with the same `request` number). */
  ask<T>(message: (request: number) => ToWorker, answered: (answer: Answer) => T, transfer: Transferable[] = []): Promise<T> {
    const request = this.nextRequest++;
    return new Promise((resolve, reject) => {
      this.answers.set(request, (answer) => {
        try {
          resolve(answered(answer));
        } catch (e) {
          reject(e);
        }
      });
      this.send(message(request), transfer);
    });
  }

  /** Bytes asked for (a save, an export, a picture): rejects with the worker's error, or "not open" when it sent none. */
  askBytes(message: (request: number) => ToWorker): Promise<ArrayBuffer> {
    return this.ask(message, (answer) => {
      const { bytes, error } = answer as Extract<Answer, { type: 'media' | 'saved' }> & { error?: string };
      if (!bytes) throw new Error(error ?? t('app.documentNotOpen'));
      return bytes;
    });
  }

  keepUndo(doc: number, undo: string | null): void {
    this.lastUndo.delete(doc);
    this.lastUndo.set(doc, undo);
    // Only the open documents and the ones just left can still be saved.
    for (const key of this.lastUndo.keys()) if (this.lastUndo.size > 3 + this.channels.size && !this.channels.has(key)) this.lastUndo.delete(key);
  }

  terminate(): void {
    this.worker.terminate();
  }

  private receive(message: FromWorker): void {
    pageTask(message.type);
    if (message.type === 'embed') {
      const reply = (found: { name: string; bytes: ArrayBuffer } | 'withheld' | null): void => {
        const file = found === 'withheld' ? null : found;
        this.send({ type: 'embedFile', request: message.request, file, ...(found === 'withheld' && { withheld: true }) }, file ? [file.bytes] : []);
      };
      const asker = message.doc === undefined ? null : (this.channels.get(message.doc) ?? null);
      (this.embeds?.(message.title, asker, message) ?? Promise.resolve(null)).then(reply, () => reply(message.for === 'check' ? 'withheld' : null));
      return;
    }
    if ('request' in message) {
      // The worker sends the undo steps only when they have changed: the last ones are kept here for every save.
      if (message.type === 'saved' && message.undo !== undefined && message.doc !== undefined) this.keepUndo(message.doc, message.undo);
      const answered = this.answers.get(message.request);
      this.answers.delete(message.request);
      answered?.(message);
      return;
    }
    // Faces are registered whatever document they came with: the worker won't send them again.
    if (message.type === 'layout' && message.faces.length) this.onFaces(message.faces);
    this.channels.get(message.doc)?.receive(message);
  }
}

/** One document's side of the layout worker: what is opened in it, and every message about that document. One document at a time. */
export class LayoutChannel {
  private doc = 0;
  private listener: DocumentListener | null = null;
  private viewSent = { doc: -1, from: -1, to: -1 };
  /** Flow's settings and focus mode as last set here: the pane's, sent again for each document opened in it. */
  private flow: { width?: number | null; measure?: number | null; breaks?: boolean; focus?: boolean } = {};

  /** Takes the reading layer's pages for the open document (Screen Reader Mode: see `a11yPages`). */
  onA11yPages: ((pages: A11yPage[], headings: A11yHeading[] | undefined) => void) | null = null;

  constructor(protected readonly connection: LayoutConnection) {}

  /** Lets go of the open document with nothing to replace it: messages of the old one are ignored from now on. */
  close(): void {
    const before = this.doc;
    this.doc = 0;
    this.listener = null;
    this.connection.route(0, this, before);
    if (before > 0) this.connection.send({ type: 'close', doc: before });
  }

  /** Opens a document in place of this channel's (cancelling its layout); in a collaboration room if given. */
  open(source: DocumentSource, listener: DocumentListener, room?: RoomOptions, keepRoom?: boolean, version?: number, pdfPassword?: string, again?: 'changed' | 'same', theirs = false): void {
    const replaces = this.begin(listener);
    const transfer: Transferable[] = 'bytes' in source ? [source.bytes] : [];
    this.connection.send({ type: 'open', doc: this.doc, source, room, ...(keepRoom && { keepRoom }), ...(version !== undefined && { version }), replaces, ...(pdfPassword !== undefined && { pdfPassword }), ...(again && { again }), ...(theirs && { theirs }) }, transfer);
    this.sendFlow();
  }

  /** Opens a document read-only from the start (the embeddable viewer): it can be selected, searched and copied, never edited. */
  /** `pdfPassword`: a locked PDF's password, asked for by the page (ui/pdfPassword.ts). */
  openReadOnly(source: DocumentSource, listener: DocumentListener, pdfPassword?: string): void {
    const replaces = this.begin(listener);
    const transfer: Transferable[] = 'bytes' in source ? [source.bytes] : [];
    this.connection.send({ type: 'open', doc: this.doc, source, readOnly: true, replaces, ...(pdfPassword !== undefined && { pdfPassword }) }, transfer);
    this.sendFlow();
  }

  /** The pane's Flow settings, for the document just opened in it (they are each document's in the worker). */
  private sendFlow(): void {
    if (this.flow.width !== undefined || this.flow.focus !== undefined) this.connection.send({ type: 'reflow', doc: this.doc, ...this.flow });
  }

  /** A new document number for an open, routed here; the one it replaces (0: none). */
  private begin(listener: DocumentListener): number {
    const before = this.doc;
    this.doc = this.connection.takeDoc();
    this.listener = listener;
    this.connection.route(this.doc, this, before);
    return before;
  }

  /** The worker failed: said to this channel's document, if one is open. */
  workerFailed(message: string): void {
    this.listener?.error(message, true);
  }

  /** Tells the room where this user's mouse is (null: it left the document). */
  pointer(pointer: Pointer | null): void {
    this.connection.send({ type: 'pointer', doc: this.doc, pointer });
  }

  /** The open document is now in the cloud: join its multiplayer room (it had none when it opened). */
  joinRoom(room: RoomOptions): void {
    this.connection.send({ type: 'joinRoom', doc: this.doc, room });
  }

  /** Watching a document someone else holds: ask to hold it. */
  takeOver(): void {
    this.connection.send({ type: 'takeOver', doc: this.doc });
  }

  /** What there was is saved (someone takes over this document): let it go. */
  roomReleased(): void {
    this.connection.send({ type: 'roomReleased', doc: this.doc });
  }

  /** Leaves the open document's room, and goes on without: it may join again (`joinRoom`). */
  leaveRoom(): void {
    this.connection.send({ type: 'leaveRoom', doc: this.doc });
  }

  /** Nothing in the open document may be changed (a newer version of it is on its way), or it may again. */
  hold(on: boolean): void {
    this.connection.send({ type: 'hold', doc: this.doc, on });
  }

  /** The page is going away: leave the document's collaboration room. */
  leave(): void {
    if (this.doc > 0) this.connection.send({ type: 'leave', doc: this.doc });
  }

  /** Asks for the structure of these pages of the open document (and its headings), answered through `onA11yPages`. */
  a11yPages(pages: number[], headings: boolean): void {
    this.connection.send({ type: 'a11yPages', doc: this.doc, pages, headings });
  }

  /**
   * Lay pages out `width` points wide (Flow view), or at the document's own sizes (null). `measure` caps a line at that many
   * characters of body text (null: the whole width) and `breaks` draws a rule where a page break falls; left out, they stay as they were.
   * The document's own (each pane's width); before anything is opened here, what every document follows.
   */
  setReflow(width: number | null, measure?: number | null, breaks?: boolean, view?: { page: number; x: number; y: number; screen: number }): void {
    this.flow = { ...this.flow, width, ...(measure !== undefined && { measure }), ...(breaks !== undefined && { breaks }) };
    // With nothing open here (a pane showing a text file or a workbook, whose editors lay them out themselves), it is only kept for the
    // next document opened (`sendFlow`): sent unnamed, the worker would take it as every document's, and lay out another pane's
    // document at this pane's width and zoom.
    if (this.doc <= 0) return;
    this.connection.send({ type: 'reflow', doc: this.doc, width, ...(measure !== undefined && { measure }), ...(breaks !== undefined && { breaks }), ...(view && { view }) });
  }

  /** Focus mode: whether selections carry the band of the paragraph being written (`SelectionUpdate.band`). */
  setFocusBand(on: boolean): void {
    this.flow = { ...this.flow, focus: on };
    this.connection.send({ type: 'reflow', ...this.docField(), focus: on });
  }

  /** `doc` for a message that may name one: none while nothing is open here. */
  private docField(): { doc?: number } {
    return this.doc > 0 ? { doc: this.doc } : {};
  }

  command(command: WireCommand): void {
    this.connection.send({ type: 'command', doc: this.doc, command, sentAt: clock() });
  }

  /** Puts a picture in the open document at the caret. */
  insertImage(bytes: Uint8Array, ext: string, width: number, height: number, description?: string): void {
    const copy = bytes.slice().buffer;
    this.connection.send({ type: 'insertImage', doc: this.doc, bytes: copy, ext, width, height, description }, [copy]);
  }

  /** A picture's shapes are now these. */
  setShapes(shapes: Shape[], base?: Shape[]): void {
    this.connection.send({ type: 'shapes', doc: this.doc, shapes, base });
  }

  /** A drawing edited together is now this. */
  setVectorScene(scene: Scene, base?: Scene): void {
    this.connection.send({ type: 'vectorScene', doc: this.doc, scene, base });
  }

  /** Steps back over, or forward again over, the person's own changes to a drawing edited together. */
  stepVector(action: 'undo' | 'redo'): void {
    this.connection.send({ type: 'vectorStep', doc: this.doc, action });
  }

  /** Steps back over, or forward again over, the person's own changes to a picture's shapes. */
  stepShapes(action: 'undo' | 'redo'): void {
    this.connection.send({ type: 'shapesStep', doc: this.doc, action });
  }

  /** Puts a vector drawing (its SVG text and a picture of it) in the open document at the caret, or in place of the one whose SVG is part `replace`. */
  putDrawing(drawing: { svg: string; png: Uint8Array; width: number; height: number; description?: string }, replace?: string): void {
    const png = drawing.png.slice().buffer;
    this.connection.send({ type: 'putDrawing', doc: this.doc, svg: drawing.svg, png, width: drawing.width, height: drawing.height, description: drawing.description, replace }, [png]);
  }

  /** Shows the selected picture of the open document as other bytes (it was edited in the image editor). */
  replacePicture(bytes: Uint8Array, ext: string, aspect: number): void {
    const copy = bytes.slice().buffer;
    this.connection.send({ type: 'replacePicture', doc: this.doc, bytes: copy, ext, aspect }, [copy]);
  }

  /** An image part of the open document. */
  media(part: string): Promise<Uint8Array> {
    const doc = this.doc;
    return this.connection.askBytes((request) => ({ type: 'media', doc, request, part })).then((bytes) => new Uint8Array(bytes));
  }

  /** The positions of the pages in or near the view (see the `view` message): squiggles are found on these. Sent only when they change. */
  view(from: number, to: number): void {
    const sent = this.viewSent;
    if (sent.doc === this.doc && sent.from === from && sent.to === to) return;
    this.viewSent = { doc: this.doc, from, to };
    this.connection.send({ type: 'view', doc: this.doc, from, to });
  }

  /** What is under a point on a page: the address of a link (null when there is none), and whether it is a check box that a click changes. */
  linkAt(page: number, x: number, y: number): Promise<{ url: string | null; text: string; checkbox: boolean; embed: boolean }> {
    const doc = this.doc;
    return this.connection.ask(
      (request) => ({ type: 'linkAt', doc, request, page, x, y }),
      (answer) => {
        const found = answer as Extract<Answer, { type: 'linkAt' }>;
        return { url: found.url, text: found.text, checkbox: found.checkbox, embed: !!found.embed };
      },
    );
  }

  /** The text at a point on a page (the top of the view, where a book is being read): its paragraph's index among the document's, and the offset in it. */
  textAt(page: number, x: number, y: number): Promise<[number, number] | null> {
    const doc = this.doc;
    return this.connection.ask((request) => ({ type: 'textAt', doc, request, page, x, y }), (answer) => (answer as Extract<Answer, { type: 'textAt' }>).place);
  }

  /** Puts text at the end of the document, on a line of its own, with the caret after it; false if the document can't be changed (now), or not before `until` (`Date.now()`). */
  appendText(text: string, until: number): Promise<boolean> {
    const doc = this.doc;
    return this.connection.ask((request) => ({ type: 'appendText', doc, request, text, until }), (answer) => (answer as Extract<Answer, { type: 'appendText' }>).done);
  }

  /** The part of the document at the caret, as an address's part after `#` (Copy as Live Link), or null when there is none. */
  livePart(): Promise<string | null> {
    const doc = this.doc;
    return this.connection.ask((request) => ({ type: 'livePart', doc, request }), (answer) => (answer as Extract<Answer, { type: 'livePart' }>).part);
  }

  /** The open document's headings (none in tables), for the outline panel (with `places`, where each is laid out, for Flow's map); null when it has none to give (a PDF's own pages). */
  headings(places = false): Promise<A11yHeading[] | null> {
    const doc = this.doc;
    return this.connection.ask((request) => ({ type: 'headings', doc, request, ...(places && { places }) }), (answer) => (answer as Extract<Answer, { type: 'headings' }>).headings);
  }

  /** The open document's paragraphs in order (the automation API's `doc.outline()`), or null when the worker has no document of paragraphs. */
  outline(): Promise<OutlineNode[] | null> {
    const doc = this.doc;
    return this.connection.ask((request) => ({ type: 'outline', doc, request }), (answer) => (answer as Extract<Answer, { type: 'outline' }>).nodes);
  }

  /** Brings a place in the text (`textAt`'s) to the top of the view, through the layout updates' `keep`, as the pages up to it are laid out. */
  goTo(place: [number, number]): void {
    this.connection.send({ type: 'goTo', doc: this.doc, place });
  }

  /** The whole open document as a .wdoc; `lens` records a different format to edit it as when next opened. */
  save(lens?: Format): Promise<Uint8Array> {
    const doc = this.doc;
    return this.connection.askBytes((request) => ({ type: 'save', doc, request, lens })).then((bytes) => new Uint8Array(bytes));
  }

  /** `save`, and how far through the edit journal the bytes reach. */
  saveMarked(): Promise<{ bytes: Uint8Array; seq: number; undo: string | undefined }> {
    const doc = this.doc;
    return this.connection.ask(
      (request) => ({ type: 'save', doc, request }),
      (answer) => {
        const saved = answer as Extract<Answer, { type: 'saved' }>;
        if (!saved.bytes) throw new Error(saved.error ?? t('app.documentNotOpen'));
        const sent = saved.undo !== undefined ? saved.undo : this.connection.lastUndo.get(doc);
        return { bytes: new Uint8Array(saved.bytes), seq: saved.seq ?? 0, undo: sent ?? undefined };
      },
    );
  }

  /** Puts back undo steps kept with the copy just opened (see docs/undo-history.md). Send before `replayJournal`. */
  restoreUndo(undo: string): void {
    this.connection.keepUndo(this.doc, undo);
    this.connection.send({ type: 'restoreUndo', doc: this.doc, undo });
  }

  /** `save`, and how many changes the open document had had then (for a live block update made from it, `refresh`). `caughtUp`: once it has all its room has. */
  snapshot(caughtUp = false): Promise<{ bytes: Uint8Array; changes: number }> {
    const doc = this.doc;
    return this.connection.ask(
      (request) => ({ type: 'save', doc, request, ...(caughtUp && { caughtUp }) }),
      (answer) => {
        const saved = answer as Extract<Answer, { type: 'saved' }>;
        if (!saved.bytes) throw new Error(saved.error ?? t('app.documentNotOpen'));
        return { bytes: new Uint8Array(saved.bytes), changes: saved.changes ?? -1 };
      },
    );
  }

  /** Puts edits kept from before the page last went away back into the open document. They are in turn with the commands sent after this. */
  replayJournal(batches: Operation[][]): void {
    this.connection.send({ type: 'replayJournal', doc: this.doc, batches });
  }

  /**
   * The open document exported as a file of a format (lossy); the open document doesn't change. `title`: what the file is called
   * inside (a PDF's title), when the document has no title of its own: its name.
   */
  convert(to: Format, options: { title?: string; /** A PDF locked with a password as it opened, not locked again (to print). */ unlocked?: boolean } = {}): Promise<Uint8Array> {
    const doc = this.doc;
    return this.connection.askBytes((request) => ({ type: 'convert', doc, request, to, ...(options.title && { title: options.title }), ...(options.unlocked && { unlocked: true }) })).then((bytes) => new Uint8Array(bytes));
  }

  /** The open picture's own file, without the shapes drawn over it (what a fill finds its region in). */
  pictureBase(): Promise<Uint8Array> {
    const doc = this.doc;
    return this.connection.askBytes((request) => ({ type: 'pictureBase', doc, request })).then((bytes) => new Uint8Array(bytes));
  }

  /** The open picture's own file, the shapes drawn over it and this person's steps over them (kept while it is turned or resized). */
  pictureState(): Promise<PictureState> {
    const doc = this.doc;
    return this.connection.ask(
      (request) => ({ type: 'pictureState', doc, request }),
      (answer) => {
        const { bytes, shapes, history, error } = answer as Extract<Answer, { type: 'pictureState' }>;
        if (!bytes) throw new Error(error ?? t('app.documentNotOpen'));
        return { bytes: new Uint8Array(bytes), shapes, history };
      },
    );
  }

  /** Puts back the steps over the shapes of a picture opened again in place of itself (from `pictureState`). */
  restoreLayerHistory(history: ObjectHistory): void {
    this.connection.send({ type: 'restoreLayerHistory', doc: this.doc, history });
  }

  /**
   * The open document's file changed outside the app: puts its new content in as edits, keeping the text at `view` (a point on a page,
   * the top of the view) where it is. False when that can't be done: open the document again instead. 'typed' when it was edited here
   * meanwhile: those edits win and nothing was put in.
   */
  refresh(source: DocumentSource, view: { page: number; x: number; y: number } | null, changes?: number, undoable = false, quiet = false): Promise<boolean | 'typed'> {
    const doc = this.doc;
    return this.connection.ask(
      (request) => ({ type: 'refresh', doc, request, source, view, ...(changes !== undefined && { changes }), ...(undoable && { undoable }), ...(quiet && { quiet }) }),
      (answer) => {
        const refreshed = answer as Extract<Answer, { type: 'refreshed' }>;
        return refreshed.typed ? 'typed' : refreshed.ok;
      },
    );
  }

  /** Compares the open document with `source`, the version the person last saw, and shows what changed (docs/unread.md). */
  changedSince(source: DocumentSource): Promise<ReviewSummary | null> {
    const doc = this.doc;
    return this.connection.ask(
      (request) => ({ type: 'changedSince', doc, request, source }),
      (answer) => (answer as Extract<Answer, { type: 'changedSince' }>).result,
    );
  }

  /** The changes shown in the document go: the person is done with them. */
  clearSince(): void {
    this.connection.send({ type: 'clearSince', doc: this.doc });
  }

  /** Edits made for someone else (the AI chat's model) begin, or end: then what they changed is shown, as an outside change is. */
  outsideChanges(begin: boolean): void {
    this.connection.send({ type: 'outsideChanges', doc: this.doc, begin });
  }

  /** Puts the caret at the next (or previous) section of the changes shown, and shows it. */
  goToSince(backward: boolean): Promise<SectionAt | null> {
    const doc = this.doc;
    return this.connection.ask(
      (request) => ({ type: 'goToSince', doc, request, backward }),
      (answer) => (answer as Extract<Answer, { type: 'goneToSince' }>).result,
    );
  }

  /** Removed text among the changes shown is drawn where it was, struck through (else a triangle marks where it was). */
  showRemoved(on: boolean): void {
    this.connection.send({ type: 'showRemoved', doc: this.doc, on });
  }

  /** Accepts the change at the point of the last right-click menu, or every change shown (`all`). */
  acceptChange(all: boolean): void {
    this.connection.send({ type: 'acceptChange', doc: this.doc, all });
  }

  /** Rejects the change at the point of the last right-click menu, or every change shown (`all`): an edit puts it back as it was. */
  rejectChange(all: boolean): void {
    this.connection.send({ type: 'rejectChange', doc: this.doc, all });
  }

  /** A message about this channel's document (the connection routes them by number). */
  receive(message: Exclude<FromWorker, { request: number } | { type: 'embed' }>): void {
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
        this.listener.done(message.pages, message.timings, !!message.fromRoom);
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
      case 'checking':
        this.listener.checking?.(message.on);
        break;
      case 'roomGone':
        this.listener.roomGone(!!message.others);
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
      case 'giveToRoom': {
        const { doc, give } = message;
        const answer = (error?: string) => this.connection.send({ type: 'gaveToRoom', doc, give, ...(error !== undefined && { error }) });
        this.listener.giveToRoom(message.bytes).then(() => answer(), (e: unknown) => answer((e as Error).message));
        break;
      }
      case 'remoteEdit':
        this.listener.remoteEdit();
        break;
      case 'embedsHidden':
        this.listener.embedsHidden?.(message.stored);
        break;
      case 'review':
        this.listener.review?.(message.review);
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

/**
 * The page's side of the layout worker, as the app and the embeddable viewer use it: a connection, and one channel for the document
 * open (`LayoutClient` is that channel). What is the app's (the language, the formatting marks, Screen Reader Mode, spelling and the
 * thesaurus, copies of other files) is here; `channel()` gives a further channel on the same worker, for another document pane.
 */
export class LayoutClient extends LayoutChannel {
  constructor(
    /** New faces, before any page that uses them. Called for every document, stale or not. */
    onFaces: (faces: FaceDescriptor[]) => void,
    /**
     * `fontBase`: where the worker loads fonts from, when not the site's own. `startWorker`: starts the worker (given its name) in
     * place of the usual way (the embeddable viewer, whose frame may have no origin to start one from).
     */
    options: { fontBase?: string; startWorker?: (name: string) => Worker } = {},
  ) {
    super(new LayoutConnection(onFaces, options));
  }

  /** Another document's channel on the same worker (a second document pane). */
  channel(): LayoutChannel {
    return new LayoutChannel(this.connection);
  }

  /** Finds the stored document an embed (`![[Note]]`) names, as its name and bytes (set by the page, which knows what is stored). */
  get embeds(): LayoutConnection['embeds'] {
    return this.connection.embeds;
  }
  set embeds(find: LayoutConnection['embeds']) {
    this.connection.embeds = find;
  }

  /**
   * Tells the worker the page's language, so the errors and default names it makes are in it.
   * Call once the language is loaded, before opening any document.
   */
  setLocale(locale: string): void {
    this.connection.send({ type: 'locale', locale });
  }

  /** A document is being downloaded: lets the worker fetch the default fonts meanwhile. */
  warm(): void {
    this.connection.send({ type: 'warm' });
  }

  /** Stops the worker for good (the embeddable viewer was taken down). */
  terminate(): void {
    this.close();
    this.connection.terminate();
  }

  /** Show or hide formatting marks (paragraph marks, spaces, tabs) on the pages. */
  setMarks(on: boolean): void {
    this.connection.send({ type: 'marks', on });
  }

  /** Screen Reader Mode: selections carry the text around the caret, and `a11yPages` is answered. */
  setScreenReader(on: boolean): void {
    this.connection.send({ type: 'a11y', on });
  }

  /** Resolves once the worker has handled every message sent before this one (the automation API's `waitIdle`). */
  ping(): Promise<void> {
    return this.connection.ask((request) => ({ type: 'ping', request }), () => undefined);
  }

  /** The meanings of a word in the thesaurus, or null when it doesn't have the word. Rejects when the thesaurus could not be loaded (it is tried again next time). */
  thesaurus(word: string): Promise<LookUp | null> {
    return this.connection.ask(
      (request) => ({ type: 'thesaurus', request, word }),
      (answer) => {
        const found = answer as Extract<Answer, { type: 'thesaurus' }>;
        if (found.failed) throw new Error('thesaurus');
        return found.result;
      },
    );
  }

  /** What `source` holds with those edits in it, as a .wdoc, leaving the open document alone. */
  journalCopy(source: DocumentSource, batches: Operation[][]): Promise<Uint8Array> {
    return this.connection.askBytes((request) => ({ type: 'journalCopy', request, source, batches })).then((bytes) => new Uint8Array(bytes));
  }

  /** A document that is not open exported as a file of a format (a live export); the open document doesn't change. */
  exportCopy(source: DocumentSource, to: Format, guarded?: string): Promise<Uint8Array> {
    return this.connection.askBytes((request) => ({ type: 'exportCopy', request, source, to, ...(guarded !== undefined && { guarded }) })).then((bytes) => new Uint8Array(bytes));
  }

  /** A stored document (`from` in the library) without what it kept of documents that may not be shown in it, or null when it kept nothing of the kind; 'damaged' when the file can't be read. `alike`: see the message. */
  withheldCopy(source: DocumentSource, from: string, alike = false): Promise<Uint8Array | null | 'damaged'> {
    const transfer = 'bytes' in source ? [source.bytes] : [];
    return this.connection.ask(
      (request) => ({ type: 'withheldCopy', request, source, from, ...(alike && { alike }) }),
      (answer) => {
        const { bytes, error, damaged } = answer as Extract<Answer, { type: 'saved' }>;
        if (damaged) return 'damaged';
        if (error) throw new Error(error);
        return bytes && new Uint8Array(bytes);
      },
      transfer,
    );
  }

  /** Which documents are encrypted changed (`on`: any are): what is open is looked at for embeds of them. */
  guardEmbeds(on: boolean): void {
    this.connection.send({ type: 'guardEmbeds', on });
  }

  /** What is wrong in each of some lines of a plain text file, or (`at`) the problem under an offset of one of them. */
  spellText(texts: string[], sample: string, what: { spelling: boolean; grammar: boolean }, at?: { index: number; offset: number }): Promise<{ marks: TextMark[][]; issue: SpellIssue | null; loading: boolean }> {
    return this.connection.ask(
      (request) => ({ type: 'spellText', request, texts, sample, ...what, ...(at && { at }) }),
      (answer) => {
        const { marks, issue, loading } = answer as Extract<Answer, { type: 'spellText' }>;
        return { marks, issue, loading };
      },
    );
  }
}
