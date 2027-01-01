// The layout worker: owns the open document, lays it out, applies edits and streams pages
// (as transferable GPU-ready buffers) and selection geometry to the page. Everything heavy
// happens here, so the page keeps rendering and responding while a document lays out.

import { findContainer, isMathInline, paragraphLength, paragraphsIn, sha256Hex, sharedMediaHash, sharedMediaPart, paragraphText, plainText, type DocumentProperties, type Inline, type Paragraph, runPropertiesAt, StyleResolver, WordDocument, type ParagraphProperties, type RunProperties } from '@golemdocs/docx';
import { Editor, type Command } from '@golemdocs/editor';
import { wordRange } from '@golemdocs/editor/textUnits';
import {
  changeSections,
  carryChanges,
  changesFrom,
  changeAt,
  changesSince,
  diffDocuments,
  emptyChanges,
  joinChanges,
  mapChanges,
  oldParagraphs,
  rejectOps,
  REMOVED_FORMAT,
  Replica,
  ROOM_POLICY,
  withoutChanges,
  type Change,
  type ChangeSection,
  type ChangeSet,
  type ClientMessage,
  type DocumentChange,
  type HistorySnapshot,
  type Mapping,
  type OldParagraph,
  type PlacedChanges,
  type Pos,
  type Operation,
  type RunFormat,
  type Pointer,
  type SinceChanges,
  type Selection as OpSelection,
} from '@golemdocs/ops';
import { cloudRoomTransport } from '../collab/cloudRoom.ts';
import { RoomClient, type RoomHost, type RoomStart } from '../collab/roomClient.ts';
import {
  describeFace,
  encodePage,
  FALLBACK_FAMILY,
  FontSet,
  LayoutSession,
  setFormattingMarks,
  reflowDefaults,
  setReflow,
  withReflow,
  type Reflow,
  toModel,
  type EncodedPage,
  PageLayout,
  type FaceDescriptor,
  type ShownText,
} from '@golemdocs/layout';
import { exportDocument, importDocument, type Format } from '../formats/convert.ts';
import type { PdfView } from '../formats/pdfPages.ts';
import { sniffImage } from '../formats/images.ts';
import { networkMedia, type RoomMedia } from '../collab/roomMedia.ts';
import { isLayeredFormat, isPictureFormat, isVectorFormat, readRoomDocument, roomKind, writeRoomDocument } from '../formats/roomDoc.ts';
import type { VectorLayers } from './vectorLayers.ts';
import type { Scene } from '../vector/model.ts';
import { PictureLayers } from './pictureLayers.ts';
import type { Shape } from '../formats/imageDraw.ts';
import { ObjectSync, type ObjectHistory } from './objectSync.ts';
import { withSiteLinks } from '../site.ts';
import { isWdoc, NewerWdoc, readWdoc, storedExtensions, wdocLens, WDOC_VERSION, writeWdoc, type Extensions, type Wdoc } from '../formats/wdoc.ts';
import type { FormField } from '@golemdocs/pdf';
import type { PdfAnnotator } from './pdfAnnotator.ts';
import { getLocale, loadLocale, t } from '../i18n/index.ts';
import { caretContext, CONTEXT_RADIUS, headings, HeadingReader, jumpTarget, outlineNodes, pageNodes, readableText, type A11yHeading, type A11yPage, type CaretContext, type OutlineNode } from './a11y.ts';
import { headingAt, placeIndex } from '../desktop/vaultLink.ts';

/** The welcome text in the current language (`welcome/<locale>.md`), else English. Each is its own small chunk. */
const WELCOMES = import.meta.glob<string>('./welcome/*.md', { query: '?raw', import: 'default' });
/** The app's icon, inline at the start of the title (the first paragraph), level with its letters. Optional. */
async function addWelcomeIcon(document: WordDocument): Promise<void> {
  const title = document.body[0];
  if (title?.kind !== 'paragraph') return;
  try {
    const image = document.addImage(new Uint8Array(await (await fetchOk('/icon-512.png')).arrayBuffer()), 'png');
    const size = 24 * 12700; // 24 pt, in EMUs
    const drawing = { kind: 'drawing' as const, inline: true, width: size, height: size, image, name: 'Golem Docs', description: 'Golem Docs icon' };
    title.children.unshift(
      { kind: 'run', properties: { position: -6 }, content: [drawing], attrs: {} }, // lowered 3 pt: centered on the title's letters
      { kind: 'run', properties: {}, content: [{ kind: 'text', text: ' ' }], attrs: {} },
    );
    // A bigger title, to go with the icon.
    for (const run of title.children) if (run.kind === 'run') run.properties = { ...run.properties, size: 56, sizeCs: 56 };
  } catch {
    // no icon
  }
}

/**
 * The app's own texts (the welcome document, the legal pages) say which language they are written in, so that a short paragraph
 * (a heading) whose words don't show its language is checked in it, not in the English a blank document declares.
 */
function inLanguage(document: WordDocument, tag: string): void {
  const run = document.styles.defaultRunProperties;
  document.styles.defaultRunProperties = { ...run, lang: { ...run?.lang, val: tag } };
}

/** An app text in the interface language if there is one, else English, and which it is. */
async function appText(texts: Record<string, () => Promise<string>>, path: (locale: string) => string): Promise<{ text: string; language: string }> {
  const language = texts[path(getLocale())] ? getLocale() : 'en';
  return { text: await texts[path(language)](), language };
}

const welcomeText = () => appText(WELCOMES, (locale) => `./welcome/${locale}.md`);

/** The privacy policy or terms (`legal/<page>/<locale>.md`), else English. Each is its own small chunk. */
const LEGAL = import.meta.glob<string>('./legal/*/*.md', { query: '?raw', import: 'default' });
const legalText = (page: LegalPage) => appText(LEGAL, (locale) => `./legal/${page}/${locale}.md`);
import { CHANGE_MS } from '../webgl/overlayColors.ts';
import { DICTIONARY_BASE, fontBaseOf, isPdfCommand, selectionKey, type LegalPage, type DocumentSource, type FromWorker, type LayoutUpdate, type ReviewSummary, type RoomOptions, type SectionAt, type SelectionUpdate, type SpellIssue, type TextMark, type ToWorker, type WireBox, type WireCommand, type WordStats, type WireField, type WirePickedObject, type WirePickedText } from './protocol.ts';
import { fontShowcase, plainTextDocument } from './samples.ts';
import { FormatReader } from './selectionFormat.ts';
import { bookmarksOf, stylesOf } from './dialogFormats.ts';
import { builtInStyles, formatCommand, type FormatAction } from './formatting.ts';
import { AUTOCORRECT_DEFAULTS, AUTOCORRECT_KEYS, autoCorrect, enterCorrection, ordinalAt, urlAt } from './autocorrect.ts';
import { blockShortcut, inlineShortcut, lineShortcut, linkShortcut, tagShortcut, wikiLinkShortcut, type InlineShortcut, type LineContext } from './autoformat.ts';
import { FORMATS, formatAllows } from '../ui/formats.ts';
import type { Action, DocumentInfo, DocumentKind } from '../ui/actions.ts';
import { findIssues, type TextIssue } from '../spelling/check.ts';
import { countText, tableShape } from './wordCount.ts';
import { htmlToPaste } from '../formats/paste.ts';
import { readHighlightMarks } from '../formats/highlightMarks.ts';
import { resolveEmbeds, sameDrawings, withheldEmbeds, withholdEmbeds, type Embedded, type EmbedWithheld } from '../formats/embeds.ts';
import { collapseAlike, collapseDocument, placeholderBody, shownEmbeds, type ShownEmbed, type WhichEmbeds } from '../formats/embedMarks.ts';
import { bindEmbeds, nextEmbedSwap } from '../formats/embedSwap.ts';
import { deletedAround, livePartIn } from '../live/guard.ts';
import { livePartAddress } from '../live/partAddress.ts';
import { findLiveIn, liveIndexAt, unwrapLive } from '../live/liveMarks.ts';
import type { LiveTag } from '../live/liveMarks.ts';
import type { SourceLookup } from '../live/sources.ts';
import type { LiveOwner } from '../live/owner.ts';
import { sourceFromFile } from '../formats/source.ts';
import { fontFile, loadAppFonts } from '../formats/appFonts.ts';
import { withDrawingText } from '../formats/drawingText.ts';
import { annotatedPdf, lockedPdf, lockedWrittenKey, lockedWrittenPdf, openOriginal, PdfPasswordNeeded, reflow } from '../formats/pdfFile.ts';
import type { PdfLock } from '../formats/pdfUnlock.ts';
import { APP_WORDS } from '../spelling/appWords.ts';
import { affixEncoding, Dictionary, ENGLISH_SMALL_WORDS } from '../spelling/dictionary.ts';
import { loadThesaurus } from '../spelling/thesaurus.ts';
import { clock, TaskLog, type TaskTime } from './taskLog.ts';
import { commentsToMark, threadRoots } from './commentMarks.ts';
import { DICTIONARY_FILES, documentLanguage, paragraphLanguage, type SpellLanguage, type Unchecked } from '../spelling/languages.ts';

/** Milliseconds of layout between updates: small enough that the first pages show quickly. */
const SLICE_MS = 12;
/** Longest selection text kept for the clipboard. */
const CLIPBOARD_LIMIT = 4_000_000;
/** A selection longer than this is copied as plain text only (writing its HTML after every change would be slow). */
const SELECTION_HTML_LIMIT = 1_000_000;

// From the site, or from where the embeddable viewer's host serves them (the worker's name says, see `layoutWorkerName`).
const fontsReady = loadAppFonts(fontBaseOf((self as { name?: string }).name));

/** Loads the faces of the default font, which nearly every document uses, ahead of one that is still arriving. Never fails the document. */
async function warmFonts(): Promise<void> {
  try {
    const fonts = await fontsReady;
    await fonts.ensure(new Set([false, true].flatMap((bold) => [false, true].map((italic) => fonts.resolve({ font: FALLBACK_FAMILY, bold, italic }).face))));
  } catch (e) {
    console.warn('could not warm the fonts', e);
  }
}

function post(message: FromWorker, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

/** Yields to the worker's task queue, so commands and newer opens get in between slices. */
function yieldTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });
}

async function fetchOk(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response;
}

// --- Embeds ----------------------------------------------------------------------------------------
// A Markdown document that embeds a picture or a note (`![[map.png]]`, `![[Note]]`) shows them in place. What they are is stored
// on the page, not here, so each is asked for by title (the `embed` message) and read as the stored document it is.

type EmbedFile = Extract<ToWorker, { type: 'embedFile' }>;
const embedAnswers = new Map<number, (answer: Pick<EmbedFile, 'file' | 'withheld'>) => void>();
let nextEmbed = 1;
/** How long an embedded document may take to come (one in the cloud is downloaded), and a document's embeds all together. */
const EMBED_ASK_MS = 8000;
const EMBEDS_MS = 15000;

/** Asks the page for the document of a title, to be shown in `doc` (which says whether it may be). */
async function askEmbed(title: string, doc: number): Promise<EmbedFile['file']> {
  return (await askPage({ title, doc }, { file: null })).file;
}

/** Whether the document of a title may not be shown (`EmbedWithheld`) in `doc`, or in the stored one that is `from` in the library, as one that isn't encrypted. */
const embedWithheld = (where: { doc: number } | { from?: string }): EmbedWithheld => async (title, within) =>
  !!(await askPage({ title, for: 'check', ...where, ...(within !== undefined && { within }) }, null)).withheld;

/** The page has encrypted documents: what is open is looked at for those it shows, as it may not (`guardEmbeds`, `OpenDocument.hideEmbeds`). */
let guarding = false;

/** Asks the page about an embed. `late`: the answer when none comes in time (null: it is waited for). */
function askPage(ask: Omit<Extract<FromWorker, { type: 'embed' }>, 'type' | 'request'>, late: Pick<EmbedFile, 'file' | 'withheld'> | null): Promise<Pick<EmbedFile, 'file' | 'withheld'>> {
  const request = nextEmbed++;
  return new Promise((resolve) => {
    const timer = late ? setTimeout(() => finish(late), EMBED_ASK_MS) : undefined;
    const finish = (answer: Pick<EmbedFile, 'file' | 'withheld'>): void => {
      clearTimeout(timer);
      embedAnswers.delete(request);
      resolve(answer);
    };
    embedAnswers.set(request, finish);
    post({ type: 'embed', request, ...ask });
  });
}

/** The stored document a title names: a picture's bytes, or any other document read into the model. Null if there is none (or it can't be read). */
async function embedded(title: string, fonts: FontSet, doc: number): Promise<Embedded | null> {
  const file = await askEmbed(title, doc);
  if (!file) return null;
  const bytes = new Uint8Array(file.bytes);
  const picture = sniffImage(bytes);
  // A HEIC photo goes in as a JPEG (the converter is only fetched for one).
  if (picture) return { kind: 'image', bytes: picture.type === 'heic' ? (await (await import('../formats/imageCodec.ts')).toPng(file.name, bytes)).bytes : bytes };
  // A drawing (a stored one, or an SVG file): shown as its picture, with the drawing beside it to be edited there.
  if (isWdoc(bytes) || /\.svgz?$/i.test(file.name)) {
    const drawing = await (await import('../formats/vectorDoc.ts')).storedDrawing(bytes);
    if (drawing) return { kind: 'drawing', ...drawing };
  }
  const source = sourceFromFile(file.name, file.bytes);
  if (!source || source.kind === 'pdf' || source.kind === 'image') return null;
  const { document } = await load(source, fonts);
  return document ? { kind: 'document', document } : null;
}

/** A live block's source, asked of the page by title like an embed (docs/live-blocks.md): its bytes, and a drawing's picture. */
/** Who the person is, for live blocks pasted (the page's `liveOwner` command); none yet: pasted blocks are left unsigned. */
let liveOwner: LiveOwner | null = null;

const liveSource = (doc: number): SourceLookup => async (title) => {
  const { file, withheld } = await askPage({ title, doc, for: 'live' }, { file: null });
  if (withheld) return { name: '', bytes: new Uint8Array(), encrypted: true };
  if (!file) return null;
  const bytes = new Uint8Array(file.bytes);
  const drawing = /\.svgz?$/i.test(file.name) ? await (await import('../formats/vectorDoc.ts')).storedDrawing(bytes) : null;
  return { name: file.name, bytes, ...(drawing && { drawing }) };
};

/** Every change of a set, one by one. */
const everyChange = (set: ChangeSet): Change[] => [...set.added.map((added) => ({ added })), ...set.removed.map((removed) => ({ removed }))];

/**
 * Changes shown in a document that came together (since the person last looked, one change from outside, the AI chat's edits). The
 * chat's are undo steps of the document: `undoneBelow` is the undo depth below which they have been undone, and so go.
 */
interface ReviewPart {
  set: ChangeSet;
  undoneBelow?: number;
}

/** What was on screen of a document and the changes shown in it, as an outside change goes in: they are followed into what it becomes (`carryChanges`). */
interface ShownBefore {
  paragraphs: OldParagraph[];
  /** Each part's changes by the place of their paragraphs, and the undo depth it goes below (see `ReviewPart`). */
  parts: { set: PlacedChanges; undoneBelow?: number }[];
  outside: boolean;
}

/**
 * Puts the pictures and notes a Markdown document (open as `doc`) embeds in place. Whatever isn't found in time, or may not be shown in it, stays a link.
 * Someone else's (`theirs`) shows only what its own file has: from this library, the person's own documents would go to its owner.
 */
async function showEmbeds(document: WordDocument, fonts: FontSet, doc: number): Promise<void> {
  if (documents.get(doc)?.theirs) return;
  try {
    await Promise.race([resolveEmbeds(document, (title) => embedded(title, fonts, doc), embedWithheld({ doc })), new Promise<void>((resolve) => setTimeout(resolve, EMBEDS_MS))]);
  } catch (e) {
    console.error(e);
  }
}

/** The most a picture added to a shared PDF may be, as the text that carries it: one change is one message to the room. */
/**
 * How long a document being opened waits to hear from its room before it opens anyway (the room's answer is taken when it comes), unless
 * the page says otherwise (`RoomOptions.wait`).
 */
const OPEN_JOIN_MS = 500;
/** How long a document someone else is handing to its room is waited for before the copy here is shown. */
const HANDED_WAIT_MS = 15_000;
/** How long one that is edited by one person at a time (a PDF, a picture) can't be changed while its room hasn't answered: then it is edited as if it had none. */
const WATCH_CHECK_MS = 3000;
/** How long after someone else's edit an open note is looked at for what it may not show. */
const HIDE_REMOTE_MS = 200;

/** A document as read from its source: the universal document (see ../formats/wdoc.ts). */
interface Loaded {
  name: string;
  /** The flowing document; null for a PDF that hasn't been reflowed. */
  document: WordDocument | null;
  extensions: Extensions;
  /** The original PDF, when the document came from one. */
  original: Uint8Array | null;
  /** What it is edited as, and what it was first imported from. */
  lens: Format;
  origin: Format;
  /** The original PDF's pages still show the document's text. */
  pagesCurrent: boolean;
}

async function load(source: DocumentSource, fonts: FontSet): Promise<Loaded> {
  const flowing = (name: string, document: WordDocument, lens: Format = 'docx', extensions: Extensions = {}): Loaded => ({
    name,
    document,
    extensions,
    original: null,
    lens,
    origin: lens,
    pagesCurrent: false,
  });
  switch (source.kind) {
    case 'pdf':
      return { name: source.name, document: null, extensions: {}, original: new Uint8Array(source.bytes), lens: 'pdf', origin: 'pdf', pagesCurrent: true };
    // Played in the media viewer on the page (../media), never laid out.
    case 'audio':
    case 'video':
      throw new Error(`${source.name} is audio or video: it plays in the media viewer, not as a document`);
    case 'md':
    case 'odt':
    case 'rtf':
    case 'epub':
    case 'csv':
    case 'tex':
    case 'adoc':
    case 'rst':
    case 'org':
    case 'mediawiki':
    case 'eml':
    case 'ipynb':
    case 'textile':
    case 'typst':
    case 'docbook':
    case 'jats':
    case 'fb2':
    case 'opml':
    case 'tsv':
    case 'mhtml':
    case 'html':
    case 'xlsx':
    case 'pptx':
    case 'txt': {
      const { document, extensions } = await importDocument(source.kind, new Uint8Array(source.bytes));
      return flowing(source.name, document, source.kind, extensions);
    }
    case 'image': {
      const type = sniffImage(new Uint8Array(source.bytes))?.type;
      // A HEIC photo is read as a JPEG (the picture format's reader converts it).
      const lens: Format = type === 'jpeg' || type === 'webp' || type === 'gif' ? type : type === 'heic' ? 'jpeg' : 'png';
      const { document, extensions } = await importDocument(lens, new Uint8Array(source.bytes));
      // The shapes drawn over it, when it is the same picture opened again (turned, resized...) with its layers.
      return flowing(source.name, document, lens, source.shapes?.length ? { ...extensions, img: { shapes: source.shapes } } : extensions);
    }
    case 'svg': {
      const lens: Format = /\.svgz$/i.test(source.name) ? 'svgz' : 'svg';
      const { document, extensions } = await importDocument(lens, new Uint8Array(source.bytes));
      return flowing(source.name, document, lens, extensions);
    }
    case 'doc': {
      const { docToDocument } = await import('../formats/docImport.ts');
      return flowing(source.name, await docToDocument(new Uint8Array(source.bytes)));
    }
    case 'wdoc': {
      const wdoc = await readWdoc(new Uint8Array(source.bytes));
      // A CSV or TSV file kept with its layout, as a document (the viewer, printing): the file's table.
      if (wdoc.delimited) {
        const kind = wdoc.manifest.lens;
        const { document, extensions } = await importDocument(kind, wdoc.delimited);
        return flowing(source.name, document, kind, extensions);
      }
      // A PDF edited as something else, with its text unedited, is reflowed afresh: that picks up
      // annotations added on its own pages since.
      const reflowAgain = wdoc.original && wdoc.manifest.pagesCurrent && wdoc.manifest.lens !== 'pdf';
      const document = wdoc.document && !reflowAgain ? await WordDocument.read(wdoc.document) : null;
      if (document && wdoc.manifest.lens === 'md') readHighlightMarks(document);
      const extensions = await withDrawingText(document, wdoc.manifest.lens, wdoc.extensions);
      return {
        name: source.name,
        document,
        extensions,
        original: wdoc.original,
        lens: wdoc.manifest.lens,
        origin: wdoc.manifest.origin,
        pagesCurrent: wdoc.manifest.pagesCurrent,
      };
    }
    case 'docx':
      return flowing(source.name, await WordDocument.read(new Uint8Array(source.bytes)));
    case 'docx-url': {
      const bytes = await (await fetchOk(source.url)).arrayBuffer();
      // What the app stores is a .wdoc (what it is edited as goes with the document); anything else is Word.
      return isWdoc(bytes) ? load({ kind: 'wdoc', name: source.name, bytes }, fonts) : flowing(source.name, await WordDocument.read(new Uint8Array(bytes)));
    }
    case 'text-url':
      return flowing(source.name, await plainTextDocument(await (await fetchOk(source.url)).text()));
    case 'blank': {
      const blank = await WordDocument.create();
      blank.properties.created = now();
      return flowing(source.name, blank);
    }
    case 'fonts':
      return flowing('Fonts', await fontShowcase(fonts));
    case 'welcome': {
      // Written in Markdown for easy editing, then opened as an ordinary (Word) document.
      const welcome = await welcomeText();
      const { document } = await importDocument('md', new TextEncoder().encode(withSiteLinks(welcome.text, source.links ?? {})));
      inLanguage(document, welcome.language);
      await addWelcomeIcon(document);
      return flowing(t('app.welcomeName'), document, 'docx');
    }
    case 'legal': {
      const legal = await legalText(source.page);
      const { document } = await importDocument('md', new TextEncoder().encode(legal.text));
      inLanguage(document, legal.language);
      await addWelcomeIcon(document);
      return flowing(t(source.page === 'privacy' ? 'app.privacyName' : 'app.termsName'), document, 'docx');
    }
  }
}

/** Screen Reader Mode is on: selections carry the text around the caret (see a11y.ts). */
let screenReader = false;
/** Focus mode: selections carry the band of the paragraph being written (`SelectionUpdate.band`). */
let focusBand = false;

/** Commands that change the editor's settings rather than the document (they work with none open). */
const SETTINGS_COMMANDS = new Set<WireCommand['kind']>(['spellWords', 'spellIgnored', 'spellCheck', 'autoFormat', 'autoCorrect', 'liveOwner']);

/** The settings commands with no document open (see `close`): they change what the worker does for the next one, and for plain text files. */
function applySettings(wire: WireCommand): void {
  if (wire.kind === 'spellWords') void acceptSpelling(wire.words ?? []);
  else if (wire.kind === 'spellIgnored') unopenedIgnored = ignoreSpelling(wire.words, wire.rules);
  else if (wire.kind === 'spellCheck') {
    live.spelling = wire.spelling;
    live.grammar = wire.grammar;
    void acceptSpelling(wire.words ?? []);
  } else if (wire.kind === 'autoFormat') live.autoFormat = wire.on;
  else if (wire.kind === 'autoCorrect') setAutoCorrect(wire);
  else if (wire.kind === 'liveOwner') liveOwner = wire.owner;
}
/** Commands that only look: allowed on a document shown as PDF, which can't be edited. */
/** Commands that edit at the selection, refused in a live block (see `livePart`). */
const LIVE_GUARDED = new Set<string>(['insertText', 'insertParagraph', 'insertLineBreak', 'insertContent', 'pasteContent', 'pasteHtml', 'delete', 'formatText', 'formatParagraphs', 'changeCase', 'insertTable', 'tab', 'setLink', 'removeLink', 'tableEdit', 'splitCells', 'format', 'applyPainter', 'moveDrawing', 'moveDrawingToParagraph', 'replaceDrawing', 'replacePicture', 'addComment', 'addBookmark']);

const VIEW_COMMANDS = new Set<WireCommand['kind']>(['pointer', 'select', 'move', 'selectAll', 'find', 'spellNext', 'spellWords', 'spellIgnored', 'spellCheck', 'autoFormat', 'autoCorrect', 'liveOwner', 'spellAt', 'countWords', 'getProperties', 'selectWord']);

/** A book's key: the hash of its paragraphs' text, so the same book finds its reading place on every device, and its places are the same paragraphs. */
const bookKey = (paragraphs: string[]): Promise<string> => sha256Hex(new TextEncoder().encode(paragraphs.join('\n')));

/** Faces the page already has (it keeps them across documents). */
const sentFaces = new Set<string>();

interface Person {
  name: string;
  picture: string | null;
  color: number;
  selection: OpSelection | null;
  pointer: Pointer | null;
}

/** A room going from a document to the one that replaces it (the same picture or drawing, changed: see OpenDocument.handOverRoom). */
interface CarriedRoom {
  net: RoomClient;
  target: { entry: OpenDocument };
  clientId: string;
  netDoc: string | null;
}

/** A room joined, and its answer that someone else is editing the document, on their way from one opening of it to the next (see `startLate`). */
interface JoinedRoom {
  net: RoomClient;
  target: { entry: OpenDocument };
  clientId: string;
  docId: string;
  start: RoomStart;
}

/**
 * What a room is given as its document: whichever document has it now. A changed picture or drawing is opened again in place of the
 * old one, and its room goes with it rather than being left and joined again. Handing the document over waits until it has loaded.
 */
function forwardingHost(target: { entry: OpenDocument }): RoomHost {
  const host = (): RoomHost => target.entry.hostForRoom();
  // At once when it can be: what a document does to write itself out (a Markdown paragraph shown as source is read back first)
  // takes its turn with the commands, and must go ahead of the freeze the hand-over then puts on them.
  const serialize = (): Promise<Uint8Array> => (target.entry.isSetUp ? host().serialize() : target.entry.setUp.then(() => host().serialize()));
  // Every other call goes to the document that has the room now, whatever the call is (so one added to RoomHost can't be missed here).
  return new Proxy({} as RoomHost, {
    get: (_, key) => {
      if (key === 'serialize') return serialize;
      if (typeof key !== 'string' || key === 'then') return undefined; // not a promise, whatever awaits it
      return (...args: unknown[]) => (host()[key as keyof RoomHost] as ((...a: unknown[]) => unknown) | undefined)?.(...args);
    },
  });
}

class OpenDocument {
  /** What the document is edited as. As PDF it is shown but not edited. */
  format: Format = 'docx';
  /** What it was first imported from (kept in the .wdoc). */
  origin: Format = 'docx';
  /** What only one format can express (see ../formats/wdoc.ts). */
  extensions: Extensions = {};
  /** The original PDF, when the document came from one (decrypted, when it is locked: see `pdfLock`). */
  original: Uint8Array | null = null;
  /** The password the page asked for the original PDF with, when it is locked with one (in memory only). */
  pdfPassword = '';
  /** A locked original PDF: what saving it locked again needs. Everything that leaves the worker as a PDF is locked with it (see formats/pdfUnlock.ts). */
  pdfLock: PdfLock | null = null;
  /** The original PDF's pages showed the document's text when it was opened. */
  pagesCurrent = false;
  /** The text was edited since it was opened. */
  edited = false;
  /** When showing a PDF's own pages: its lazily laid-out pages. */
  pdf: { view: PdfView; bytes: Uint8Array } | null = null;
  /** Selecting a PDF's text and marking it up, when showing its own pages. */
  annotator: PdfAnnotator | null = null;
  /** A picture's layers (the shapes drawn over it), their history, and their changes shared with a room (see pictureLayers.ts). */
  layers: PictureLayers | null = null;
  layerSync: ObjectSync | null = null;
  private pictureSize = { width: 0, height: 0 };
  /** The PDF's pages laid out so far, in order. */
  private pdfPages: PageLayout[] = [];
  /** Ids for PDF pages laid out again (the first layout of page i has id i). */
  private nextPdfPageId = 0;
  /** The index of each PDF page laid out again, by its old id: the page thread may send a command naming it before it has the new layout. */
  private replacedPdfPages = new Map<number, number>();
  document: WordDocument | null = null;
  replica: Replica | null = null;
  /** The last edit told to the page (see storage/editJournal.ts). */
  journalSeq = 0;
  /** The undo history's `version` as last sent with a save (see `undoForSave`), -1 for none sent. */
  undoVersion = -1;
  /** Opened from a room's copy rather than the page's: undo steps kept with the page's copy don't fit it. */
  fromRoom = false;
  session: LayoutSession | null = null;
  editor: Editor | null = null;
  formats: FormatReader | null = null;
  /** The multiplayer server's room, for a cloud document. */
  net: RoomClient | null = null;
  private clientId = '';
  private readonly people = new Map<string, Person>();
  /** A network room the page asked to join while the document was still being set up. */
  private lateRoom: RoomOptions | null = null;
  private lastPresence = '';
  readonly controller = new AbortController();
  /** Page ids the page thread holds. */
  private readonly shown = new Set<number>();
  private pending: PageLayout[] = [];
  private overlays: { page: PageLayout; content: PageLayout }[] = [];
  private pumping = false;
  /** Scroll the caret into view with the next selection update. */
  reveal = false;
  /** Text a change made outside the app put in (see `refresh`), highlighted for a moment from `at`. */
  private changeMarks: { marks: DocumentChange[]; at: number } | null = null;
  /**
   * The changes being shown (docs/unread.md, "What changed"): since the person last looked, and those made outside the app while it was
   * open (`outside`). They follow the text through every edit (`reviewMoved`) until the person is done with them (`clearSince`).
   */
  private review: { parts: ReviewPart[]; outside: boolean } | null = null;
  /** All the parts of `review` together, while they stay as they are. */
  private reviewJoined: ChangeSet | null = null;
  /** Their rectangles and gone-text marks, packed, while the pages stay as they were laid out (`flushes`) and the set is the same. */
  private reviewPacked: { flushes: number; set: ChangeSet; rects: Float64Array; removed: Float64Array } | null = null;
  /** How many sections the page was last told of. */
  private reviewTold = -1;
  /** Removed text is drawn where it was, struck through (docs/track-changes.md), rather than marked by a triangle. */
  private showRemoved = false;
  /** Where the last right click was in the text (paragraph id and offset), for Accept and Reject Change. */
  private menuAt: Pos | null = null;
  /** Bumped each time laid-out pages are sent. */
  private flushes = 0;
  /** Where the top of the view was in the text before that change (a position, and how far below its line), kept there until it is laid out. */
  /** `screen`: how far below the top of the view it is kept, in points (none: at the top). */
  private keepView: { pos: Pos; dy: number; screen?: number } | null = null;
  /** When the last command arrived (for the latency readout). */
  private commandAt = 0;
  /** How long the last command waited to be handled, and behind what (View › Debug › Edit times). */
  waited: { ms: number; behind: TaskTime[] } | null = null;
  /** The result of the last Find or Replace All, sent with the next selection. */
  private search: SelectionUpdate['search'] | null = null;
  /** What the last Spelling and Grammar step found, sent with the next selection. */
  private spell: SelectionUpdate['spell'] | null = null;
  /** The words and rules ignored in this document (the page sends them once it is open, and after each Ignore All or Ignore Rule). */
  private ignored: Ignored = { words: new Set<string>(), rules: new Set<string>() };
  /** Check-as-you-type is waiting for the dictionary to load. */
  /** The languages whose dictionaries the squiggles are waiting for. */
  private loadingMarks = new Set<SpellLanguage>();
  /** The last Word Count's answer, sent with the next selection (null: none to give). */
  private stats: SelectionUpdate['stats'] = undefined;
  private footerStats: SelectionUpdate['footerStats'] = undefined;
  /** The document's properties, asked for by File ▸ Properties, sent with the next selection. */
  private props: DocumentProperties | undefined = undefined;
  private documentInfo: DocumentInfo | undefined = undefined;
  /** Formatting the Format Painter has picked up: the paragraph's only when a whole paragraph was copied. */
  private painter: { run: RunProperties; paragraph: ParagraphProperties | null } | null = null;

  /**
   * Settles once the document can be worked on, or never will be (it failed to open, or another was
   * opened). Messages for it can arrive while it is still loading: what needs the document waits for this.
   */
  readonly setUp: Promise<void>;
  /** `setUp` has settled. */
  isSetUp = false;
  private settleSetUp!: () => void;

  constructor(readonly doc: number) {
    this.setUp = new Promise((resolve) => {
      this.settleSetUp = () => {
        this.isSetUp = true;
        resolve();
      };
    });
    this.controller.signal.addEventListener('abort', () => this.setUpDone());
  }

  /** The document can be worked on now, or never will be: what was waiting for it goes ahead. */
  setUpDone(): void {
    this.settleSetUp();
  }

  get closed(): boolean {
    return this.controller.signal.aborted;
  }

  /** Lays the whole document out again (the pages' look changed, not the text). */
  relayout(): void {
    const session = this.session;
    if (!session || this.closed || this.format === 'pdf') return;
    session.invalidate([], { structural: true });
    void this.pump();
  }

  /** How wide Flow lays this document's pieces out with the settings as they are now (null: Flow is off, or nothing is laid out). */
  flowWidth(): number | null {
    return this.session && this.format !== 'pdf' ? this.session.flowWidth() : null;
  }

  /** Flow's settings for this document alone (its pane's), or null for those every document follows; kept until it is laid out. */
  ownFlow: Reflow | null = null;

  /** Flow's settings this document is laid out with. */
  flow(): Reflow {
    return this.ownFlow ?? reflowDefaults();
  }

  /** Gives it Flow settings of its own (null: back to those every document follows). The caller lays it out again. */
  setFlow(flow: Reflow | null): void {
    this.ownFlow = flow;
    if (this.session) this.session.reflow = flow;
  }

  /**
   * Flow's width is about to change: the text at `view` (a point of a page as laid out now) is kept `screen` points below the top
   * of the view while the document is laid out again (`keep` in the updates), so the reader's place doesn't move.
   */
  holdView(view: { page: number; x: number; y: number; screen: number }): void {
    const { editor, session, replica } = this;
    if (!editor || !session || !replica || this.closed) return;
    const page = session.displayPages.find((p) => p.id === view.page);
    const at = page && editor.hitTest(page, view.x, view.y);
    if (!at) return;
    const pos = { paragraph: replica.id(at.paragraph), offset: at.offset };
    const caret = editor.caretAt(pos);
    if (caret?.page.id === view.page) this.keepView = { pos, dy: view.y - caret.y, screen: view.screen };
  }

  /**
   * The first layout of the document has reached its end. Until then the squiggles are left out of the updates: they are found by
   * walking every page laid out so far, which after each slice of a long document is more work than laying the slice out.
   */
  private firstLayoutDone = false;

  /** Lays out until the pages are current, sending updates as it goes. */
  async pump(): Promise<void> {
    const session = this.session!;
    if (this.pumping) return;
    this.pumping = true;
    try {
      this.syncShown();
      while (session.needsLayout && !this.closed) {
        const result = await session.run({
          onPage: (page) => this.pending.push(page),
          onHeaderFooter: (page, content) => this.overlays.push({ page, content }),
          onSlice: async () => {
            this.flush();
            await yieldTask();
            taskLog.begin('layout');
          },
          sliceMs: SLICE_MS,
          signal: this.controller.signal,
          mergeOverlays: false,
        });
        if (result.completed) {
          this.firstLayoutDone = true;
          this.flush();
        }
      }
    } catch (e) {
      if (!this.closed) throw e;
    } finally {
      this.pumping = false;
    }
  }

  /** Bumped by each pumpPdf, so an earlier one still running (a page operation laid everything out again) stops. */
  private pdfPass = 0;

  /** Lays out a PDF's pages one after another, sending them as they come (first pages appear at once). */
  async pumpPdf(): Promise<number> {
    const { view } = this.pdf!;
    const pass = ++this.pdfPass;
    const start = performance.now();
    let sliceStart = start;
    for (let i = 0; i < view.pageCount && !this.closed && pass === this.pdfPass; i++) {
      let page: PageLayout;
      try {
        page = view.layoutPage(i, this.nextPdfPageId++);
      } catch (e) {
        // One unreadable page mustn't lose the rest: show it blank.
        console.error(e);
        page = new PageLayout(this.nextPdfPageId++, 612, 792, 0, i + 1);
      }
      this.pdfPages.push(page);
      this.pending.push(page);
      if (performance.now() - sliceStart > SLICE_MS) {
        this.flush();
        await yieldTask();
        taskLog.begin('layout');
        sliceStart = performance.now();
      }
    }
    if (!this.closed) this.flush();
    return performance.now() - start;
  }

  /** The index of the PDF page with this id, current or replaced by a later layout (see `replacedPdfPages`), or -1. */
  private pdfIndex(id: number): number {
    const index = this.pdfPages.findIndex((p) => p.id === id);
    return index >= 0 ? index : (this.replacedPdfPages.get(id) ?? -1);
  }

  /** Lays PDF pages out again (their annotations changed), and sends them with the selection. */
  private relayoutPdf(pages: number[]): void {
    const { view } = this.pdf!;
    for (const index of pages) {
      if (index >= this.pdfPages.length) continue; // not laid out yet: it will show the change
      const page = view.layoutPage(index, this.nextPdfPageId++);
      if (this.pdfPages[index]) this.replacedPdfPages.set(this.pdfPages[index].id, index);
      this.pdfPages[index] = page;
      this.pending.push(page);
    }
    this.flush();
  }

  /** Sends new pages, overlays and the page order. */
  private flush(): void {
    this.flushes++;
    const session = this.session;
    const transfer: Transferable[] = [];
    const faces: FaceDescriptor[] = [];
    const encode = (page: PageLayout): EncodedPage => {
      const encoded = encodePage(page);
      transfer.push(...encoded.transferables);
      for (const metrics of encoded.faces) {
        if (sentFaces.has(metrics.face.atlas)) continue;
        sentFaces.add(metrics.face.atlas);
        const face = describeFace(metrics);
        faces.push(face);
        transfer.push(face.glyphTable.buffer);
      }
      return encoded.page;
    };
    // Pages to keep on the page thread: those shown now, and kept pages a running layout
    // may still reuse.
    const display = session ? session.displayPages : this.pdfPages;
    const keep = new Set<number>();
    for (const page of display) keep.add(page.id);
    if (session) for (const page of session.pages) keep.add(page.id);

    // Pages from a superseded run may already be out of date: those aren't sent at all.
    const pages = this.pending
      .filter((page) => keep.has(page.id))
      .map((page) => {
        this.shown.add(page.id);
        return encode(page);
      });
    const overlays = this.overlays.filter(({ page }) => keep.has(page.id)).map(({ page, content }) => ({ page: page.id, content: encode(content) }));
    this.pending = [];
    this.overlays = [];
    const drop: number[] = [];
    for (const id of this.shown) {
      if (!keep.has(id)) {
        drop.push(id);
        this.shown.delete(id);
      }
    }
    const order = Int32Array.from(display, (page) => page.id);
    transfer.push(order.buffer);
    const selection = this.selection();
    if (selection) transfer.push(selection.rects.buffer, selection.commentRects.buffer, ...(selection.spellMarks ? [selection.spellMarks.buffer] : []));
    const kept = this.keptView();
    const expected = this.expectedPages(display.length);
    const update: LayoutUpdate = { faces, pages, overlays, order, drop, selection, ...(kept && { keep: kept }), ...(expected && { expected }) };
    post({ type: 'layout', doc: this.doc, ...update }, transfer);
  }

  /** While the document is first laid out, how many pages it will have (a PDF knows; a flowing document is estimated), if more than are shown. */
  private expectedPages(shown: number): number | undefined {
    const expected = this.session ? (this.firstLayoutDone ? null : this.session.estimatedPages) : (this.pdf?.view.pageCount ?? null);
    return expected !== null && expected > shown ? expected : undefined;
  }

  /** Where the text that was at the top of the view is now, on the pages being sent (old ones still showing included), until they are all laid out. */
  private keptView(): LayoutUpdate['keep'] {
    const { keepView, editor, session } = this;
    if (!keepView || !editor || !session) return undefined;
    if (!session.needsLayout) this.keepView = null;
    const caret = editor.caretAt(keepView.pos);
    return caret ? { page: caret.page.id, y: caret.y + keepView.dy, ...(keepView.screen && { screen: keepView.screen }) } : undefined;
  }

  /** The highlights over what a change made outside the app put in, while they last; then over the changes being shown, and where text is gone. */
  private changeRects(editor: Editor): SelectionUpdate['changes'] {
    const pack = (list: readonly { paragraph: string; from: number; to: number }[]) => {
      const rects = list.flatMap((m) => editor.rectsFor({ anchor: { paragraph: m.paragraph, offset: m.from }, focus: { paragraph: m.paragraph, offset: m.to } }));
      const packed = new Float64Array(rects.length * 5);
      rects.forEach((r, i) => packed.set([r.page.id, r.x, r.y, r.width, r.height], i * 5));
      return packed;
    };
    const marks = this.changeMarks;
    if (marks) {
      const age = performance.now() - marks.at;
      if (age < CHANGE_MS) return { rects: pack(marks.marks), age };
      this.changeMarks = null;
    }
    const set = this.reviewSet();
    if (!set) return undefined;
    if (this.reviewPacked?.flushes !== this.flushes || this.reviewPacked.set !== set) {
      const carets = set.removed.flatMap((r) => {
        const at = editor.caretAt(r.at);
        return at ? [at.page.id, at.x, at.y, at.height] : [];
      });
      // Removed text drawn where it was needs no mark of where it was.
      this.reviewPacked = { flushes: this.flushes, set, rects: pack(set.added), removed: Float64Array.from(this.showRemoved ? [] : carets) };
    }
    // Copies: the ones sent go to the page.
    return { rects: this.reviewPacked.rects.slice(), age: 0, still: true, removed: this.reviewPacked.removed.slice() };
  }

  /** The document changed (anyone's edit): the changes being shown move with their text, and the page hears if their sections changed. */
  reviewMoved(mapping: Mapping): void {
    const review = this.review;
    if (!review) return;
    const sizes = (set: ChangeSet) => set.added.length + set.removed.length;
    let gone = false;
    for (const part of review.parts) {
      const set = mapChanges(part.set, mapping);
      gone ||= sizes(set) !== sizes(part.set);
      part.set = set;
    }
    this.reviewJoined = null;
    // A change gone with its text, or the model's changes undone: the sections may be fewer, or none. Looked at once the edit is done,
    // since in the middle of one the editor's paragraphs (and its undo steps) are not yet the document's.
    const depth = this.editor?.undoDepth ?? 0;
    if (!gone && !review.parts.some((part) => part.undoneBelow !== undefined && depth < part.undoneBelow)) return;
    if (this.reviewSettling) return;
    this.reviewSettling = true;
    queueMicrotask(() => {
      this.reviewSettling = false;
      const { review, editor } = this;
      if (!review || !editor || this.closed) return;
      // Undo went back past the model's change: its marks go with it (Redo doesn't bring them back).
      const depth = editor.undoDepth;
      const parts = review.parts.filter((part) => part.undoneBelow === undefined || depth >= part.undoneBelow);
      if (parts.length !== review.parts.length) {
        review.parts = parts;
        this.reviewJoined = null;
        this.relayShown();
      }
      this.tellReview();
    });
  }

  /** `reviewMoved` will look at the changes shown once the edit is done. */
  private reviewSettling = false;

  /** The changes being shown, all parts together, or null for none. */
  private reviewSet(): ChangeSet | null {
    const review = this.review;
    if (!review) return null;
    this.reviewJoined ??= review.parts.reduce<ChangeSet>((all, part) => joinChanges(all, part.set), { added: [], removed: [] });
    return this.reviewJoined;
  }

  /** The changes being shown, by section, in document order. */
  private reviewSections(): ChangeSection[] {
    const { editor, replica } = this;
    const set = this.reviewSet();
    if (!editor || !replica || !set) return [];
    const order = new Map(editor.paragraphs().map((p, i) => [replica.id(p), i] as const));
    return changeSections(set, (id) => order.get(id));
  }

  /** Tells the page of the changes being shown (none: they are gone, and the note goes). */
  private tellReview(fresh = false): ReviewSummary | null {
    const review = this.review;
    const sections = review ? this.reviewSections().length : 0;
    if (review && !sections && !fresh) {
      this.review = null;
      this.reviewJoined = null;
    }
    const summary = this.review ? { sections, outside: this.review.outside, ...(fresh && { fresh }) } : null;
    if (sections === this.reviewTold && !fresh) return summary;
    this.reviewTold = summary ? sections : -1;
    post({ type: 'review', doc: this.doc, review: summary });
    return summary;
  }

  /** What is on screen and the changes shown in it, before an outside change goes in (or the document is opened again). */
  shownBefore(): ShownBefore | null {
    const { document, replica, review } = this;
    if (!document || !replica || this.closed) return null;
    const order = new Map(paragraphsIn(document.body).map((p, i) => [replica.id(p), i] as const));
    const placed = (set: ChangeSet): PlacedChanges => ({
      added: set.added.flatMap(({ paragraph, ...a }) => (order.has(paragraph) ? [{ ...a, paragraph: order.get(paragraph)! }] : [])),
      removed: set.removed.flatMap(({ at, ...r }) => (order.has(at.paragraph) ? [{ ...r, paragraph: order.get(at.paragraph)!, offset: at.offset }] : [])),
    });
    return {
      paragraphs: oldParagraphs(document.body),
      parts: (review?.parts ?? []).map((part) => ({ set: placed(part.set), ...(part.undoneBelow !== undefined && { undoneBelow: part.undoneBelow }) })),
      outside: review?.outside ?? false,
    };
  }

  /**
   * An outside change went in: the changes shown before it are on the words kept from them, and (unless `quiet`) what is new or gone
   * joins them, until the person is done with them: an agent's run of saves adds up (`undoneBelow`: see `ReviewPart`). The edits that made the change have moved the
   * changes already (`reviewMoved`), but they replace a paragraph from its first difference to its last, with whatever was shown between.
   */
  private showAfter(before: ShownBefore, quiet: boolean, undoneBelow?: number): void {
    const paragraphs = paragraphsIn(this.document!.body);
    const carried = carryChanges(before.paragraphs, before.parts.map((part) => part.set), paragraphs);
    const parts = before.parts.map((part, k) => ({ ...part, set: this.changeSetOf(carried[k]!) })).filter((part) => !emptyChanges(part.set));
    const had = this.review !== null || before.parts.length > 0;
    this.review = parts.length ? { parts, outside: before.outside } : null;
    this.reviewJoined = null;
    this.reviewPacked = null;
    if (!quiet) this.showChanges(this.changeSetOf(changesFrom(before.paragraphs, paragraphs)), true, undoneBelow);
    if (had) this.relayShown();
    this.tellReview(!quiet);
  }

  /** Opened again in place of itself, since an outside change couldn't be put in as edits: shows the changes as if it had been (`left`: from the document it replaces). */
  openedAgain(left: ShownBefore, quiet: boolean): void {
    if (!this.document || !this.replica || !this.editor || this.annotator || this.layers || this.vectorLayers || this.format === 'pdf' || isLayeredFormat(this.format)) return;
    // Undo steps are the opened document's own.
    this.showAfter({ ...left, parts: left.parts.map(({ set }) => ({ set })) }, quiet);
  }

  /** Adds changes to those being shown (none shown yet: these are); `undoneBelow`: see `ReviewPart`. */
  private showChanges(set: ChangeSet, outside: boolean, undoneBelow?: number): void {
    if (emptyChanges(set)) return;
    const part: ReviewPart = { set, ...(undoneBelow !== undefined && { undoneBelow }) };
    this.review = this.review ? { parts: [...this.review.parts, part], outside: this.review.outside || outside } : { parts: [part], outside };
    this.reviewJoined = null;
    this.reviewPacked = null;
    this.relayShown();
  }

  /** The removed text shown changed: laid out again once what is under way is done (`pump` gives the layout the new set). */
  private relayShown(): void {
    if (this.showRemoved) queueMicrotask(() => !this.closed && void this.pump());
  }

  /** `changesSince`'s answer as a change set of the open document, by paragraph id. */
  private changeSetOf(found: SinceChanges): ChangeSet {
    const replica = this.replica!;
    return {
      added: found.added.map((a) => ({ paragraph: replica.id(a.paragraph), from: a.from, to: a.to })),
      removed: found.removed.map((r) => ({ at: { paragraph: replica.id(r.paragraph), offset: r.offset }, text: r.text, ...(r.raw !== undefined && { raw: r.raw }), ...(r.block && { block: r.block }) })),
    };
  }

  /** What changed since the person last looked: `source` is the version they last saw (docs/unread.md). Null when it can't be compared. */
  async changedSince(source: DocumentSource): Promise<ReviewSummary | null> {
    // Asked for as soon as the old version is in hand, which may be before this document is.
    if (!this.isSetUp) await this.setUp;
    const { editor, document, replica } = this;
    if (this.closed || !editor || !document || !replica) return null;
    if (this.annotator || this.layers || this.vectorLayers || this.format === 'pdf' || isLayeredFormat(this.format)) return null;
    const typed = this.typedAt;
    const fonts = await fontsReady;
    const loaded = await load(source, fonts);
    if (!loaded.document || loaded.lens !== this.format) return null;
    // A note's embeds (other notes, pictures) are shown in the open one: the old one is compared as it would show, too.
    if (loaded.lens === 'md') await showEmbeds(loaded.document, fonts, this.doc);
    if (this.closed || this.editor !== editor || this.document !== document) return null;
    // Typed meanwhile: the new text can't be told from theirs.
    if (this.typedAt !== typed) return null;
    this.showChanges(this.changeSetOf(changesSince(loaded.document.body, document.body)), false);
    this.sendSelection();
    return this.tellReview() ?? { sections: 0, outside: false };
  }

  /** What was shown of the document, and its undo steps, when edits made for someone else began (`outsideChanges`). */
  private outsideFrom: { before: ShownBefore; depth: number } | null = null;

  /**
   * Edits made for someone other than the person (the AI chat's model) begin, or end: at the end, what they changed is shown with the
   * changes shown already, as a change made outside the app is (`refresh`).
   */
  outsideChanges(begin: boolean): void {
    const { document, editor } = this;
    if (!document || !editor || this.closed || this.readOnly) return;
    if (begin) {
      const before = this.shownBefore();
      this.outsideFrom = before && { before, depth: editor.undoDepth };
      return;
    }
    const from = this.outsideFrom;
    this.outsideFrom = null;
    if (!from) return;
    // They are undo steps of this document: undone, they are no longer changes to show.
    this.showAfter(from.before, false, from.depth + 1);
    this.sendSelection();
  }

  /** The person is done with the changes being shown: they go. */
  clearSince(): void {
    if (!this.review) return;
    this.review = null;
    this.reviewJoined = null;
    this.reviewPacked = null;
    this.reviewTold = -1;
    this.relayShown();
    this.sendSelection();
  }

  /**
   * Puts the caret at the start of the next section of the changes being shown after it (or the one before, `backward`), going round at
   * the end, and shows it: the way through the changes from the keyboard, read out by a screen reader. Answers what is in it.
   */
  goToSince(backward: boolean): SectionAt | null {
    const { editor, replica } = this;
    if (!editor || !replica || this.closed) return null;
    const sections = this.reviewSections();
    if (!sections.length) return null;
    const paragraphs = editor.paragraphs();
    const order = new Map(paragraphs.map((p, i) => [replica.id(p), i] as const));
    const at = (pos: Pos) => order.get(pos.paragraph) ?? -1;
    const before = (a: Pos, b: Pos) => at(a) < at(b) || (at(a) === at(b) && a.offset < b.offset);
    const { anchor, focus } = editor.selectionIds;
    const caret = before(anchor, focus) ? anchor : focus;
    let index = -1;
    if (backward) sections.forEach((s, i) => before(s.start, caret) && (index = i));
    else index = sections.findIndex((s) => before(caret, s.start));
    if (index < 0) index = backward ? sections.length - 1 : 0;
    const section = sections[index]!;
    editor.setSelectionIds({ anchor: section.start, focus: section.start });
    this.reveal = true;
    this.sendSelection();
    const textOf = (paragraph: string, from: number, to: number) => {
      const p = replica.paragraph(paragraph);
      return p ? paragraphText(p).slice(from, to).replace(/\uFFFC/g, ' ').trim() : '';
    };
    const brief = (text: string) => (text.length > 300 ? `${text.slice(0, 300)}…` : text);
    return {
      index,
      count: sections.length,
      added: brief(section.added.map((a) => textOf(a.paragraph, a.from, a.to)).filter(Boolean).join(' … ')),
      removed: brief(section.removed.map((r) => r.text.replace(/\n/g, ' ')).join(' … ')),
    };
  }

  /** Removed text drawn where it was, struck through, or marked by a triangle (docs/track-changes.md). */
  setShowRemoved(on: boolean): void {
    if (this.showRemoved === on) return;
    this.showRemoved = on;
    this.reviewPacked = null;
    void this.pump();
    this.sendSelection();
  }

  /** Gives the layout the removed text to draw where it was (none, while it is not shown or there are no changes). */
  private syncShown(): void {
    const { session, replica } = this;
    if (!session || !replica) return;
    const shown = new Map<Paragraph, ShownText[]>();
    const set = this.showRemoved ? this.reviewSet() : null;
    for (const passage of set?.removed ?? []) {
      const paragraph = replica.paragraph(passage.at.paragraph);
      if (!paragraph) continue;
      const length = paragraphLength(paragraph);
      const lines = passage.text.split('\n');
      const block = passage.block;
      const offset = block ? (block.after ? length : 0) : Math.min(passage.at.offset, length);
      const text = block ? (block.after ? `\n${lines.join('\n')}` : `${lines.join('\n')}\n`) : (passage.raw ?? lines.join(' '));
      const properties = { ...(runPropertiesAt(paragraph, offset) ?? {}), ...REMOVED_FORMAT, underline: undefined, highlight: undefined, shading: undefined };
      const list = shown.get(paragraph) ?? [];
      list.push({ offset, text, properties });
      shown.set(paragraph, list);
    }
    session.setShownText(shown);
  }

  /** The change under the point the menu was asked for, if the document can be edited. */
  private menuChange(): Change | null {
    const set = this.reviewSet();
    if (!set || !this.menuAt || this.readOnly || this.annotator || !FORMATS[this.format as DocumentKind]?.editable) return null;
    return changeAt(set, this.menuAt);
  }

  /** Drops changes from those being shown (each part), and tells the page if their sections changed. */
  private dropChanges(changes: readonly Change[]): void {
    const review = this.review;
    if (!review) return;
    for (const part of review.parts) part.set = withoutChanges(part.set, changes);
    this.reviewJoined = null;
    this.reviewPacked = null;
    this.tellReview();
  }

  /** Accepts the change at the menu's point (or every change, `all`): it is no longer shown. */
  acceptChange(all: boolean): void {
    const set = this.reviewSet();
    if (!set) return;
    const changes = all ? everyChange(set) : [this.menuChange()].filter((c): c is Change => !!c);
    if (!changes.length) return;
    this.dropChanges(changes);
    void this.pump();
    this.sendSelection();
  }

  /**
   * Rejects the change at the menu's point (or every change, `all`): one edit undoes it, new text deleted and removed text put back
   * (`rejectOps`). It is dropped from the changes shown first, so the text put back is not then shown as new.
   */
  rejectChange(all: boolean): void {
    const { editor, replica } = this;
    const set = this.reviewSet();
    if (!editor || !replica || !set || this.readOnly || this.annotator || this.closed || !FORMATS[this.format as DocumentKind]?.editable) return;
    const changes = all ? everyChange(set) : [this.menuChange()].filter((c): c is Change => !!c);
    if (!changes.length) return;
    // Only what is still in the document: a change on a paragraph gone since can't be undone here.
    const present = changes.filter((c) => replica.paragraph('added' in c ? c.added.paragraph : c.removed.at.paragraph));
    const order = new Map(editor.paragraphs().map((p, i) => [p, i] as const));
    const paragraph = (id: string) => replica.paragraph(id)!;
    const ops = rejectOps(
      present,
      {
        length: (id) => paragraphLength(paragraph(id)),
        text: (id) => paragraphText(paragraph(id)),
        properties: (id) => paragraph(id).properties,
        runProperties: (id, offset) => runPropertiesAt(paragraph(id), offset) ?? {},
        before: (id) => {
          const p = paragraph(id);
          const container = findContainer(editor.doc.body, p);
          const previous = container?.[container.indexOf(p) - 1];
          return previous?.kind === 'paragraph' ? replica.id(previous) : null;
        },
        order: (id) => order.get(paragraph(id)) ?? -1,
      },
      () => replica.newId(),
    );
    this.dropChanges(changes);
    if (ops.length) {
      editor.applyOps(ops);
      this.edited = true;
    }
    void this.pump();
    this.sendSelection();
  }

  sendSelection(): void {
    const selection = this.selection();
    if (selection) post({ type: 'selection', doc: this.doc, ...selection }, [selection.rects.buffer, selection.commentRects.buffer, ...(selection.spellMarks ? [selection.spellMarks.buffer] : [])]);
  }

  private selection(): SelectionUpdate | undefined {
    if (this.annotator && !this.closed) return this.pdfSelection(this.annotator);
    const editor = this.editor;
    if (!editor || this.closed) return undefined;
    const g = editor.geometry();
    const caret = (c: typeof g.caret) => (c ? { page: c.page.id, x: c.x, y: c.y, height: c.height } : null);
    const rects = new Float64Array(g.rects.length * 5);
    g.rects.forEach((r, i) => rects.set([r.page.id, r.x, r.y, r.width, r.height], i * 5));
    const remote: SelectionUpdate['remote'] = [];
    for (const person of this.people.values()) {
      const at = person.selection && editor.caretAt(person.selection.focus);
      if (at) remote.push({ page: at.page.id, x: at.x, y: at.y, height: at.height, color: person.color, name: person.name });
    }
    const remoteRects: SelectionUpdate['remoteRects'] = [];
    for (const person of this.people.values()) {
      const list = person.selection ? editor.rectsFor(person.selection) : [];
      if (list.length) remoteRects.push({ color: person.color, rects: list.flatMap((r) => [r.page.id, r.x, r.y, r.width, r.height]) });
    }
    const commented = editor.comments();
    const activeComment = editor.activeComment();
    // A resolved thread's text is no longer marked (as in Word), unless the caret is in it.
    const marked = commentsToMark(commented, activeComment);
    const commentRects = new Float64Array(marked.reduce((n, c) => n + c.rects.length, 0) * 5);
    const commentThreads: string[] = [];
    const rootOf = threadRoots(commented);
    let k = 0;
    for (const c of marked)
      for (const r of c.rects) {
        commentRects.set([r.page.id, r.x, r.y, r.width, r.height], 5 * k++);
        commentThreads.push(rootOf(c).id);
      }
    const spellStart = performance.now();
    const spellMarks = this.spellMarks(editor);
    const spellMs = performance.now() - spellStart;
    const update: SelectionUpdate = {
      caret: caret(g.caret),
      rects,
      comments: commented.map((c) => ({ id: c.id, author: c.author, initials: c.initials, date: c.date, parentId: c.parentId, resolved: c.resolved, text: c.text, page: c.rects[0]?.page.id ?? null, y: c.rects[0]?.y ?? 0, ...(c.rects[0] && { x: c.rects[0].x, width: c.rects[0].width, height: c.rects[0].height }) })),
      activeComment,
      commentRects,
      commentThreads,
      changes: this.changeRects(editor),
      spellMarks,
      focus: caret(g.focus),
      at: editor.selectionIndex(),
      reveal: this.reveal,
      text: editor.selectedText(CLIPBOARD_LIMIT),
      selected: !editor.collapsed,
      format: this.formats!.read(...editor.ordered(), editor.paragraphs(), editor.pending),
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      workerMs: this.commandAt ? performance.now() - this.commandAt : 0,
      ...(this.commandAt && { spellMs }),
      ...(this.commandAt && this.waited && { waited: this.waited }),
      ...(this.commandAt && { postedAt: clock() }),
      remote,
      search: this.search ?? undefined,
      remoteRects,
      painting: this.painter !== null,
      link: editor.selectedLink(),
      live: this.liveAtCaret(editor),
      math: editor.selectedMath(),
      picture: this.selectedPicture(editor),
      inTable: editor.inTable(),
      columns: editor.sectionColumns(),
      page: editor.sectionPage(),
      spell: this.spell ?? undefined,
      stats: this.stats,
      footerStats: this.footerStats,
      docProperties: this.props,
      documentInfo: this.documentInfo,
      ...(screenReader && { context: this.caretContext(editor), mistake: this.caretMistake(editor) }),
      ...(this.jumpMissed && { jumpMissed: this.jumpMissed }),
      ...(this.placeMissed && { placeMissed: true as const }),
      ...(this.heading !== undefined && { heading: this.heading }),
      ...(focusBand && { band: this.paragraphBand(editor) }),
    };
    this.search = null;
    this.jumpMissed = undefined;
    this.placeMissed = false;
    this.heading = undefined;
    this.spell = null;
    this.stats = undefined;
    this.footerStats = undefined;
    this.props = undefined;
    this.documentInfo = undefined;
    this.reveal = false;
    this.commandAt = 0;
    this.waited = null;
    this.sendPresence();
    this.scheduleSelectionHtml(editor, update);
    return update;
  }

  /** Focus mode: where the paragraph the selection ends in lies, on each page it has lines on (empty outside the body). */
  private paragraphBand(editor: Editor): NonNullable<SelectionUpdate['band']> {
    const session = this.session;
    if (!session || !editor.selectionIndex()) return [];
    const bands = new Map<number, { page: number; top: number; bottom: number }>();
    for (const { page, line } of session.linesOf(editor.selection.focus.paragraph)) {
      const band = bands.get(page.id);
      if (!band) bands.set(page.id, { page: page.id, top: line.y, bottom: line.y + line.height });
      else {
        band.top = Math.min(band.top, line.y);
        band.bottom = Math.max(band.bottom, line.y + line.height);
      }
    }
    return [...bands.values()];
  }

  /**
   * The document's headings for the outline panel, or null when the open document has none to give (a PDF's pages). With `places`,
   * each says where its first line is laid out (Flow's map writes them there); one not laid out yet has none.
   */
  headingsForPanel(places = false): A11yHeading[] | null {
    const { editor, session } = this;
    if (this.annotator || !editor || !this.document || this.closed) return null;
    const list = this.headingList();
    if (!places || !session) return list;
    const paragraphs = editor.paragraphs();
    return list.map((heading) => {
      const paragraph = paragraphs[heading.paragraph];
      const page = paragraph && session.pageOf(paragraph);
      const line = page?.lines.find((l) => l.paragraph === paragraph);
      if (page && line) return { ...heading, page: page.id, y: line.y };
      const found = paragraph && session.linesOf(paragraph)[0];
      return found ? { ...heading, page: found.page.id, y: found.line.y } : heading;
    });
  }

  /** The text around the caret for the hidden textarea (Screen Reader Mode). */
  private caretContext(editor: Editor): CaretContext | null {
    if (editor.selectedPicture()) return null;
    const at = editor.selectionIndex();
    if (at) return caretContext(editor.paragraphs(), at.anchor, at.focus);
    // In a header, footer or text box: the paragraph the caret is in.
    const { anchor, focus } = editor.selection;
    if (anchor.paragraph !== focus.paragraph) return caretContext([focus.paragraph], [0, focus.offset], [0, focus.offset]);
    return caretContext([focus.paragraph], [0, anchor.offset], [0, focus.offset]);
  }

  /** The mistake a collapsed caret is in or at the end of (Screen Reader Mode), from the check-as-you-type results. */
  private caretMistake(editor: Editor): SelectionUpdate['mistake'] {
    const at = editor.selectionIndex();
    if (!at || !editor.collapsed || editor.selectedPicture()) return null;
    const [index, offset] = at.focus;
    const paragraph = editor.paragraphs()[index];
    if (!paragraph) return null;
    useIgnored(this.ignored);
    const issue = issuesOf(paragraph, documentLanguageOf(editor), () => undefined).find((i) => i.start <= offset && offset <= i.end);
    return issue ? { kind: issue.kind, text: issue.text, paragraph: index, start: issue.start } : null;
  }

  private headingReader: HeadingReader | null = null;
  private jumpMissed: SelectionUpdate['jumpMissed'];
  private placeMissed = false;
  private heading: string | null | undefined = undefined;

  /** The document's headings (none in tables), with the reader kept for the next time. */
  private headingList(): ReturnType<typeof headings> {
    const { editor, document } = this;
    if (!editor || !document) return [];
    if (this.headingReader?.doc !== document) this.headingReader = new HeadingReader(document);
    return headings(editor.paragraphs(), this.headingReader, (p) => editor.paragraphInTable(p));
  }

  /** A link into the note: the caret goes to the start of the paragraph it names, or the page hears none was found. */
  private goToPlace(text: string | undefined, wanted: readonly string[] | undefined): void | Promise<void> {
    const { editor } = this;
    if (!editor || !this.document || this.closed || this.annotator) return;
    const shown = text ? editor.paragraphs().map((p) => readableText(p).text) : [];
    const target = placeIndex(shown, wanted?.length ? this.headingList() : [], { text, headings: wanted });
    if (target < 0) {
      this.placeMissed = true;
      return this.sendSelection();
    }
    return this.runCommand({ kind: 'select', paragraph: target, from: 0, to: 0 });
  }

  /** The heading the caret is under, for Copy Link to Note. */
  private readHeading(): string | null {
    const at = this.editor?.selectionIndex();
    if (!at || this.annotator) return null;
    return headingAt(this.headingList(), Math.min(at.anchor[0], at.focus[0]));
  }

  /** Next / Previous Heading or Table: the caret goes to the start of it, or the page hears there is none. */
  private jump(to: 'heading' | 'table', backward: boolean): void | Promise<void> {
    const { editor, document } = this;
    if (!editor || !document || this.closed || this.annotator) return;
    if (this.headingReader?.doc !== document) this.headingReader = new HeadingReader(document);
    const reader = this.headingReader;
    const paragraphs = editor.paragraphs();
    const at = editor.selectionIndex();
    const from = at ? (backward ? Math.min(at.anchor[0], at.focus[0]) : Math.max(at.anchor[0], at.focus[0])) : backward ? paragraphs.length : -1;
    const target = jumpTarget(
      paragraphs.length,
      from,
      to,
      backward,
      (i) => reader.level(paragraphs[i]) > 0 && !editor.paragraphInTable(paragraphs[i]),
      (i) => (editor.paragraphInTable(paragraphs[i]) ? (editor.replica.engine.index.locate(paragraphs[i])?.table ?? null) : null),
    );
    if (target < 0) {
      this.jumpMissed = to;
      return this.sendSelection();
    }
    return this.runCommand({ kind: 'select', paragraph: target, from: 0, to: 0 });
  }

  /** The body's paragraphs in order, for the automation API (null: no document of paragraphs is open). */
  outline(): OutlineNode[] | null {
    const { editor, document, annotator } = this;
    if (annotator || !editor || !document || this.closed) return null;
    if (this.headingReader?.doc !== document) this.headingReader = new HeadingReader(document);
    return outlineNodes(editor, this.headingReader);
  }

  /** The reading layer's pages (those of `ids` still shown), and the document's headings when asked for (Screen Reader Mode). */
  a11yPages(ids: number[], withHeadings: boolean): void {
    const { editor, session, document, annotator } = this;
    // A PDF shown as its own pages: each page's lines of text.
    if (annotator && !this.closed) {
      const pages: A11yPage[] = [];
      this.pdfPages.forEach((page, i) => {
        if (!ids.includes(page.id)) return;
        const nodes = annotator.pageLines(i).map((l): A11yPage['nodes'][number] => ({ kind: 'paragraph', parts: [{ text: l.text }], x: l.x, y: l.y, width: Math.max(l.width, 1), height: Math.max(l.height, 1), paragraph: -1, offset: 0 }));
        pages.push({ id: page.id, number: i + 1, nodes });
      });
      post({ type: 'a11yPages', doc: this.doc, pages, ...(withHeadings && { headings: [] }) });
      return;
    }
    if (!editor || !session || !document || this.closed) {
      post({ type: 'a11yPages', doc: this.doc, pages: [] });
      return;
    }
    if (this.headingReader?.doc !== document) this.headingReader = new HeadingReader(document);
    const reader = this.headingReader;
    const wanted = new Set(ids);
    const pages: A11yPage[] = [];
    for (const page of session.displayPages) if (wanted.has(page.id)) pages.push({ id: page.id, number: page.number, nodes: pageNodes(page, editor, reader) });
    const list = withHeadings ? headings(editor.paragraphs(), reader, (p) => editor.paragraphInTable(p)) : undefined;
    post({ type: 'a11yPages', doc: this.doc, pages, ...(list && { headings: list }) });
  }

  private selectionHtmlTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Once the selection has settled, sends it as HTML so a copy carries bold, italics and the rest (the writer loads only now).
   * An equation selected alone is sent too: its HTML is all a copy of it has.
   */
  private scheduleSelectionHtml(editor: Editor, update: SelectionUpdate): void {
    clearTimeout(this.selectionHtmlTimer);
    const { text } = update;
    if (!update.selected || text.length > SELECTION_HTML_LIMIT) return;
    // A picture alone is copied as a picture (copyPicture), never as HTML: none is made for it, which would carry it whole.
    if (!text && !editor.selectedMath()) return;
    const key = selectionKey(update);
    this.selectionHtmlTimer = setTimeout(async () => {
      taskLog.begin('selection as HTML');
      const { document } = this;
      if (!document || this.closed || this.editor !== editor) return;
      const body = editor.selectedFragments();
      if (body.length === 0 || selectionKey({ text: editor.selectedText(CLIPBOARD_LIMIT), at: editor.selectionIndex() }) !== key) return;
      try {
        const { documentToHtml } = await import('../formats/html.ts');
        const scratch = Object.assign(Object.create(Object.getPrototypeOf(document)), document, { body }) as WordDocument;
        if (!this.closed && this.editor === editor) post({ type: 'selectionHtml', doc: this.doc, text: key, html: documentToHtml(scratch, undefined, { inlineIndents: true }) });
      } catch {
        // The copy carries plain text only.
      }
    }, 120);
  }

  /** The picture the selection is exactly, for the frame the page draws around it. */
  private selectedPicture(editor: Editor): SelectionUpdate['picture'] {
    const picture = editor.selectedPicture();
    if (!picture || !picture.drawing.image) return null;
    const { item } = picture;
    const [start] = editor.ordered();
    return { page: picture.page.id, at: { paragraph: editor.paragraphs().indexOf(start.paragraph), offset: start.offset }, x: item.x, y: item.y, width: item.width, height: item.height, floating: !picture.drawing.inline, part: picture.drawing.image, ...(picture.drawing.svg && { svg: picture.drawing.svg }), ...(picture.drawing.description && { description: picture.drawing.description }) };
  }

  /** A PDF's selected text, all selected, for the hidden textarea (Screen Reader Mode). */
  private pdfContext(annotator: PdfAnnotator): CaretContext | null {
    const text = annotator.selectedText(2 * CONTEXT_RADIUS);
    return text ? { text, anchor: 0, focus: text.length } : null;
  }

  private pdfSelection(annotator: PdfAnnotator): SelectionUpdate {
    const rects = annotator.rects();
    const packed = new Float64Array(rects.length * 5);
    rects.forEach((r, i) => packed.set([this.pdfPages[r.page]?.id ?? -1, r.x, r.y, r.width, r.height], i * 5));
    const first = rects[0];
    const fontNotice = annotator.fontNotice();
    const update: SelectionUpdate = {
      caret: null,
      rects: packed,
      comments: [],
      activeComment: null,
      commentRects: new Float64Array(0),
      remoteRects: [],
      focus: first && this.pdfPages[first.page] ? { page: this.pdfPages[first.page].id, x: first.x, y: first.y, height: first.height } : null,
      reveal: this.reveal,
      text: annotator.selectedText(CLIPBOARD_LIMIT),
      ...(screenReader && { context: this.pdfContext(annotator) }),
      format: {},
      canUndo: annotator.canUndo,
      canRedo: annotator.canRedo,
      workerMs: this.commandAt ? performance.now() - this.commandAt : 0,
      remote: [],
      stats: this.stats,
      footerStats: this.footerStats,
      docProperties: this.props,
      documentInfo: this.documentInfo,
      search: this.search ?? undefined,
      fields: annotator.fields.map((f) => this.wireField(f)).filter((f) => f !== null),
      pdfText: this.wirePicked(annotator),
      pdfObject: this.wireObject(annotator),
      ...(annotator.selectedNote !== null && { pdfNote: annotator.selectedNote }),
      ...(fontNotice.length > 0 && { pdfFontNotice: fontNotice }),
      ...(annotator.partialNotice() && { pdfNotice: 'partialRedaction' as const }),
      ...(this.heading !== undefined && { heading: this.heading }),
    };
    this.heading = undefined;
    this.search = null;
    this.reveal = false;
    this.commandAt = 0;
    return update;
  }

  /** The text being edited in place, as the page sees it (if its page has been laid out). */
  private wirePicked(annotator: PdfAnnotator): WirePickedText | null {
    const picked = annotator.picked;
    const page = picked && this.pdfPages[picked.page];
    if (!picked || !page) return null;
    const { view } = this.pdf!;
    const [ax, ay] = view.toPage(picked.page, picked.box[0], picked.box[1]);
    const [bx, by] = view.toPage(picked.page, picked.box[2], picked.box[3]);
    const [, baseline] = view.toPage(picked.page, picked.box[0], picked.baseline);
    return {
      pageId: page.id,
      id: picked.id,
      added: picked.runs === null,
      text: picked.text,
      box: { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) },
      baseline,
      style: picked.style,
      ...(annotator.liveOf(picked.id) && { live: annotator.liveOf(picked.id)! }),
    };
  }

  /** The selected picture or shape, as the page sees it (if its page has been laid out). */
  private wireObject(annotator: PdfAnnotator): WirePickedObject | null {
    const o = annotator.pickedObject;
    const page = o && this.pdfPages[o.page];
    if (!o || !page) return null;
    const hex = (c: readonly number[] | null) => (c ? `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}` : null);
    return {
      pageId: page.id,
      id: o.editId ?? o.target ?? '',
      kind: o.kind,
      box: this.pageBox(o.page, o.box),
      ...(o.shape && { shape: { shape: o.shape.shape, stroke: hex(o.shape.stroke), fill: hex(o.shape.fill), width: o.shape.width } }),
    };
  }

  /** A box in a page's user space as page coordinates. */
  private pageBox(page: number, box: readonly number[]): WireBox {
    const { view } = this.pdf!;
    const [ax, ay] = view.toPage(page, box[0], box[1]);
    const [bx, by] = view.toPage(page, box[2], box[3]);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
  }

  /** A box in page coordinates as user space [x0 y0 x1 y1]. */
  private userBox(page: number, box: WireBox): [number, number, number, number] {
    const { view } = this.pdf!;
    const [ax, ay] = view.toUser(page, box.x, box.y);
    const [bx, by] = view.toUser(page, box.x + box.width, box.y + box.height);
    return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  }

  /** A form field as the page sees it, if its page has been laid out. */
  private wireField(field: FormField): WireField | null {
    const page = this.pdfPages[field.page];
    if (!page) return null;
    const { view } = this.pdf!;
    const [ax, ay] = view.toPage(field.page, field.rect[0], field.rect[1]);
    const [bx, by] = view.toPage(field.page, field.rect[2], field.rect[3]);
    return { ...field, pageId: page.id, box: { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) } };
  }

  /** A field from the page: its box back in the page's user space (unless it didn't move). */
  private fieldFromWire(wire: WireField, before: Map<string, FormField>): FormField {
    const { pageId, box, ...field } = wire;
    const page = this.pdfIndex(pageId);
    if (page >= 0) field.page = page;
    const was = before.get(field.id);
    const wasBox = was && was.page === field.page ? this.wireField(was)?.box : undefined;
    const same = wasBox && Math.abs(wasBox.x - box.x) < 0.01 && Math.abs(wasBox.y - box.y) < 0.01 && Math.abs(wasBox.width - box.width) < 0.01 && Math.abs(wasBox.height - box.height) < 0.01;
    if (same && was) return { ...field, rect: was.rect };
    const { view } = this.pdf!;
    const [ax, ay] = view.toUser(field.page, box.x, box.y);
    const [bx, by] = view.toUser(field.page, box.x + box.width, box.y + box.height);
    return { ...field, rect: [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)] };
  }

  /** Commands on a PDF shown as its own pages: selecting text, and marking it up. */
  private pdfCommand(annotator: PdfAnnotator, wire: WireCommand): void {
    // Someone who may only look (a viewer, cut off from the room, or watching while someone else holds it) can select and copy, nothing more.
    if (this.readOnly && wire.kind !== 'pointer' && wire.kind !== 'selectAll' && wire.kind !== 'find') return this.refusedWatching();
    this.commandAt = performance.now();
    this.reveal = false;
    let changed: number[] = [];
    switch (wire.kind) {
      case 'pointer': {
        const index = this.pdfIndex(wire.page);
        if (index < 0) break;
        // Something added to the page is picked by clicking it (Fill In mode: its text isn't for editing); anywhere else this is selecting text.
        if (!wire.extend) {
          const added = annotator.pickAdded(index, wire.x, wire.y);
          if (added.picked) {
            void this.afterPick(annotator, added.pages);
            return;
          }
          changed = annotator.deselect();
        }
        annotator.pointer(index, wire.x, wire.y, wire.extend ?? false, wire.unit ?? 'character');
        break;
      }
      case 'selectAll':
        annotator.selectPage();
        break;
      case 'find': {
        const found = annotator.find({ text: wire.text, caseSensitive: wire.matchCase ?? false, wholeWord: wire.wholeWord ?? false, regex: wire.regex ?? false }, wire.backward ?? false);
        this.search = { found };
        this.reveal = found;
        break;
      }
      case 'annotate': {
        const page = annotator.annotate(wire.annotation, { color: wire.color, text: wire.text });
        if (page !== null) changed = [page];
        break;
      }
      case 'delete': {
        if (annotator.pickedObject) {
          changed = annotator.deleteObject();
          break;
        }
        if (annotator.picked && !annotator.picked.runs) {
          changed = annotator.deleteText();
          break;
        }
        const page = annotator.deleteSelected();
        if (page !== null) changed = [page];
        break;
      }
      case 'setFields': {
        const before = new Map(annotator.fields.map((f) => [f.id, f]));
        annotator.setFields(
          wire.fields.map((f) => this.fieldFromWire(f, before)),
          wire.merge,
        );
        break;
      }
      case 'pdfPick': {
        const index = this.pdfIndex(wire.page);
        if (index < 0) break;
        // Characters added to the text may need faces that stand in for the file's fonts: load them first.
        void this.pickText(annotator, index, wire.x, wire.y);
        return;
      }
      case 'pdfText': {
        const live = annotator.pickedLive();
        if (live) this.notice(t('live.readOnly', { source: live }));
        else changed = annotator.setPickedText(wire.text);
        break;
      }
      case 'pdfPutDown':
        changed = annotator.deselect();
        break;
      case 'pdfStyle':
        // The font file the new look needs is fetched first: setting text in it is not asynchronous.
        void this.styleText(annotator, wire);
        return;
      case 'pdfMoveText': {
        const at = annotator.picked;
        if (!at) break;
        const { view } = this.pdf!;
        const [ax, ay] = view.toUser(at.page, 0, 0);
        const [bx, by] = view.toUser(at.page, wire.dx, wire.dy);
        changed = annotator.moveText(bx - ax, by - ay);
        break;
      }
      case 'pdfMove': {
        const o = annotator.pickedObject;
        if (o) changed = annotator.moveObject(this.userBox(o.page, wire.box));
        break;
      }
      case 'pdfShape': {
        const stroke = wire.stroke === undefined ? undefined : wire.stroke === null ? null : parseHex(wire.stroke);
        const fill = wire.fill === undefined ? undefined : wire.fill === null ? null : parseHex(wire.fill);
        changed = annotator.setShapeStyle({ ...(stroke !== undefined && { stroke }), ...(fill !== undefined && { fill }), ...(wire.width !== undefined && { width: wire.width }) });
        break;
      }
      case 'pdfAddShape': {
        const index = this.pdfIndex(wire.page);
        if (index < 0) break;
        if (wire.shape === 'redact') {
          changed = annotator.addRedaction(index, this.userBox(index, wire.box));
          break;
        }
        const white = wire.shape === 'whiteout';
        const shape = wire.shape === 'whiteout' ? 'rect' : wire.shape;
        const mark = shape === 'check' || shape === 'cross';
        const look = white ? { stroke: null, fill: [1, 1, 1] as [number, number, number], width: 0 } : { stroke: [0, 0, 0] as [number, number, number], fill: null, width: mark ? 2 : 1.5 };
        changed = annotator.addShape(index, shape, this.userBox(index, wire.box), { ...look, flip: shape === 'line' && this.rises(index, wire.box, wire.flip ?? false) });
        break;
      }
      case 'pdfAddImage': {
        const index = this.pdfIndex(wire.page);
        if (index >= 0) changed = annotator.addImage(index, this.userBox(index, wire.box), wire.data, wire.live);
        break;
      }
      case 'pdfAddText': {
        const index = this.pdfIndex(wire.page);
        if (index < 0) break;
        const { view } = this.pdf!;
        const [ux, uy] = view.toUser(index, wire.x, wire.y);
        changed = annotator.addTextBox(index, ux, uy, wire.text, wire.live);
        break;
      }
      case 'pdfPageOp':
        void this.pdfPageOp(annotator, wire);
        return;
      case 'undo':
        changed = annotator.undo();
        if (annotator.reopen) return void this.reopenPdf(annotator);
        break;
      case 'redo':
        changed = annotator.redo();
        if (annotator.reopen) return void this.reopenPdf(annotator);
        break;
      default:
        return;
    }
    if (changed.length) this.relayoutPdf(changed);
    else this.sendSelection();
  }

  /**
   * Whether a line in a box on the page (from its top left to its bottom right, or from its bottom left to its top right if
   * `rising`) runs from the top left to the bottom right of the box in user space, which is what a shape's `flip` says.
   */
  private rises(page: number, box: WireBox, rising: boolean): boolean {
    const { view } = this.pdf!;
    const [sx, sy] = view.toUser(page, box.x, rising ? box.y + box.height : box.y);
    const [ex, ey] = view.toUser(page, box.x + box.width, rising ? box.y : box.y + box.height);
    return (ex - sx) * (ey - sy) < 0;
  }

  private async styleText(annotator: PdfAnnotator, wire: Extract<WireCommand, { kind: 'pdfStyle' }>): Promise<void> {
    const picked = annotator.picked;
    if (!picked || !this.pdf) return;
    const family = wire.font ?? picked.style.family;
    await this.pdf.view.loadFont(family, wire.bold ?? picked.style.bold, wire.italic ?? picked.style.italic);
    if (this.closed || annotator.picked !== picked) return;
    const color = wire.color ? parseHex(wire.color) : undefined;
    const changed = annotator.setTextStyle({ font: wire.font, bold: wire.bold, italic: wire.italic, size: wire.size, ...(color && { color }) });
    if (changed.length) this.relayoutPdf([...new Set(changed)]);
    else this.sendSelection();
  }

  /** Lays every page of the PDF out again (its pages changed), and sends them. */
  private async relayoutAllPdf(): Promise<void> {
    this.pdfPages = [];
    // The pages may have moved: an old id no longer says where its page is.
    this.replacedPdfPages.clear();
    this.pending = [];
    await this.pumpPdf();
    if (!this.closed) this.sendSelection();
  }

  /**
   * Deletes, turns, moves, copies or adds a page. The change is made to a new file, with the edits, markup and fields
   * as they are now written into it; the old one stays in the history, so undo can go back to it.
   */
  private async pdfPageOp(annotator: PdfAnnotator, wire: Extract<WireCommand, { kind: 'pdfPageOp' }>): Promise<void> {
    const index = this.pdfIndex(wire.page);
    const original = this.original;
    if (index < 0 || !original || !this.pdf) return;
    try {
      const { PdfDocument, openPdfView } = await import('../formats/handlers/pdf.ts');
      const doc = PdfDocument.load(await annotatedPdf(original, currentExtensions(this), async () => editFontsFor(await fontsReady)));
      const page = doc.pages[index];
      switch (wire.op) {
        case 'delete':
          if (doc.pageCount < 2) return;
          doc.removePage(index);
          break;
        case 'rotateLeft':
        case 'rotateRight':
          page.rotation = page.rotation + (wire.op === 'rotateRight' ? 90 : -90);
          break;
        case 'moveUp':
          if (index === 0) return;
          doc.movePage(index, index - 1);
          break;
        case 'moveDown':
          if (index >= doc.pageCount - 1) return;
          doc.movePage(index, index + 1);
          break;
        case 'move':
          if (!Number.isInteger(wire.to) || wire.to < 0 || wire.to >= doc.pageCount || wire.to === index) return;
          doc.movePage(index, wire.to);
          break;
        case 'duplicate':
          doc.copyPages(doc, [index], index + 1);
          break;
        case 'insert': {
          const [x0, y0, x1, y1] = page.mediaBox;
          doc.addPage([x1 - x0, y1 - y0], index + 1);
          break;
        }
      }
      const bytes = await doc.save();
      const fonts = await fontsReady;
      const view = await openPdfView(bytes, fonts, { editFonts: await editFontsFor(fonts) });
      if (this.closed || this.original !== original) return;
      annotator.replaceView(view, bytes);
      this.original = bytes;
      this.pdf = { view, bytes };
      this.edited = true;
      await this.relayoutAllPdf();
    } catch (e) {
      console.error(e);
      post({ type: 'error', doc: this.doc, message: (e as Error).message });
    }
  }

  /** Undo or redo went across a page operation: opens the file that came before (or after) it, with its layers. */
  private async reopenPdf(annotator: PdfAnnotator): Promise<void> {
    const back = annotator.reopen;
    if (!back || !this.pdf) return;
    try {
      const { openPdfView } = await import('../formats/handlers/pdf.ts');
      const { annotations, fields, edits } = back.layers;
      const fonts = await fontsReady;
      const view = await openPdfView(back.original, fonts, { annotations, fields, edits, editFonts: await editFontsFor(fonts) });
      if (this.closed) return;
      annotator.attach(view, back.original, back.layers);
      this.original = back.original;
      this.pdf = { view, bytes: back.original };
      this.edited = true;
      await this.relayoutAllPdf();
    } catch (e) {
      console.error(e);
      post({ type: 'error', doc: this.doc, message: (e as Error).message });
    }
  }

  /** After something added was picked: the faces its text may need are loaded, then the pages are laid out again. */
  private async afterPick(annotator: PdfAnnotator, pages: number[]): Promise<void> {
    const picked = annotator.picked;
    if (picked) await this.pdf!.view.ensureFonts(picked.style.serif, picked.style.mono);
    if (this.closed) return;
    const changed = [...new Set([...pages, ...(picked ? [picked.page] : [])])];
    if (changed.length) this.relayoutPdf(changed);
    else this.sendSelection();
  }

  private async pickText(annotator: PdfAnnotator, index: number, x: number, y: number): Promise<void> {
    const before = annotator.picked;
    let changed = annotator.pickText(index, x, y);
    const picked = annotator.picked;
    if (picked && picked !== before) {
      await this.pdf!.view.ensureFonts(picked.style.serif, picked.style.mono);
      if (this.closed || annotator.picked !== picked) return;
      changed = [...changed, picked.page];
    }
    if (changed.length) this.relayoutPdf([...new Set(changed)]);
    else this.sendSelection();
  }

  // --- Collaboration ---------------------------------------------------------------------

  /** The cloud document whose room this is in, for its pictures. */
  private netDoc: string | null = null;

  /** Joins a room asked for while the document was being set up. */
  ready(): void {
    this.setUpDone();
    this.postRoomState();
    const late = this.lateRoom;
    this.lateRoom = null;
    if (late) void this.joinLate(late);
  }

  private sendPresence(): void {
    if (!this.net || !this.editor) return;
    const selection = this.editor.selectionIds;
    const key = JSON.stringify(selection);
    if (key === this.lastPresence) return;
    this.lastPresence = key;
    this.net.presence(selection);
  }

  /** Leaves the document's room (`pageGone`: the page is going away, and may be back in a moment). */
  leave(pageGone = false): void {
    this.net?.leave(pageGone);
    this.joined?.net.leave(pageGone);
  }

  /**
   * Joins the room for a document that was already open (a new one once uploaded, or a saved one
   * shown before it was known who is signed in). When someone else is editing, the room's document
   * would replace this one: if nothing was typed here the page reopens it from the room; otherwise
   * it carries on unshared and is merged as a separate copy later.
   */
  async joinLate(room: RoomOptions): Promise<void> {
    if (this.net) return;
    // Still being set up (the page heard who is signed in first): joined once it is, as the page
    // asks only once.
    if (this.format === 'pdf' ? !this.annotator : isPictureFormat(this.format) ? !this.layerSync : !this.replica || !this.editor) {
      this.lateRoom = room;
      return;
    }
    const client = this.replica?.clientId ?? crypto.randomUUID().slice(0, 8);
    const start = await this.joinNetwork(room, client);
    if (start) this.startLate(start);
  }

  /** The room answered once the document was already open (see joinLate and joinWithin). */
  private startLate(start: RoomStart): void {
    if (this.closed || !this.net) return;
    if (start.kind === 'own') return this.net.ready(start);
    // Others are editing it: the page opens it again from the room's copy, which takes this answer as it is (`takeJoined`) rather than
    // asking the room again. What was typed here meanwhile is put into that by the page, so nothing more may be typed into this one.
    this.joined = { net: this.net, target: this.roomTarget!, clientId: this.clientId, docId: this.netDoc!, start };
    this.net = null;
    this.roomTarget = null;
    post({ type: 'roomReplace', doc: this.doc });
  }

  /** The room's answer that came once the document was open, kept for the same document opened again in place of this one. */
  private joined: JoinedRoom | null = null;

  /** Gives that answer to the document that opens in place of this one, if it is for the same room. */
  handOverJoined(room: RoomOptions | undefined): JoinedRoom | null {
    const joined = this.joined;
    if (!joined || joined.docId !== room?.docId) return null;
    this.joined = null;
    return joined;
  }

  /** Goes on from an answer another document of the same room was given. */
  takeJoined(joined: JoinedRoom): RoomStart {
    this.net = joined.net;
    this.roomTarget = joined.target;
    joined.target.entry = this;
    this.clientId = joined.clientId;
    this.netDoc = joined.docId;
    return joined.start;
  }

  /**
   * Joins as a document opens, but waits only `ms` for the room to answer: a room that is slow to answer doesn't keep the document
   * from opening. It then opens as it is, and the room's answer is taken when it comes (as for a late join). A room that has answered
   * and is handing the document over from someone else already in it is waited for: that is the document to open.
   */
  async joinWithin(room: RoomOptions, clientId: string, ms: number): Promise<RoomStart | null> {
    const joining = this.joinNetwork(room, clientId);
    const asked = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), ms)));
    const first = await Promise.race([joining, late]);
    clearTimeout(timer);
    if (first !== 'late') return first;
    if (this.joining?.answered) {
      // (It may be long on its way, a big document over a slow connection: then this one is shown, and the room's put in its place.)
      clearTimeout(timer);
      const shown = await Promise.race([joining, new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), HANDED_WAIT_MS)))]);
      clearTimeout(timer);
      if (shown !== 'late') return shown;
    }
    // Someone else may hold it: shown, but not changed until that is known (or for as long as it would have waited to be shown).
    let checked: ReturnType<typeof setTimeout> | undefined;
    if (ROOM_POLICY[roomKind(this.format)] === 'watch') {
      this.setChecking(true);
      checked = setTimeout(() => this.setChecking(false), Math.max(0, WATCH_CHECK_MS - (performance.now() - asked)));
    }
    void joining.then(async (start) => {
      await this.setUp;
      if (start) this.startLate(start);
      clearTimeout(checked);
      this.setChecking(false);
    });
    return null;
  }

  /** The room being joined (until it says where the document comes from). */
  private joining: RoomClient | null = null;

  /** The room of the document this one replaces (the same picture or drawing, changed), handed over rather than left and joined again. */
  private roomTarget: { entry: OpenDocument } | null = null;

  /** Gives up this document's room to the one that replaces it (see takeRoom). Only alone, and not while handing the document to the room. */
  handOverRoom(): CarriedRoom | null {
    const net = this.net;
    const target = this.roomTarget;
    if (!net || !target || net.state.mode !== 'solo' || net.handingOver) return null;
    this.net = null;
    this.roomTarget = null;
    return { net, target, clientId: this.clientId, netDoc: this.netDoc };
  }

  /** Takes over the room of the document this one replaces: from now on the room speaks to this one. */
  takeRoom(carried: CarriedRoom): void {
    this.net = carried.net;
    this.roomTarget = carried.target;
    carried.target.entry = this;
    this.clientId = carried.clientId;
    this.netDoc = carried.netDoc;
  }

  /** What the room needs from this document, for what it is. */
  hostForRoom(): RoomHost {
    const kind = roomKind(this.format);
    return ROOM_POLICY[kind] === 'watch' ? this.watchRoomHost() : kind === 'nodes' ? this.drawingRoomHost() : this.roomHost();
  }

  // --- The multiplayer server ---------------------------------------------------------

  /** Others are editing this document with this person now. Alone in a cloud document (the room only tells who else is here) a picture's bytes are in the file, and go with it to whoever joins later; once shared they are not in the changes the room passes on. */
  private get shared(): boolean {
    return this.net !== null && this.net.state.mode !== 'solo';
  }

  /** A drawing's SVG is the part beside its picture in the document, and the extension keeps the same text for saving as SVG: after changes from others, the extension is made to match. */
  drawingChanged(): void {
    if ((this.format !== 'svg' && this.format !== 'svgz') || !this.document) return;
    const document = this.document;
    void import('../formats/vectorDoc.ts').then(async ({ svgOfDocument }) => {
      const text = await svgOfDocument(document).catch(() => null);
      if (text !== null && this.document === document) this.extensions = { ...this.extensions, svg: { ...this.extensions.svg, source: text } };
    });
  }

  /** Opened read-only (the embeddable viewer): it can be looked at, selected, searched and copied, never changed. */
  viewOnly = false;
  /** Someone else's, shared with the person: it takes nothing from their library (`showEmbeds`). */
  theirs = false;

  /** The page has a newer version of it on its way (the `hold` message): nothing is changed until that is in. */
  held = false;

  /** Whether someone else holds it isn't known yet (see joinWithin). */
  private checking = false;

  private setChecking(on: boolean): void {
    if (this.checking === on || (on && this.closed)) return;
    this.checking = on;
    if (!this.closed) post({ type: 'checking', doc: this.doc, on });
    if (!on) void this.hideEmbeds();
  }

  /** Viewers, anyone whose connection to the room is gone, and anyone watching while someone else holds the document can look but not edit; a book is read, never edited. */
  get readOnly(): boolean {
    return this.viewOnly || this.held || this.checking || this.joined !== null || this.book || (this.net !== null && (!this.net.canEdit || this.net.watching || this.net.catchingUp));
  }

  /** A book (an EPUB): read as it is, never edited or written back (Convert To makes something to edit). */
  get book(): boolean {
    return this.format === 'epub';
  }

  /** The text at a point of a page (the top of the view: where a book is being read), as its paragraph's index among the document's and an offset in it. */
  textAt(pageId: number, x: number, y: number): [number, number] | null {
    const { editor, session } = this;
    if (!editor || !session || this.closed) return null;
    const page = session.displayPages.find((p) => p.id === pageId);
    const at = page && editor.hitTest(page, x, y);
    if (!at) return null;
    const index = editor.paragraphs().indexOf(at.paragraph);
    return index < 0 ? null : [index, at.offset];
  }

  /** Brings a place in the text (`textAt`'s) to the top of the view, and keeps it there while the pages before it are laid out (a book opened where it was left). */
  goTo(place: [number, number]): void {
    if (!this.isSetUp) return this.later(() => this.setUp.then(() => this.goTo(place)));
    const { editor, session, replica } = this;
    if (!editor || !session || !replica || this.closed) return;
    const paragraphs = editor.paragraphs();
    const paragraph = paragraphs[Math.min(place[0], paragraphs.length - 1)];
    if (!paragraph) return;
    // An offset past the paragraph's end (a different edition of the book) is its end: see the editor's `position`.
    this.keepView = { pos: { paragraph: replica.id(paragraph), offset: place[1] }, dy: 0 };
    this.flush();
  }

  private postPointers(): void {
    const pointers = [];
    for (const person of this.people.values()) if (person.pointer) pointers.push({ ...person.pointer, color: person.color, name: person.name, picture: person.picture });
    post({ type: 'pointers', doc: this.doc, pointers });
  }

  /** This user's mouse, for the other people in the room. */
  sendPointer(pointer: Pointer | null): void {
    this.net?.pointer(pointer);
  }

  private postRoomState(): void {
    const net = this.net;
    if (!net) return;
    const { mode, role, people, holder, watching, catchingUp, left } = net.state;
    post({ type: 'roomState', doc: this.doc, mode, role, people: people.map(({ client, name, picture, color }) => ({ name, picture, color, me: client === this.clientId })), unconfirmed: role === 'viewer' ? 0 : this.replica?.sync?.unconfirmed ?? this.layerSync?.unconfirmed ?? 0, holder: holder && { name: holder.name, mine: holder.mine }, watching, catchingUp, liveUpdater: people.find((p) => p.owner)?.client === this.clientId, ...(left !== undefined && { left }) });
  }

  /**
   * Joins the multiplayer server's room for this cloud document. Returns where the document comes
   * from, or null when there is no room to join (signed out, offline, no access, local-only server):
   * the document is then edited as a plain one and saved as usual.
   */
  async joinNetwork(room: RoomOptions, clientId: string): Promise<RoomStart | null> {
    this.clientId = clientId;
    const docId = room.docId;
    this.netDoc = docId;
    const target = { entry: this as OpenDocument };
    const net = new RoomClient({
      client: clientId,
      name: room.user,
      color: room.color,
      kind: roomKind(this.format),
      host: forwardingHost(target),
      ...cloudRoomTransport(docId),
      // By the page, which knows the account's version this goes on from: one saved since isn't written over unseen.
      upload: (bytes) => target.entry.giveToRoom(bytes),
    });
    this.joining = net;
    try {
      const start = await net.join();
      if (this.closed || this.joining !== net) {
        // Another document was opened while joining, or this one left (it is a conflicted copy now, say): nobody is left to use this room.
        net.leave();
        return null;
      }
      this.net = net;
      this.roomTarget = target;
      return start;
    } catch (error) {
      console.warn('no multiplayer room:', (error as Error).message);
      net.leave();
      // The page asks again later (once the document is next saved to the account).
      if (!this.closed && this.joining === net) post({ type: 'roomGone', doc: this.doc });
      return null;
    }
  }

  /** What the page was asked to put in the account for the room, until it has answered. */
  private giving = new Map<number, (error?: string) => void>();
  private gives = 0;

  private giveToRoom(bytes: Uint8Array): Promise<void> {
    const give = ++this.gives;
    return new Promise((resolve, reject) => {
      this.giving.set(give, (error) => (error === undefined ? resolve() : reject(new Error(error))));
      post({ type: 'giveToRoom', doc: this.doc, give, bytes });
    });
  }

  gaveToRoom(give: number, error?: string): void {
    this.giving.get(give)?.(error);
    this.giving.delete(give);
  }

  /** Leaves the room and stays open without one: it may join again (see joinLate). */
  leaveRoom(): void {
    this.joining?.leave();
    this.joining = null;
    this.lateRoom = null;
    this.net?.leave();
    this.net = null;
    this.roomTarget = null;
    this.people.clear();
    this.postPointers();
  }

  /** The room can't be reached and we were alone in it: the document is edited and saved as if it had no room, until the page joins again. */
  lostRoom(others = false): void {
    this.leaveRoom();
    if (!this.closed) post({ type: 'roomGone', doc: this.doc, others });
  }

  /** The original PDF as it is kept: locked again with its password when it came locked. */
  async storedOriginal(): Promise<Uint8Array | null> {
    return this.original && lockedPdf(this.original, this.pdfLock, true);
  }

  /** The last written-in copy of a PDF locked with a password, and what it was made from (`lockedWrittenKey`): made again only when that changes. */
  private lockedWrittenCache: { from: string; bytes: Uint8Array | null } | null = null;

  /**
   * The original PDF as it is kept (`storedOriginal`) and, for one locked with a password, the copy with its markup written in and
   * locked again, for what has no password to write it in with (the vault, a download from the library: `storedPdfFile`). Null when
   * there is nothing to write in, or writing it failed (they then get the locked original as it is).
   */
  async storedPdf(extensions: Extensions): Promise<{ original: Uint8Array | null; lockedWritten: Wdoc['lockedWritten'] }> {
    const plain = this.original;
    const lock = this.pdfLock;
    const original = await this.storedOriginal();
    if (!plain || !original || !lock || lock.password === '') return { original, lockedWritten: null };
    const from = await lockedWrittenKey(original, extensions);
    if (this.lockedWrittenCache?.from !== from) {
      const bytes = await lockedWrittenPdf(plain, lock, extensions, async () => editFontsFor(await fontsReady)).catch((e: unknown) => {
        console.error(e);
        return null;
      });
      this.lockedWrittenCache = { from, bytes };
    }
    const bytes = this.lockedWrittenCache.bytes;
    return { original, lockedWritten: bytes && { bytes, from } };
  }

  /**
   * A loaded document's original PDF made ready to open: decrypted with the password the page asked for when it is locked (the empty
   * one for a PDF locked by its owner only), and its lock kept for saving.
   */
  async unlock(loaded: Loaded): Promise<void> {
    if (!loaded.original) return;
    let opened: Awaited<ReturnType<typeof openOriginal>>;
    try {
      opened = await openOriginal(loaded.original, this.pdfPassword);
    } catch (e) {
      throw e instanceof PdfPasswordNeeded ? new Error(t('dialogs.pdfPassword.cancelled', { name: loaded.name })) : e;
    }
    loaded.original = opened.plain;
    this.pdfLock = opened.lock;
  }

  /** The whole document as a .wdoc, as it is now (what is saved, and what a PDF's room starts from: the file with the lists of what is on its pages). */
  async wdocBytes(): Promise<Uint8Array> {
    const extensions = currentExtensions(this);
    return writeWdoc({
      manifest: { version: WDOC_VERSION, lens: this.format, origin: this.origin, pagesCurrent: this.pagesCurrent && !this.edited },
      document: this.document ? await this.document.write() : null,
      ...(await this.storedPdf(extensions)),
      extensions: await storedExtensions(this.document, extensions),
    });
  }

  /** A drawing being edited together: its nodes as objects (changed through `layerSync`), and how to write it as SVG. */
  vectorLayers: VectorLayers | null = null;
  private svgText: ((scene: Scene) => string) | null = null;

  private vectorSetup: Promise<void> | null = null;

  /**
   * A drawing is edited together from now on: its nodes become objects, from what the room has, else from the drawing, and the page
   * is given them (named as the room names them). Alone, a drawing is never made objects of: only once someone else is here (it is
   * handed to the room, or opened from the room's copy).
   */
  ensureVector(): Promise<void> {
    this.vectorSetup ??= (async () => {
      const [{ VectorLayers }, { readSvg }, { writeSvg }] = await Promise.all([import('./vectorLayers.ts'), import('../vector/svgRead.ts'), import('../vector/svgWrite.ts')]);
      this.svgText = writeSvg;
      const vec = this.extensions.vec;
      this.vectorLayers = vec ? new VectorLayers(vec) : new VectorLayers(readSvg(this.extensions.svg?.source ?? ''));
      this.layerSync = new ObjectSync(this.vectorLayers, this.clientId);
      this.keepVector();
      this.postVector(true);
    })();
    return this.vectorSetup;
  }

  /** The drawing's objects are saved with the document, and the SVG that exports and conversions are made from follows them. */
  private keepVector(): void {
    const layers = this.vectorLayers;
    if (!layers || !this.svgText) return;
    this.extensions = { ...this.extensions, vec: layers.extension, svg: { ...this.extensions.svg, source: this.svgText(layers.scene) } };
  }

  /** Tells the page the drawing as it stands (null: it has not changed) and whether the person's changes can be stepped back over. */
  postVector(withScene: boolean): void {
    if (!this.vectorLayers) return;
    post({ type: 'vectorScene', doc: this.doc, scene: withScene ? this.vectorLayers.scene : null, canUndo: this.layerSync?.canUndo ?? false, canRedo: this.layerSync?.canRedo ?? false });
  }

  /** The person changed the drawing from `base` to `scene`: what others changed meanwhile is kept, and the page is given the result. */
  setVectorScene(scene: Scene, base?: Scene): void {
    if (!this.vectorLayers || !this.layerSync || this.readOnly) return this.postVector(true);
    let merged = false;
    const layers = this.vectorLayers;
    const change = base && layers.change(base, scene);
    if (change) merged = this.layerSync.localFrom(change.from, change.to, () => layers.set(scene));
    else {
      this.vectorLayers.set(scene);
      this.layerSync.local();
    }
    this.edited = true;
    this.keepVector();
    this.postVector(merged);
  }

  /** Undo or redo of the person's own changes to the drawing. */
  stepVector(action: 'undo' | 'redo'): void {
    if (!this.layerSync || this.readOnly) return;
    if (action === 'undo') this.layerSync.undo();
    else this.layerSync.redo();
    this.edited = true;
    this.keepVector();
    this.postVector(true);
  }

  /** A picture opened: its layers are the shapes kept with it, and the page is told them. */
  async setupLayers(client: string): Promise<void> {
    this.layers = new PictureLayers(this.extensions.img?.shapes);
    this.layerSync = new ObjectSync(this.layers, client);
    this.keepLayers();
    const picture = this.document ? await (await import('../formats/imageDoc.ts')).firstPicture(this.document).catch(() => null) : null;
    if (picture) this.pictureSize = { width: picture.image.width, height: picture.image.height };
  }

  /** The layers are saved with the picture. */
  private keepLayers(): void {
    const shapes = [...(this.layers?.shapes ?? [])];
    const { img: _old, ...rest } = this.extensions;
    this.extensions = shapes.length ? { ...rest, img: { shapes } } : rest;
  }

  /** Tells the page the picture's shapes and whether they can be stepped back over. */
  postShapes(): void {
    const sync = this.layerSync;
    post({ type: 'shapes', doc: this.doc, shapes: [...(this.layers?.shapes ?? [])], ...this.pictureSize, canUndo: sync?.canUndo ?? false, canRedo: sync?.canRedo ?? false });
  }

  /** The person drew, erased or moved something, changing the shapes from `base` to these: what others changed meanwhile is kept. */
  setShapes(shapes: Shape[], base?: Shape[]): void {
    if (!this.layers || !this.layerSync || this.readOnly) return this.postShapes();
    const layers = this.layers;
    // Shapes without ids (none from this page, but a list given whole) can't be told apart from new ones: those replace the list.
    if (base?.every((s) => s.id)) this.layerSync.localFrom(PictureLayers.objectsOf(base), PictureLayers.objectsOf(shapes), () => layers.set(shapes));
    else {
      this.layers.set(shapes);
      this.layerSync.local();
    }
    this.edited = true;
    this.keepLayers();
    this.postShapes();
  }

  /** Undo or redo of the person's own changes to the shapes. */
  stepShapes(action: 'undo' | 'redo'): void {
    if (!this.layerSync || this.readOnly) return;
    if (action === 'undo') this.layerSync.undo();
    else this.layerSync.redo();
    this.edited = true;
    this.keepLayers();
    this.postShapes();
  }

  /** The picture was opened again in place of itself (turned, resized, or an undo of that): this person's steps from then are put back. */
  restoreLayerHistory(history: ObjectHistory): void {
    if (!this.isSetUp) return this.later(() => this.setUp.then(() => this.restoreLayerHistory(history)));
    if (!this.layers || !this.layerSync || this.readOnly) return;
    this.layerSync.restoreHistory(history);
    this.postShapes();
  }

  /** The picture's own file (without the shapes), its shapes, and this person's steps over them. */
  pictureState(): { shapes: Shape[]; history: ObjectHistory | null } {
    return { shapes: [...(this.layers?.shapes ?? [])], history: this.layerSync?.history() ?? null };
  }

  /** Changes to a drawing's nodes from the room. */
  private receiveLayers(message: Parameters<ObjectSync['receive']>[0]): void {
    const sync = this.layerSync;
    if (!sync) return;
    const got = sync.receive(message);
    if (got.length === 0) return;
    this.edited = true;
    post({ type: 'remoteEdit', doc: this.doc });
    this.keepVector();
    this.postVector(true);
  }

  /** What every room host does the same: commands wait for a hand-over, and the other people's carets and pointers are kept and shown. `selections`: the carets are in text, so they are kept and mapped too. */
  private presenceHost(selections: boolean): Pick<RoomHost, 'freeze' | 'people' | 'pointers' | 'lost'> {
    return {
      lost: (others) => this.lostRoom(others),
      // Commands made while the document is being handed over wait for the handover.
      freeze: (until) => this.later(() => until.then(() => {}, () => {})),
      people: (list) => {
        this.people.clear();
        for (const p of list) if (p.client !== this.clientId) this.people.set(p.client, { name: p.name, picture: p.picture, color: p.color, selection: selections ? p.selection : null, pointer: p.pointer });
        this.postPointers();
        if (selections) this.sendSelection();
      },
      pointers: (list) => {
        for (const p of list) {
          const person = this.people.get(p.client);
          if (person) person.pointer = p.pointer;
        }
        this.postPointers();
      },
    };
  }

  /**
   * What the room of a document of lists of objects (a picture's shapes, a drawing's nodes, a PDF's markup) needs from it: its changes
   * go out through an `ObjectSync`, and others' come in through it. `sync` finds the ObjectSync now (a PDF's is made when it connects).
   */
  private objectsRoomHost(o: { sync(): ObjectSync | null; connect(send: (message: ClientMessage) => void, version: number): void; disconnect(): void; receive(message: Parameters<ObjectSync['receive']>[0]): void }): RoomHost {
    return {
      ...this.presenceHost(false),
      serialize: () => this.wdocBytes(),
      connect: o.connect,
      disconnect: o.disconnect,
      receive: o.receive,
      sync: () => {
        const sync = o.sync();
        return sync?.connected ? { version: sync.version, unconfirmed: sync.unconfirmed } : null;
      },
      resubmit: () => o.sync()?.resubmit(),
      changed: () => this.postRoomState(),
    };
  }

  /**
   * A drawing's room: its changes to the nodes go out through `layerSync`. A drawing has none until it is edited together: it is made
   * when the drawing is handed to the room, or (for someone who can't edit, so hands nothing over) when the room connects, and what
   * the room sends meanwhile waits for it.
   */
  private drawingRoomHost(): RoomHost {
    const host = this.objectsRoomHost({
      sync: () => this.layerSync,
      connect: (send, version) => void this.ensureVector().then(() => this.layerSync?.connect(send, version)),
      disconnect: () => this.layerSync?.disconnect(),
      receive: (message) => void this.ensureVector().then(() => this.receiveLayers(message)),
    });
    host.serialize = () => this.ensureVector().then(() => this.wdocBytes());
    return host;
  }

  /**
   * A watched room's (a PDF's or a picture's: see ROOM_POLICY): nothing is edited through it. Holding the document, it is saved as if
   * alone, and the page saves now when someone starts watching or takes over; watching, the page opens it again when it is saved.
   */
  private watchRoomHost(): RoomHost {
    return {
      ...this.presenceHost(false),
      serialize: () => this.wdocBytes(),
      connect: () => {},
      disconnect: () => {},
      receive: () => {},
      sync: () => null,
      resubmit: () => {},
      changed: () => this.postRoomState(),
      saved: (updatedAt) => post({ type: 'roomSaved', doc: this.doc, updatedAt }),
      release: () => post({ type: 'roomRelease', doc: this.doc }),
      flush: () => post({ type: 'roomFlush', doc: this.doc }),
    };
  }

  /** Asks to hold the document others are editing one at a time (a watched room). */
  takeOver(): void {
    this.net?.takeOver();
  }

  /** The page saved what there was, as the room asked (someone takes over): someone else may hold the document now. */
  released(): void {
    this.net?.released();
  }

  /** An edit was asked for while someone else holds the document: the person is told who, and how to change it. */
  private refusedWatching(): void {
    const holder = this.net?.watching ? this.net.state.holder : null;
    if (holder) this.notice(holder.mine ? t('room.watchingMineNoEdit') : t('room.watchingNoEdit', { name: holder.name }));
  }

  /** The document as the room holds it: what it is edited as and what only that format keeps go with it. */
  private async roomDocument(): Promise<Uint8Array> {
    await this.document!.fetchMissingMedia();
    return writeRoomDocument({ docx: await this.document!.write(), lens: this.format, origin: this.origin, extensions: await storedExtensions(this.document, currentExtensions(this)) });
  }

  /**
   * Loads the font pages (script, symbol, CJK, emoji pages and fonts) that someone else's change needs, or null when it needs none.
   * Their text arrives already in the document, so unlike typed text it cannot wait for its pages before it goes in: the caller
   * lays out once they are loaded, and a paragraph laid out meanwhile (with boxes) is laid out again.
   */
  private remotePages(change: { changed: Set<Paragraph>; structural: boolean }): Promise<void> | null {
    const { session, document } = this;
    if (!session || !document) return null;
    let load: Promise<void>;
    // A whole header, table or section may have come: look through the document, as for a file changed on disk.
    if (change.structural) load = session.ensureFor(document);
    else {
      let text = '';
      for (const paragraph of change.changed) text += paragraphText(paragraph);
      if (!/[^\u0000-\u009f]/.test(text)) return null;
      load = session.ensurePages(text);
    }
    const version = session.fonts.pageVersion;
    return load.then(
      () => {
        if (this.session !== session || this.closed || session.fonts.pageVersion === version) return;
        session.invalidate(change.changed, { structural: change.structural });
      },
      (error: unknown) => console.error(error),
    );
  }

  /** What the room needs from this document. */
  private roomHost(): RoomHost {
    return {
      ...this.presenceHost(true),
      serialize: () => this.roomDocument(),
      connect: (send, version) => {
        // Before the first edit is on its way: with its embed deleted too, there would be nothing left to tell by.
        this.bindEmbeds();
        this.replica!.connect(send, version);
      },
      disconnect: () => this.replica?.disconnect(),
      saved: (updatedAt) => post({ type: 'roomSaved', doc: this.doc, updatedAt }),
      receive: (message) => {
        this.bindEmbeds();
        const { change } = this.editor!.receive(message);
        if (change) {
          this.changes++;
          this.hideEmbedsSoon();
          this.drawingChanged();
          // Other people's carets move with the text too.
          for (const person of this.people.values()) if (person.selection) person.selection = Replica.mapSelection(person.selection, change.mapping);
          this.edited = true;
          post({ type: 'remoteEdit', doc: this.doc });
          const pages = this.remotePages(change);
          if (pages) void pages.then(() => this.pump());
          else void this.pump();
        }
        this.postRoomState();
      },
      sync: () => this.replica?.sync ?? null,
      resubmit: () => this.replica?.resubmit(),
      changed: () => {
        this.postRoomState();
        this.sendSelection();
        void this.hideEmbeds(); // (put off while it was catching up)
      },
    };
  }

  // --- What is shown of encrypted documents (docs/encrypted-folders.md, *Embeds*) -----------

  /** What the file this is stored in shows of the documents it embeds, as it was opened or last written. */
  storedEmbeds: ShownEmbed[] = [];
  private hiding: Promise<void> | null = null;
  private hideAgain = false;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Looks at what is shown here of other documents, wherever it came from (the lookup as it opened, its file, the room, Undo), and makes
   * a link again of what may not be. Null when there is nothing to look at: nothing is encrypted, or nothing is embedded.
   */
  hideEmbeds(): Promise<void> | null {
    const { document } = this;
    if (!guarding || this.format !== 'md' || !document || (!this.storedEmbeds.length && !shownEmbeds(document.body).length)) return null;
    this.hideAgain = true;
    this.hiding ??= (async () => {
      try {
        while (this.hideAgain) {
          this.hideAgain = false;
          await this.hideOnce(document);
        }
      } catch (e) {
        console.error(e);
      } finally {
        this.hiding = null;
      }
    })();
    return this.hiding;
  }

  /** The same, once others' edits pause: they come one letter at a time. */
  private hideEmbedsSoon(): void {
    if (!guarding || this.format !== 'md') return;
    this.hideTimer ??= setTimeout(() => {
      this.hideTimer = undefined;
      void this.hideEmbeds();
    }, HIDE_REMOTE_MS);
  }

  private async hideOnce(document: WordDocument): Promise<void> {
    const which = await withheldEmbeds([...shownEmbeds(document.body), ...this.storedEmbeds], embedWithheld({ doc: this.doc }));
    if (!which) return;
    while (this.waiting && !this.closed) await this.waiting;
    // Written once more after it closed: nobody sees it.
    if (this.closed) return collapseDocument(document, which);
    // What is changed now would be lost, or go in twice: when that is over.
    if (this.held || this.checking || this.joined || this.net?.catchingUp) return;
    const hidden = this.swapEmbeds(document, which);
    const stored = this.storedEmbeds.some((e) => which(e.body, e.within));
    if (!hidden && !stored) return;
    this.storedEmbeds = this.storedEmbeds.filter((e) => !which(e.body, e.within));
    if (stored) this.edited = true;
    post({ type: 'embedsHidden', doc: this.doc, stored });
    if (hidden) void this.pump();
  }

  /** Puts links in place of those embeds, as edits Undo doesn't take back, and only those: whoever types goes on typing. */
  private swapEmbeds(document: WordDocument, which: WhichEmbeds): boolean {
    const { editor, replica } = this;
    if (!editor || !replica) return false;
    const ids = { id: (p: Paragraph) => replica.id(p), newId: () => replica.newId() };
    // Not kept to be put back after a crash: opened again, the document has the links already.
    const tell = replica.onTransaction;
    replica.onTransaction = null;
    let hidden = false;
    try {
      this.bindEmbeds();
      for (let ops = nextEmbedSwap(document, ids, which); ops; ops = nextEmbedSwap(document, ids, which)) {
        if (!editor.external(ops, { swap: true }).mapping?.length) throw new Error('an embed could not be hidden');
        hidden = true;
      }
    } finally {
      replica.onTransaction = tell;
      if (hidden) {
        this.changes++;
        this.converted = null;
      }
    }
    return hidden;
  }

  /** The text of embedded notes belongs nowhere else: with one gone, Undo doesn't put back what was changed in it beside where it was. */
  bindEmbeds(): void {
    if (this.format === 'md' && this.replica) bindEmbeds(this.replica);
  }

  /** Tells the page of an edit, to keep until a save holds it. A room that is shared holds the edits itself; `ops` null: what was done can't be replayed. */
  journalEdit(ops: Operation[] | null): void {
    if (this.shared || this.readOnly || this.closed) return;
    post({ type: 'journal', doc: this.doc, seq: ++this.journalSeq, ops });
  }

  /**
   * The undo history to keep with a save, read as its body is written (see docs/undo-history.md): JSON, null for none (nothing to
   * undo, or a shared room, whose copy is the room's), or undefined when it hasn't changed since the last save sent it.
   */
  undoForSave(): string | null | undefined {
    const history = this.replica?.history;
    // A copy opened from a room keeps the steps made since: they fit it. Only steps kept from before can't go back on it (restoreUndo).
    if (!history || this.shared || (!history.canUndo && !history.canRedo)) {
      this.undoVersion = -1;
      return null;
    }
    if (history.version === this.undoVersion) return undefined;
    this.undoVersion = history.version;
    return history.saved();
  }

  /** Undo steps kept with the copy just opened, put back (in turn with the commands, before any kept edits are replayed). */
  restoreUndo(undo: string): void {
    if (!this.isSetUp) return this.later(() => this.setUp.then(() => this.restoreUndo(undo)));
    const history = this.replica?.history;
    if (!history || this.closed || this.fromRoom || this.shared || history.canUndo || history.canRedo) return;
    try {
      history.load(JSON.parse(undo) as HistorySnapshot);
    } catch (e) {
      console.error(e);
      return;
    }
    // What the page holds already: the next save need not send it again.
    this.undoVersion = history.version;
    if (this.editor) this.sendSelection();
  }

  /** Edits kept from before the page last went away, put back. They are in a journal already, so they are not told to the page again. */
  replayJournal(batches: Operation[][]): void {
    if (!this.isSetUp) return this.later(() => this.setUp.then(() => this.replayJournal(batches)));
    const { editor, replica } = this;
    if (!editor || !replica || this.readOnly || this.closed) return;
    const tell = replica.onTransaction;
    replica.onTransaction = null;
    // They were this session's own edits, so Undo takes them back, all together, as one step.
    const mark = replica.history.mark();
    try {
      for (const ops of batches) editor.external(ops, { undoable: true });
    } catch (e) {
      console.error(e);
    } finally {
      replica.onTransaction = tell;
      replica.history.fold(mark);
    }
    this.edited = true;
    this.typedAt = performance.now();
    this.changes++;
    void this.hideEmbeds();
    void this.pump();
  }

  /** A picture at the caret, no wider than the page's text. Not in a room: the others would have no bytes for it. */
  insertImage(bytes: Uint8Array, ext: string, width: number, height: number, description?: string): void {
    // Asked for while the document is still loading: once it has, in turn with the commands.
    if (!this.isSetUp) return this.later(() => this.setUp.then(() => this.insertImage(bytes, ext, width, height, description)));
    const document = this.document;
    if (!document || this.readOnly || this.pdf) return;
    const { pageSize, margins } = document.section;
    const most = ((pageSize?.w ?? 12240) - (margins?.left ?? 1440) - (margins?.right ?? 1440)) * 635;
    if (most > 0 && width > most) {
      height = Math.round((height * most) / width);
      width = most;
    }
    const place = (image: string) => this.apply({ kind: 'insertContent', content: [{ kind: 'run', properties: {}, content: [{ kind: 'drawing', inline: true, width, height, image, ...(description && { description }) }], attrs: {} }] });
    // Alone, at once. With others, once the picture is in the room for them to fetch.
    if (!this.shared) {
      this.journalEdit(null); // its bytes aren't in the operation
      return place(document.addImage(bytes, ext));
    }
    this.mediaChain = this.mediaChain.then(() => this.addMedia(bytes, ext)).then(
      (image) => this.later(() => place(image)),
      (error) => this.mediaFailed(error),
    );
  }

  /** The selected picture shown as other bytes (it was edited): its width stays, its height follows the new picture (`aspect`: height over width, 0 when not known). */
  replacePicture(bytes: Uint8Array, ext: string, aspect: number): void {
    if (!this.isSetUp) return this.later(() => this.setUp.then(() => this.replacePicture(bytes, ext, aspect)));
    const document = this.document;
    if (!document || this.readOnly || this.pdf) return;
    const place = (image: string) => this.apply({ kind: 'replacePicture', image, aspect });
    if (!this.shared) {
      this.journalEdit(null); // its bytes aren't in the operation
      return place(document.addImage(bytes, ext));
    }
    this.mediaChain = this.mediaChain.then(() => this.addMedia(bytes, ext)).then(
      (image) => this.later(() => place(image)),
      (error) => this.mediaFailed(error),
    );
  }

  /** Pictures put in the room one after another, so what is added last is applied last. */
  private mediaChain: Promise<unknown> = Promise.resolve();

  /**
   * Puts a picture's bytes in the document as a part, and says its name. Alone, the part is named as the package likes. With others
   * editing it, the part is named for the hash of its bytes (so no two people give different pictures one name), and the bytes are put
   * in the room first, since the change that names it is all the others are sent.
   */
  private async addMedia(bytes: Uint8Array, ext: string): Promise<string> {
    const document = this.document!;
    const store = this.shared ? this.mediaStore() : null;
    if (!store) return document.addImage(bytes, ext);
    const hash = await sha256Hex(bytes);
    const part = sharedMediaPart(hash, ext);
    if (!document.hasPart(part)) document.setMedia(part, bytes);
    await store.put(hash, bytes);
    return part;
  }

  /** Tells the person something that isn't a failure. */
  private notice(message: string): void {
    post({ type: 'notice', doc: this.doc, message });
  }

  private mediaFailed(error: unknown): void {
    this.notice(t('picture.shareFailed', { message: (error as Error).message }));
  }

  /** A picture another person added to the document being edited together, from the room; null for any other part, or when there is no room. */
  async fetchRoomMedia(part: string): Promise<Uint8Array | null> {
    const hash = sharedMediaHash(part);
    const store = hash ? this.mediaStore() : null;
    return hash && store ? store.get(hash).catch(() => null) : null;
  }

  /** Where the pictures of the room this document is in are kept. */
  private mediaStore(): RoomMedia | null {
    return this.netDoc ? networkMedia(this.netDoc) : null;
  }

  /** A vector drawing: at the caret, or in place of the embedded one whose SVG is package part `replace`, in one undoable step. */
  putDrawing(svg: string, png: Uint8Array, width: number, height: number, description?: string, replace?: string): void {
    if (!this.isSetUp) return this.later(() => this.setUp.then(() => this.putDrawing(svg, png, width, height, description, replace)));
    const document = this.document;
    if (!document || this.readOnly || this.pdf) return;
    if (!replace) {
      const { pageSize, margins } = document.section;
      const most = ((pageSize?.w ?? 12240) - (margins?.left ?? 1440) - (margins?.right ?? 1440)) * 635;
      if (most > 0 && width > most) {
        height = Math.round((height * most) / width);
        width = most;
      }
    }
    const place = (image: string, svgPart: string) => {
      const drawing = { kind: 'drawing' as const, inline: true, width, height, image, svg: svgPart, ...(description && { description }) };
      if (replace) this.apply({ kind: 'replaceDrawing', svg: replace, drawing });
      else this.apply({ kind: 'insertContent', content: [{ kind: 'run', properties: {}, content: [drawing], attrs: {} }] });
    };
    // Alone, at once. With others, once the parts are in the room for them to fetch.
    if (!this.shared) this.journalEdit(null); // its bytes aren't in the operation
    if (!this.shared) return place(document.addImage(png, 'png'), document.addImage(new TextEncoder().encode(svg), 'svg'));
    this.mediaChain = this.mediaChain.then(() => Promise.all([this.addMedia(png, 'png'), this.addMedia(new TextEncoder().encode(svg), 'svg')])).then(
      ([image, svgPart]) => this.later(() => place(image, svgPart)),
      (error) => this.mediaFailed(error),
    );
  }

  /** Commands waiting for fonts a formatting command needs; later ones queue behind it. */
  waiting: Promise<void> | null = null;

  command(wire: WireCommand): void {
    if (this.waiting) return this.later(() => this.runCommand(wire));
    const done = this.runCommand(wire);
    if (done) this.later(() => done);
  }

  /**
   * The document's file changed outside the app (see the `refresh` message): what changed is put in as edits, so only that is laid out
   * again, the caret stays on its text, the view stays on what it showed, and what it changed is shown until the person is done with it
   * (docs/unread.md, "What changed"; `quiet`, or `undoable`: highlighted for a moment only). False when it
   * can't be done that way (not a flowing document, or a change operations can't make): the page opens the document again instead.
   * Edits made here meanwhile win: the file is left for the next sync to settle, and the answer is 'typed'. `undoable`: the person's
   * own edit made elsewhere (the Markdown Source view), one step that Undo takes back.
   */
  async refresh(source: DocumentSource, view: { page: number; x: number; y: number } | null, changes?: number, undoable = false, quiet = false): Promise<boolean | 'typed'> {
    const { editor, session, document, replica } = this;
    if (!this.isSetUp || this.closed || !editor || !session || !document || !replica) return false;
    // Edited together, only a live update made from the document as it is now goes in (its own ops go to the room).
    if (this.annotator || this.layers || this.vectorLayers || (this.shared && changes === undefined) || this.readOnly || this.format === 'pdf' || isLayeredFormat(this.format)) return false;
    const typed = this.typedAt;
    const fonts = await fontsReady;
    const loaded = await load(source, fonts);
    if (!loaded.document || loaded.lens !== this.format) return false;
    if (loaded.lens === 'md') {
      await showEmbeds(loaded.document, fonts, this.doc);
      sameDrawings(loaded.document, document);
    }
    await session.ensureFor(loaded.document);
    if (this.closed || this.editor !== editor || (this.shared && changes === undefined)) return false;
    if (this.typedAt !== typed || this.waiting || (changes !== undefined && this.changes !== changes)) return 'typed';
    // The document's properties (title, author, when it was modified) aren't laid out, and a file may not keep them all: a save here
    // sets "modified", which a Markdown file has nowhere to put. Compared, they would make every outside change to a document edited
    // here open it all over again. The file's are taken as they are instead.
    const properties = loaded.document.properties;
    loaded.document.properties = document.properties;
    const diff = diffDocuments(document, loaded.document, () => replica.newId());
    if (!diff) return false;
    document.properties = properties;
    this.extensions = loaded.extensions;
    if (diff.ops.length === 0) return true;
    // The text at the top of the view, and how far below the top of its line the view starts.
    let anchor: { pos: Pos; dy: number } | null = null;
    const page = view && session.displayPages.find((p) => p.id === view.page);
    const at = page && editor.hitTest(page, view.x, view.y);
    if (at) {
      const pos = { paragraph: replica.id(at.paragraph), offset: at.offset };
      const caret = editor.caretAt(pos);
      if (caret?.page.id === view!.page) anchor = { pos, dy: view!.y - caret.y };
    }
    // What the document said before, and the changes shown in it, to show what this change did.
    const before = this.shownBefore()!;
    const { mapping } = editor.external(diff.ops, { undoable });
    if (anchor && mapping) {
      const { paragraph, offset } = mapping.map(anchor.pos, -1);
      this.keepView = { pos: { paragraph, offset }, dy: anchor.dy };
    }
    this.showAfter(before, undoable || quiet);
    if (!undoable && !quiet) {
      void this.pump();
      return true;
    }
    this.changeMarks = diff.changes.length ? { marks: diff.changes, at: performance.now() } : null;
    void this.pump();
    // Once the highlight has faded, the page is told so (nothing else may send a selection by then).
    if (this.changeMarks) setTimeout(() => !this.closed && this.sendSelection(), CHANGE_MS + 50);
    return true;
  }

  /** Formatting from the menus and toolbars. One that starts using a font loads its faces first. */
  private applyFormat(action: FormatAction): void | Promise<void> {
    const { editor, session } = this;
    if (!editor || !session || this.annotator || this.readOnly) return;
    if (action.kind === 'formatPainter') {
      this.painter = this.painter ? null : this.pickUpFormat(editor);
      this.sendSelection();
      return;
    }
    const fonts = new Set<string>();
    const command = formatCommand(action, editor, this.formats!.read(...editor.ordered(), editor.paragraphs(), editor.pending), fonts);
    if (!command) return;
    // Go To: the place may be pages away.
    if (action.kind === 'selectBookmark') {
      editor.apply(command);
      this.reveal = true;
      return this.sendSelection();
    }
    if (fonts.size) return session.ensureFonts(fonts).then(() => this.apply(command));
    this.apply(command);
  }

  /** Enter on an empty list item ends the list: the paragraph loses its bullet or number instead of splitting. */
  private endEmptyListItem(editor: Editor): boolean {
    if (!editor.collapsed || !this.formats) return false;
    const [at] = editor.ordered();
    if (paragraphLength(at.paragraph) > 0) return false;
    const { list } = this.formats.read(...editor.ordered(), editor.paragraphs(), editor.pending);
    if (!list) return false;
    this.applyFormat({ kind: 'toggleList', list });
    return true;
  }

  /** The formatting at the selection: its text's, and its paragraphs' when it covers a whole paragraph. */
  private pickUpFormat(editor: Editor): NonNullable<OpenDocument['painter']> {
    const [start, end] = editor.ordered();
    const run = structuredClone(runPropertiesAt(start.paragraph, start.offset) ?? {});
    const whole = !editor.collapsed && start.offset === 0 && (end.paragraph !== start.paragraph || end.offset >= paragraphLength(start.paragraph));
    return { run, paragraph: whole ? structuredClone(start.paragraph.properties) : null };
  }

  /** Paints the selection with what the Format Painter picked up, once, if something is selected. */
  private applyPainter(): void {
    const editor = this.editor;
    const painter = this.painter;
    if (!editor || !painter || editor.collapsed || this.annotator || this.readOnly) return;
    this.painter = null;
    // Each run takes exactly the picked-up formatting: what it had of its own goes.
    this.apply({
      kind: 'formatText',
      format: (run) => {
        const format: RunFormat = {};
        for (const key of Object.keys(run) as (keyof RunProperties)[]) if (!(key in painter.run)) format[key] = null;
        for (const key of Object.keys(painter.run) as (keyof RunProperties)[]) (format as Record<string, unknown>)[key] = structuredClone(painter.run[key]);
        return format;
      },
    });
    const source = painter.paragraph;
    if (source) {
      this.apply({
        kind: 'formatParagraphs',
        change: () => ({ style: source.style, justification: source.justification, spacing: source.spacing && { ...source.spacing }, indent: source.indent && { ...source.indent } }),
      });
    }
  }

  /** Pastes formatted text (the clipboard's HTML) at the caret, or its plain text if the HTML can't be used. */
  private async pasteHtml(html: string, text: string): Promise<void> {
    const { editor, session, document } = this;
    if (!editor || !session || !document || this.annotator || this.readOnly) return;
    let pasted: Awaited<ReturnType<typeof htmlToPaste>> = null;
    try {
      // The plain text says which of the HTML's non-breaking spaces were ordinary ones (paste.ts `spacesFromPlain`).
      pasted = await htmlToPaste(html, document, text);
      // A live block pasted (Copy as Live Link) is filled in as it goes in; one whose source can't be read keeps what was copied.
      // One with no `by` (a link copied) is signed as the person's; someone else's stays theirs (live/owner.ts).
      if (pasted && findLiveIn(pasted.blocks).length) await (await import('../live/update.ts')).updateLiveIn(pasted.blocks, document, liveSource(this.doc), { ...(liveOwner && { owner: liveOwner }), unsignedMine: true });
      if (pasted?.fonts.size) await session.ensureFonts(pasted.fonts);
    } catch {
      pasted = null;
    }
    // Like typed text, pasted text loads the font pages it needs (scripts, symbols, CJK, emoji) before it goes in.
    const pastedText = pasted ? contentText(pasted.blocks) : text;
    if (/[^\u0000-\u009f]/.test(pastedText)) await session.ensurePages(pastedText).catch((error: unknown) => console.error(error));
    if (this.closed) return;
    if (pasted) this.apply({ kind: 'pasteContent', blocks: pasted.blocks, define: pasted.define });
    else if (text) this.apply({ kind: 'insertText', text });
    this.reveal = true;
  }

  /** Counts the words and the rest of the selection, or of the whole document if nothing is selected. */
  private readDocumentInfo(builtIn: readonly string[]): DocumentInfo | undefined {
    const { editor } = this;
    if (!editor) return undefined;
    const doc = editor.doc;
    const resolver = new StyleResolver(doc.styles, doc.theme, doc.numbering);
    const [start] = editor.ordered();
    return {
      styles: stylesOf(doc.styles, resolver, builtInStyles(builtIn)),
      current: { paragraph: resolver.paragraph(start.paragraph.properties).style ?? resolver.chain(undefined, 'paragraph')[0]?.id, character: runPropertiesAt(start.paragraph, start.offset)?.style },
      bookmarks: bookmarksOf(editor.paragraphs()),
      pageNumbers: editor.pageNumbers(),
      defaultTabStop: doc.settings.defaultTabStop,
    };
  }

  private countWords(whole: boolean, footer: boolean): void {
    const { editor, session } = this;
    let stats: WordStats | null = null;
    if (editor && session && !this.closed && !this.annotator) {
      const list = editor.paragraphs();
      const [start, end] = editor.ordered();
      const selection = !editor.collapsed && !whole;
      const first = selection ? list.indexOf(start.paragraph) : 0;
      const last = selection ? list.indexOf(end.paragraph) : list.length - 1;
      const texts: string[] = [];
      for (let k = first; k <= last; k++) {
        const p = list[k];
        const from = selection && k === first ? start.offset : 0;
        const to = selection && k === last ? end.offset : Infinity;
        texts.push(plainText(p, from, to, '\n')); // a page break parts words, as a line break does
      }
      // Lines and pages: those of the paragraphs counted, and (for a selection) that the selected text touches.
      const inRange = new Set(list.slice(first, last + 1));
      let lines = 0;
      const pagesUsed = new Set<PageLayout>();
      for (const page of session.displayPages) {
        for (const line of page.lines) {
          if (!inRange.has(line.paragraph)) continue;
          if (selection) {
            const model = (offset: number) => toModel(line.spans, offset);
            if (line.paragraph === start.paragraph && model(line.end) <= start.offset && line.end > line.start) continue;
            if (line.paragraph === end.paragraph && model(line.start) >= end.offset && end.offset > 0) continue;
          }
          lines++;
          pagesUsed.add(page);
        }
      }
      stats = { ...countText(texts), pages: selection ? pagesUsed.size : session.displayPages.length, lines, selection };
      if (footer && (this.format === 'csv' || this.format === 'tsv') && this.document) stats.table = tableShape(this.document.body);
    }
    // The status bar asks on its own: its answer must not land in the Word Count dialog.
    if (footer) this.footerStats = stats;
    else this.stats = stats;
    this.sendSelection();
  }

  /** When the last edit was made here (performance.now()): squiggles hold off for the word just finished until the typing pauses. */
  private typedAt = -Infinity;
  /** Every change to the open document, from anyone (typed, undone, from the room, from outside): a live update made from an older state is refused. */
  changes = 0;
  private settleTimer: ReturnType<typeof setTimeout> | undefined;

  /** Where the pages in or near the view are in the page order (the `view` message), where squiggles are found; null until the page says, for every page. */
  private viewPages: { from: number; to: number } | null = null;

  setView(from: number, to: number): void {
    if (this.viewPages?.from === from && this.viewPages.to === to) return;
    this.viewPages = { from, to };
    // The squiggles of pages that came into view.
    if (this.firstLayoutDone && this.editor && !this.closed) this.sendSelection();
  }

  /** The squiggles for the pages shown: red under misspelled words, green under grammar mistakes. */
  private spellMarks(editor: Editor): Float64Array {
    // Nothing can be corrected in a document opened read-only, so nothing is underlined (and no dictionary is fetched).
    if ((!live.spelling && !live.grammar) || !this.firstLayoutDone || this.viewOnly || this.book) return new Float64Array(0);
    const [start, end] = editor.ordered();
    const typing = start.paragraph === end.paragraph && start.offset === end.offset ? start : null;
    // Typing along: the word just finished (and the space or mark after it) is not underlined until a pause, so a squiggle doesn't flash under every word as it is typed.
    const sinceTyped = performance.now() - this.typedAt;
    const settling = typing !== null && sinceTyped < SPELL_SETTLE_MS;
    clearTimeout(this.settleTimer);
    if (settling)
      this.settleTimer = setTimeout(() => {
        taskLog.begin('spelling');
        this.sendSelection();
      }, SPELL_SETTLE_MS - sinceTyped + 20);
    const documentLang = documentLanguageOf(editor);
    useIgnored(this.ignored);
    const viewPages = this.viewPages;
    const pages = viewPages && this.session ? this.session.displayPages.slice(viewPages.from, viewPages.to) : undefined;
    const marks = editor.marks((paragraph) =>
      issuesOf(paragraph, documentLang, (language) => {
        // A dictionary is fetched the first time a paragraph in its language is checked.
        if (this.loadingMarks.has(language)) return;
        this.loadingMarks.add(language);
        loadDictionary(language)
          .then(() => this.sendSelection())
          .catch(() => undefined)
          .finally(() => this.loadingMarks.delete(language));
      })
        // The word being typed isn't marked until the caret leaves it.
        .filter((i) => !(typing && typing.paragraph === paragraph && i.start < typing.offset && (typing.offset <= i.end || (settling && typing.offset - i.end <= SPELL_FINISHED_REACH))))
        .map((i) => ({ start: i.start, end: i.end, kind: i.kind === 'spelling' ? 0 : 1 })),
      pages,
    );
    const out = new Float64Array(marks.length * 6);
    marks.forEach((m, i) => out.set([m.page.id, m.x, m.y, m.width, m.height, m.kind], i * 6));
    return out;
  }

  /** The address of the link under a point on a page (null when there is none, or the document isn't text). */
  linkAt(pageId: number, x: number, y: number): { url: string | null; text: string; checkbox: boolean; embed?: true } {
    const page = this.session?.displayPages.find((p) => p.id === pageId);
    if (!this.editor || !page || this.closed || this.annotator) return { url: null, text: '', checkbox: false };
    const profile = FORMATS[this.format as DocumentKind];
    const checkbox = !this.readOnly && !!profile?.editable && profile.lists && !!this.checkboxHit(this.editor, page, x, y);
    const link = this.editor.linkDetailsUnder(page, x, y);
    return { url: link?.url ?? null, text: link?.text ?? '', checkbox, ...(link && placeholderBody(link.link) !== null && { embed: true as const }) };
  }

  /**
   * Selects the mistake under the point (unless `select` is false) and reports it for the menu (nothing, if there is none).
   * With no mistake there, a point in a table moves the caret into its cell (unless it is in the selection already) and says so, for the table's commands.
   */
  private async spellAt(pageId: number, x: number, y: number, select: boolean, check: boolean, atCaret = false): Promise<void> {
    const editor = this.editor;
    const session = this.session;
    if (!editor || !session || this.closed || this.annotator) return;
    const page = session.displayPages.find((p) => p.id === pageId);
    // The menu key asks about the caret (where a selection ends), not a point.
    const caret = atCaret ? editor.ordered()[1] : null;
    // A hover asks about the character under the pointer, so a point beside the text (past a line's end) finds nothing;
    // a click takes the nearest place in the text, as the caret would.
    const hover = !caret && !select;
    const hit = caret ? { paragraph: caret.paragraph, offset: caret.offset } : page && (hover ? editor.charUnder(page, x, y) : editor.hitTest(page, x, y));
    const documentLang = documentLanguageOf(editor);
    const language = hit && check && paragraphLanguageOf(hit.paragraph, documentLang);
    const dictionary = language && language !== 'none' ? await loadDictionary(language) : null;
    this.spell = { issue: null, menu: true };
    useIgnored(this.ignored); // after the wait for the dictionary, when another document may have checked
    if (hit && dictionary) {
      const issue = issuesOf(hit.paragraph, documentLang, () => undefined).find((i) => i.start <= hit.offset && (hover ? hit.offset < i.end : hit.offset <= i.end));
      if (issue) {
        this.spell = { issue: describeIssue(paragraphText(hit.paragraph), issue, dictionary), menu: true };
        if (select) editor.apply({ kind: 'select', paragraph: editor.paragraphs().indexOf(hit.paragraph), from: issue.start, to: issue.end });
      }
    }
    if (hit && !this.spell.issue && select && !this.readOnly && editor.paragraphInTable(hit.paragraph)) {
      const list = editor.paragraphs();
      const at = list.indexOf(hit.paragraph);
      const [start, end] = editor.ordered();
      // Where a position is against the point: negative before it, positive after.
      const against = (p: typeof start) => list.indexOf(p.paragraph) - at || p.offset - hit.offset;
      if (editor.collapsed || against(start) > 0 || against(end) < 0) editor.apply({ kind: 'select', paragraph: at, from: hit.offset, to: hit.offset });
      this.spell = { issue: null, menu: true, table: true };
    }
    // In a live block of an editable document: the menu offers Stop Updating, for the block the caret is put in.
    if (hit && !this.spell.issue && select && !this.readOnly && FORMATS[this.format as DocumentKind]?.editable) {
      const at = { paragraph: hit.paragraph, offset: hit.offset };
      const live = livePartIn(editor.doc.body, at, at);
      if (live) {
        const inside = livePartIn(editor.doc.body, editor.selection.focus, editor.selection.focus);
        if (inside?.source !== live.source) editor.apply({ kind: 'select', paragraph: editor.paragraphs().indexOf(hit.paragraph), from: hit.offset, to: hit.offset });
        this.spell = { ...this.spell, live: live.source };
      }
    }
    // On an equation: it is picked, whole, as a picture is, so the menu's Cut and Copy and Edit Equation act on it.
    const math = page && !caret && select && !this.spell.issue ? editor.mathUnder(page, x, y) : null;
    // No mistake: the word under the point, for the menu's synonyms. Only a word really under it: a press in the margin or below
    // the text (where the caret would go to the nearest place) offers none. The menu key asks about the word at the caret.
    const under = math ? null : caret ? hit : page ? editor.charUnder(page, x, y) : null;
    if (math) {
      // Inside a wider selection, the menu acts on that selection, as in a table; otherwise the equation is picked.
      const list = editor.paragraphs();
      const at = list.indexOf(math.paragraph);
      const [start, end] = editor.ordered();
      const against = (p: typeof start) => list.indexOf(p.paragraph) - at || p.offset - math.offset;
      const around = !editor.collapsed && against(start) <= 0 && against(end) >= 1 && (against(start) < 0 || against(end) > 1);
      if (!around) editor.apply({ kind: 'select', paragraph: at, from: math.offset, to: math.offset + 1 });
      this.spell = { ...this.spell, word: undefined };
    }
    else if (under && !this.spell.issue && select && !this.readOnly && FORMATS[this.format as DocumentKind]?.editable) {
      const text = paragraphText(under.paragraph);
      // A click on the right half of a word's last letter is at its end: the word before the point.
      for (const offset of under.offset > 0 ? [under.offset, under.offset - 1] : [under.offset]) {
        const [from, to] = wordRange(text, offset);
        const word = text.slice(from, to);
        if (!/[\p{L}]/u.test(word)) continue;
        this.spell = { ...this.spell, word: { text: word, paragraph: editor.paragraphs().indexOf(under.paragraph), from, to } };
        break;
      }
    }
    // On a change being shown (docs/track-changes.md): the menu offers to accept or reject it, and every change.
    if (!hover && hit && this.replica && this.review) {
      this.menuAt = { paragraph: this.replica.id(hit.paragraph), offset: hit.offset };
      const change = this.menuChange();
      if (change) this.spell = { ...this.spell, change: 'added' in change ? 'added' : 'removed' };
    }
    this.reveal = false;
    this.sendSelection();
  }

  /** Selects the next spelling or grammar mistake at or after the place `from` says, and reports it. */
  private async spellNext(from: 'documentStart' | 'selectionStart' | 'selectionEnd', grammar: boolean): Promise<void> {
    const editor = this.editor;
    if (!editor || this.closed || this.annotator) return;
    const list = editor.paragraphs();
    const documentLang = documentLanguageOf(editor);
    const [start, end] = editor.ordered();
    const origin = from === 'documentStart' ? { paragraph: 0, offset: 0 } : { paragraph: Math.max(list.indexOf(from === 'selectionStart' ? start.paragraph : end.paragraph), 0), offset: (from === 'selectionStart' ? start : end).offset };
    // The dictionaries of the languages in the rest of the document, before the search starts.
    const languages = list.slice(origin.paragraph).map((paragraph) => paragraphLanguageOf(paragraph, documentLang));
    const dictionaries = new Map<SpellLanguage, Dictionary>();
    for (const language of new Set(languages)) if (language !== 'none') dictionaries.set(language, await loadDictionary(language));
    if (this.closed) return;
    this.spell = { issue: null };
    useIgnored(this.ignored);
    for (let k = origin.paragraph; k < list.length; k++) {
      const language = languages[k - origin.paragraph];
      const dictionary = language === 'none' ? undefined : dictionaries.get(language);
      if (!dictionary) continue;
      const text = paragraphText(list[k]);
      const issue = findIssues(text, { dictionary, grammar: grammar && language === 'en', ignoredRules: ignoring?.rules }).find((i) => k > origin.paragraph || i.start >= origin.offset);
      if (!issue) continue;
      this.spell = { issue: describeIssue(text, issue, dictionary) };
      editor.apply({ kind: 'select', paragraph: k, from: issue.start, to: issue.end });
      break;
    }
    this.reveal = true;
    this.sendSelection();
  }

  /**
   * For a request that has to see the document as the page left it when asking: null when it can be
   * answered now, otherwise what settles once the document has loaded and the commands sent before
   * the request have run. Call it as the request arrives, so later commands queue behind it.
   */
  turn(): Promise<void> | null {
    if (this.isSetUp && !this.waiting) return null;
    return new Promise((resolve) => this.later(() => this.setUp.then(resolve)));
  }

  /**
   * Puts text at the end of the document, on a line of its own, and the caret after it; '' only moves the caret. What is typed next comes
   * after it. False when the document can't be changed (now), its end is a live block, or its turn comes after `until`: whoever asked is told
   * so, and never that text was refused which goes in later.
   */
  appendText(text: string, until: number): Promise<boolean> {
    return new Promise((resolve) => {
      this.later(async () => {
        await this.setUp;
        const { editor } = this;
        const editable = editor && !this.closed && !this.annotator && !this.readOnly && FORMATS[this.format as DocumentKind]?.editable;
        if (!editable || Date.now() > until) return resolve(false);
        await this.runCommand({ kind: 'move', to: 'documentEnd' });
        const last = editor.paragraphs().at(-1);
        const before = this.typedAt;
        if (text) {
          if (last && paragraphText(last).trim()) await this.runCommand({ kind: 'insertParagraph' });
          await this.runCommand({ kind: 'insertText', text });
        }
        resolve(!text || this.typedAt !== before);
      });
      // (One that failed is reported by `later`.)
      this.later(() => resolve(false));
    });
  }

  private later(task: () => void | Promise<void>): void {
    const next = (this.waiting ?? Promise.resolve()).then(task).catch((e: unknown) => console.error(e));
    this.waiting = next;
    void next.then(() => {
      if (this.waiting === next) this.waiting = null;
    });
  }

  /** Applies an editor command made here (formatting). */
  private apply(command: Command): void {
    const editor = this.editor;
    if (!editor || this.closed || this.format === 'pdf' || this.readOnly) return;
    this.reveal = false;
    this.commandAt = performance.now();
    if (editor.apply(command).edited) {
      this.edited = true;
      this.typedAt = performance.now();
      void this.pump();
      this.postRoomState();
    } else this.sendSelection();
  }

  /** The live block the caret is in (its source), for the block's label. */
  /** The part of the document at the caret that a live block elsewhere could show (Copy as Live Link). */
  partAtCaret(): string | null {
    const editor = this.editor;
    return editor ? livePartAddress(editor.doc.body, editor.selection.focus) : null;
  }

  private liveAtCaret(editor: Editor): { source: string } | null {
    if (this.annotator || this.readOnly) return null;
    const tag = livePartIn(editor.doc.body, editor.selection.focus, editor.selection.focus);
    return tag && { source: tag.source };
  }

  /**
   * Stop Updating (docs/live-blocks.md §9): the live block of `source` at the caret becomes its result, as ordinary content.
   * Worked out on a copy and put in as the difference, one edit, so Undo brings the block back and others in a room see it.
   */
  private async stopLive(source: string, tries = 3): Promise<void> {
    const { editor, document, replica } = this;
    if (!editor || !document || !replica || this.readOnly || this.annotator) return;
    const index = liveIndexAt(document.body, editor.selection.focus.paragraph, source);
    if (index < 0) return;
    const changes = this.changes;
    const copy = await WordDocument.read(await document.write());
    if (this.closed || this.editor !== editor) return;
    // Changed meanwhile (typed here, or someone else's edit): worked out again from the document as it is now.
    if (this.changes !== changes) return tries > 1 ? this.stopLive(source, tries - 1) : undefined;
    const at = findLiveIn(copy.body)[index];
    if (!at || at.tag.source !== source) return;
    unwrapLive(at);
    const diff = diffDocuments(document, copy, () => replica.newId());
    if (!diff?.ops.length) return;
    editor.applyOps(diff.ops);
    this.edited = true;
    void this.pump();
  }

  private livePart(wire: WireCommand): LiveTag | null {
    const editor = this.editor;
    if (!editor || this.annotator) return null;
    const { anchor, focus } = editor.selection;
    const paragraphs = editor.paragraphs();
    const order = paragraphs.indexOf(anchor.paragraph) - paragraphs.indexOf(focus.paragraph) || anchor.offset - focus.offset;
    let [start, end] = order <= 0 ? [anchor, focus] : [focus, anchor];
    if (wire.kind === 'delete' && order === 0) {
      const around = deletedAround(paragraphs, start, wire.direction);
      if (!around) return null;
      ({ start, end } = around);
    }
    return livePartIn(editor.doc.body, start, end);
  }

  private runCommand(wire: WireCommand, cjkReady = false, mathReady = false): void | Promise<void> {
    // Sent while the document is still loading: run once it has (later commands queue behind it).
    // Settings that aren't the document's take effect at once, as the first layout uses them.
    if (!this.isSetUp && !SETTINGS_COMMANDS.has(wire.kind)) return this.setUp.then(() => this.runCommand(wire, cjkReady, mathReady));
    const liveBlock = LIVE_GUARDED.has(wire.kind) ? this.livePart(wire) : null;
    if (liveBlock) return this.notice(t('live.readOnly', { source: liveBlock.source }));
    if (wire.kind === 'format') return this.applyFormat(wire.action);
    if (wire.kind === 'applyPainter') return this.applyPainter();
    if (wire.kind === 'countWords') return this.countWords(wire.whole ?? false, wire.footer ?? false);
    if (wire.kind === 'pasteHtml') return this.pasteHtml(wire.html, wire.text);
    if (wire.kind === 'stopLive') return this.stopLive(wire.source);
    if (wire.kind === 'getProperties') {
      this.props = { ...this.document?.properties };
      return this.sendSelection();
    }
    if (wire.kind === 'getDocumentInfo') {
      this.documentInfo = this.readDocumentInfo(wire.builtIn);
      return this.sendSelection();
    }
    if (wire.kind === 'getHeading') {
      this.heading = this.readHeading();
      return this.sendSelection();
    }
    if (wire.kind === 'goToPlace') return this.goToPlace(wire.text, wire.headings);
    if (wire.kind === 'spellWords') return acceptSpelling(wire.words ?? []).then(() => this.sendSelection());
    if (wire.kind === 'spellIgnored') {
      this.ignored = ignoreSpelling(wire.words, wire.rules);
      return this.sendSelection();
    }
    if (wire.kind === 'spellCheck') {
      live.spelling = wire.spelling;
      live.grammar = wire.grammar;
      return acceptSpelling(wire.words ?? []).then(() => this.sendSelection());
    }
    if (wire.kind === 'autoFormat') {
      live.autoFormat = wire.on;
      return;
    }
    if (wire.kind === 'autoCorrect') {
      setAutoCorrect(wire);
      return;
    }
    if (wire.kind === 'liveOwner') {
      liveOwner = wire.owner;
      return;
    }
    if (wire.kind === 'jump') return this.jump(wire.to, wire.backward);
    if (wire.kind === 'spellAt') return this.spellAt(wire.page, wire.x, wire.y, wire.select ?? true, wire.check ?? true, wire.caret ?? false);
    if (wire.kind === 'spellNext') return this.spellNext(wire.from, wire.grammar);
    if (this.annotator) return this.pdfCommand(this.annotator, wire);
    if (isPdfCommand(wire)) return;
    const editor = this.editor;
    const session = this.session;
    if (!editor || !session) return;
    // An equation needs the math font before it is laid out.
    if (!mathReady && commandHasMath(wire)) return session.ensureMath().then(() => this.runCommand(wire, cjkReady, true));
    // Typed, pasted or replaced text with characters the core font atlases lack (accents aside, symbols, East Asian text) needs its font pages before it is laid out.
    if (!cjkReady && !this.annotator) {
      const text = commandText(wire);
      if (text && /[^\u0000-\u009f]/.test(text)) return session.ensurePages(text).then(() => this.runCommand(wire, true, mathReady));
    }
    // Shown as PDF: selecting and moving only.
    if ((this.format === 'pdf' || this.readOnly) && !VIEW_COMMANDS.has(wire.kind)) return;
    if (wire.kind === 'insertParagraph' && this.endEmptyListItem(editor)) return;
    this.reveal = wire.kind !== 'pointer' && !(wire.kind === 'select' && wire.quiet);
    this.commandAt = performance.now();
    // Backspace right after a shortcut turned into formatting takes it back to the characters typed.
    const converted = this.converted;
    this.converted = null;
    // Enter autocorrects only a word typed just before it, not text the caret was moved to.
    const typedLast = this.typedLast;
    this.typedLast = false;
    let edited: boolean;
    let after: void | Promise<void> = undefined;
    if (wire.kind === 'undo' || wire.kind === 'redo') {
      edited = editor[wire.kind]().edited;
      // It may put back what is encrypted since.
      void this.hideEmbeds();
    }
    else if (converted && wire.kind === 'delete' && wire.direction === 'backward' && wire.unit !== 'word' && editor.collapsed) {
      for (let k = 0; k < converted.steps; k++) editor.undo();
      editor.apply({ kind: 'select', paragraph: converted.paragraph, from: converted.offset, to: converted.offset });
      edited = true;
    } else {
      let command: Command;
      if (wire.kind === 'pointer' || wire.kind === 'moveDrawing' || (wire.kind === 'resizeDrawing' && wire.page !== undefined)) {
        const page = session.displayPages.find((p) => p.id === wire.page) ?? session.pages.find((p) => p.id === wire.page);
        if (!page) return;
        command = { ...wire, page };
      } else command = wire as Command;
      const rule = command.kind === 'insertParagraph' ? this.lineShortcut(editor) : command.kind === 'pointer' ? this.checkboxClick(editor, command) : null;
      // A #tag at the end of the line is finished by Enter too.
      if (!rule && command.kind === 'insertParagraph') {
        if (typedLast) this.correctBeforeEnter(editor);
        this.tagBeforeEnter(editor);
      }
      if (rule) {
        edited = true;
        after = rule;
      } else {
        const result = editor.apply(command);
        edited = result.edited;
        if (command.kind === 'find' || command.kind === 'replaceAll') this.search = { found: result.found, replaced: result.replaced };
        if (edited && command.kind === 'insertText') {
          this.typedLast = true;
          after = this.typedShortcut(editor, command.text) ?? this.pastedUrl(editor, command.text);
        }
      }
    }
    // Edits send the selection once the changed pages are laid out.
    const finish = () => {
      if (edited) {
        this.edited = true;
        this.typedAt = performance.now();
      }
      if (edited) {
        void this.pump();
        this.postRoomState();
      } else this.sendSelection();
    };
    if (after) return after.then(finish);
    finish();
  }

  private canUndo(): boolean {
    return this.replica!.history.canUndo;
  }

  private canRedo(): boolean {
    return this.replica!.history.canRedo;
  }

  // --- Markdown shortcuts as you type (see autoformat.ts) ---------------------------------------

  /** The last shortcut turned into formatting: the edits to undo to get the typed characters back, and the caret then. */
  private converted: { steps: number; paragraph: number; offset: number } | null = null;
  /** Whether the last command typed text (so Enter may autocorrect the word before it). */
  private typedLast = false;

  /** What shortcuts may do here: the format can express headings, lists and marks, and the caret is in plain text. */
  private shortcutContext(editor: Editor, markdown = true): { profile: (typeof FORMATS)[DocumentKind]; line: LineContext; code: boolean; index: number; before: string } | null {
    if ((markdown && !live.autoFormat) || !editor.collapsed || this.annotator || this.readOnly) return null;
    const profile = FORMATS[this.format as DocumentKind];
    if (!profile?.editable) return null;
    const [at] = editor.ordered();
    const properties = at.paragraph.properties;
    const style = properties.style;
    return {
      profile,
      line: { styled: !!style && style !== 'Normal' && style !== 'ListParagraph', listed: !!properties.numbering?.id },
      code: style === 'Code',
      index: editor.paragraphs().indexOf(at.paragraph),
      before: paragraphText(at.paragraph).slice(0, at.offset),
    };
  }

  /** Runs formatting from the menus' actions, one edit each; fonts the formatting needs are loaded first. */
  private async formatSteps(editor: Editor, actions: Action[]): Promise<void> {
    const session = this.session;
    if (!session || !this.formats) return;
    const read = () => this.formats!.read(...editor.ordered(), editor.paragraphs(), editor.pending);
    const fonts = new Set<string>();
    for (const action of actions) formatCommand(action as FormatAction, editor, read(), fonts);
    if (fonts.size) await session.ensureFonts(fonts);
    if (this.closed) return;
    for (const action of actions) {
      const command = formatCommand(action as FormatAction, editor, read(), new Set());
      if (command) editor.apply(command);
    }
  }

  /** Plain text that is just a web address was pasted: it becomes a link (when the "links" autocorrect is on). */
  private pastedUrl(editor: Editor, text: string): void {
    if (!live.autoCorrect.links || text.length < 2 || /\s/.test(text)) return;
    const context = this.shortcutContext(editor, false);
    if (!context || context.code || !formatAllows(context.profile, { kind: 'insertLink' } as Action)) return;
    const end = context.before.length;
    const url = urlAt(`${context.before} `);
    if (!url || url.text !== text || url.start + text.length !== end) return;
    editor.apply({ kind: 'select', paragraph: context.index, from: url.start, to: end });
    editor.apply({ kind: 'setLink', url: url.url, text });
    editor.apply({ kind: 'select', paragraph: context.index, from: end, to: end });
    this.converted = { steps: 1, paragraph: context.index, offset: end };
  }

  /** A character was typed: if it finishes a Markdown shortcut, turns what was typed into formatting; else autocorrects it (see autocorrect.ts). */
  private typedShortcut(editor: Editor, typed: string): void | Promise<void> {
    if (typed.length !== 1) return;
    const known = this.converted;
    const markdown = this.markdownShortcut(editor, typed);
    return this.converted !== known ? markdown : this.autoCorrected(editor, typed);
  }

  /** Smart quotes, dashes, symbols, capital letters and links as the user types (as Word and Google Docs do). */
  private autoCorrected(editor: Editor, typed: string): void | Promise<void> {
    const rules = live.autoCorrect;
    if (!AUTOCORRECT_KEYS.some((key) => rules[key])) return;
    const context = this.shortcutContext(editor, false);
    if (!context || context.code) return;
    const { profile, index, before } = context;
    const [at] = editor.ordered();
    const end = before.length;
    const select = (from: number, to: number) => editor.apply({ kind: 'select', paragraph: index, from, to });
    // What is typed in code is left as typed.
    const inCode = () => !!this.formats?.read(...editor.ordered(), editor.paragraphs(), editor.pending).marks?.code;
    const language = () => paragraphLanguageOf(at.paragraph, documentLanguageOf(editor), paragraphText(at.paragraph));
    if (typed === ' ' && rules.links) {
      const url = urlAt(before);
      if (url && formatAllows(profile, { kind: 'insertLink' } as Action) && !editor.linkAt(at.paragraph, url.start + 1, false) && !inCode()) {
        select(url.start, url.start + url.text.length);
        editor.apply({ kind: 'setLink', url: url.url, text: url.text });
        select(end, end);
        this.converted = { steps: 1, paragraph: index, offset: end };
        return;
      }
    }
    if (rules.ordinals && !/[\p{L}\p{N}]/u.test(typed)) {
      const span = ordinalAt(before, language());
      if (span && formatAllows(profile, { kind: 'toggleMark', mark: 'superscript' }) && !inCode()) {
        select(span.start, span.end);
        this.converted = { steps: 1, paragraph: index, offset: end };
        return this.formatSteps(editor, [{ kind: 'toggleMark', mark: 'superscript' }]).then(() => {
          select(end, end);
        });
      }
    }
    const fix = autoCorrect(before, typed, rules, language, { custom: live.replacements, words: spelling.words });
    if (!fix || inCode()) return;
    // Typing over the characters replaces them in one undoable step, which Backspace takes back.
    const replace = () => {
      const depth = editor.undoDepth;
      select(fix.from, fix.to);
      editor.apply({ kind: 'insertText', text: fix.text });
      const caret = end - (fix.to - fix.from) + fix.text.length;
      select(caret, caret);
      const steps = editor.undoDepth - depth;
      if (steps > 0) this.converted = { steps, paragraph: index, offset: end };
    };
    // A replacement the user wrote may have characters whose font page is not loaded yet (an emoji, say).
    const session = this.session;
    // Not only beyond CORE_TEXT: a core atlas's range is not every font's (Calibri has → but not ⇒, which a math page draws).
    if (session && /[^\u0000-\u009f]/.test(fix.text)) return session.ensurePages(fix.text).then(() => (this.closed ? undefined : replace()));
    replace();
  }

  /** The Markdown shortcuts: a character was typed that may finish one. */
  private markdownShortcut(editor: Editor, typed: string): void | Promise<void> {
    const context = this.shortcutContext(editor);
    if (!context) return;
    const { profile, line, code, index, before } = context;
    const end = before.length;
    const allows = (actions: Action[]) => actions.every((a) => formatAllows(profile, a));
    const select = (from: number, to: number) => editor.apply({ kind: 'select', paragraph: index, from, to });
    // A #tag is also finished by the punctuation after it (not a full stop: "#v1.2" goes on), and so is "[text](url)" (a full stop too).
    if ((TAG_ENDINGS.includes(typed) || typed === '.') && !code) {
      const link = linkShortcut(before.slice(0, -1)) ?? (typed === '.' ? null : tagShortcut(before.slice(0, -1)));
      if (link && allows([{ kind: 'insertLink' } as Action])) {
        select(link.start, end - 1);
        editor.apply({ kind: 'setLink', url: link.url, text: link.text });
        select(link.start + link.text.length + 1, link.start + link.text.length + 1);
        this.converted = { steps: 1, paragraph: index, offset: end };
      }
      return;
    }
    if (typed === ' ') {
      // A link (or a #tag) is made by the space after it: the text typed next then goes after the link, not into it.
      const link = code ? null : linkShortcut(before.slice(0, -1)) ?? wikiLinkShortcut(before.slice(0, -1)) ?? tagShortcut(before.slice(0, -1));
      if (link && allows([{ kind: 'insertLink' } as Action])) {
        select(link.start, end - 1);
        editor.apply({ kind: 'setLink', url: link.url, text: link.text });
        select(link.start + link.text.length + 1, link.start + link.text.length + 1);
        this.converted = { steps: 1, paragraph: index, offset: end };
        return;
      }
      const block = blockShortcut(before, line);
      if (!block || code || !allows(block.actions)) return;
      select(end - block.remove, end);
      editor.apply({ kind: 'delete', direction: 'backward' });
      this.converted = { steps: 1 + block.actions.length, paragraph: index, offset: end };
      return this.formatSteps(editor, block.actions);
    }
    if (code) return;
    // Marked text is only closed where it does not run into the word after the caret.
    const next = paragraphText(editor.ordered()[0].paragraph).charAt(end);
    if (/[\p{L}\p{N}]/u.test(next)) return;
    const span = inlineShortcut(before);
    if (!span) return;
    const mark: Action = span.mark === 'highlight' ? { kind: 'setHighlight', color: '#FFFF00' } : { kind: 'toggleMark', mark: span.mark };
    if (!allows([mark])) return;
    const inner = end - 2 * span.marker - span.start;
    if (before.slice(span.start, end).includes('\uFFFC')) return;
    select(end - span.marker, end);
    editor.apply({ kind: 'delete', direction: 'backward' });
    select(span.start, span.start + span.marker);
    editor.apply({ kind: 'delete', direction: 'backward' });
    select(span.start, span.start + inner);
    this.converted = { steps: 3, paragraph: index, offset: end };
    return this.formatSteps(editor, [mark]).then(() => {
      // What is typed next is not marked.
      select(span.start + inner, span.start + inner);
      editor.apply({ kind: 'formatText', format: unmark(span.mark) });
    });
  }

  /** The check box under a page point: a task item's box. */
  private checkboxHit(editor: Editor, page: Parameters<Editor['checkboxUnder']>[0], x: number, y: number): { paragraph: Paragraph; checked: boolean } | null {
    return editor.checkboxUnder(page, x, y);
  }

  /** A click on the check box of a task list item checks or unchecks it. The caret and selection stay where they were. */
  private checkboxClick(editor: Editor, click: Extract<Command, { kind: 'pointer' }>): Promise<void> | null {
    if (click.extend || (click.unit && click.unit !== 'character') || this.annotator || this.readOnly) return null;
    const profile = FORMATS[this.format as DocumentKind];
    if (!profile?.editable || !profile.lists) return null;
    const hit = this.checkboxHit(editor, click.page, click.x, click.y);
    if (!hit) return null;
    const selection = editor.selectionIds;
    const index = editor.paragraphs().indexOf(hit.paragraph);
    editor.apply({ kind: 'select', paragraph: index, from: 0, to: 0 });
    return this.formatSteps(editor, [{ kind: 'toggleList', list: hit.checked ? 'task' : 'taskDone', force: true }]).then(() => editor.setSelectionIds(selection));
  }

  /** Enter at the end of a word autocorrects it as a space would: "after" alone on its line becomes "After". */
  private correctBeforeEnter(editor: Editor): void {
    const rules = live.autoCorrect;
    if (!AUTOCORRECT_KEYS.some((key) => rules[key])) return;
    const context = this.shortcutContext(editor, false);
    if (!context || context.code) return;
    const [at] = editor.ordered();
    const language = () => paragraphLanguageOf(at.paragraph, documentLanguageOf(editor), paragraphText(at.paragraph));
    const fix = enterCorrection(context.before, rules, language, { custom: live.replacements, words: spelling.words });
    if (!fix || !CORE_TEXT.test(fix.text) || this.formats?.read(...editor.ordered(), editor.paragraphs(), editor.pending).marks?.code) return;
    const end = context.before.length;
    editor.apply({ kind: 'select', paragraph: context.index, from: fix.from, to: fix.to });
    editor.apply({ kind: 'insertText', text: fix.text });
    const caret = end - (fix.to - fix.from) + fix.text.length;
    editor.apply({ kind: 'select', paragraph: context.index, from: caret, to: caret });
  }

  /** Enter right after a #tag or a web address (not yet a link) makes it one, then the paragraph is split as usual. */
  private tagBeforeEnter(editor: Editor): void {
    const context = this.shortcutContext(editor);
    if (!context || context.code) return;
    const url = live.autoCorrect.links ? urlAt(`${context.before} `) : null;
    const link = url ?? tagShortcut(context.before);
    if (!link || !formatAllows(context.profile, { kind: 'insertLink' } as Action)) return;
    const [at] = editor.ordered();
    if (editor.linkAt(at.paragraph, link.start + 1, false)) return; // already a link
    const end = context.before.length;
    editor.apply({ kind: 'select', paragraph: context.index, from: link.start, to: end });
    editor.apply({ kind: 'setLink', url: link.url, text: link.text });
    editor.apply({ kind: 'select', paragraph: context.index, from: end, to: end });
  }

  /** Enter on a line of "---" or "```": a horizontal rule or a code block instead of a new paragraph. */
  private lineShortcut(editor: Editor): Promise<void> | null {
    const context = this.shortcutContext(editor);
    if (!context) return null;
    const [at] = editor.ordered();
    const text = paragraphText(at.paragraph);
    if (at.offset !== text.length) return null;
    const kind = lineShortcut(text, context.line);
    if (!kind) return null;
    const action: Action = kind === 'rule' ? { kind: 'insertHorizontalRule' } : { kind: 'insertCodeBlock' };
    if (!formatAllows(context.profile, action)) return null;
    const { index } = context;
    editor.apply({ kind: 'select', paragraph: index, from: 0, to: text.length });
    editor.apply({ kind: 'delete', direction: 'backward' });
    this.converted = { steps: 2, paragraph: index, offset: text.length };
    return this.formatSteps(editor, [action]).then(() => {
      // A rule that took the empty line's place: the caret goes on to the line after it.
      if (kind === 'rule' && editor.ordered()[0].paragraph.properties.borders?.bottom) editor.apply({ kind: 'move', to: 'right' });
    });
  }
}

/** Text made only of characters the core font atlases hold (see scripts/fonts/charset.txt). */
const CORE_TEXT = /^[\u0020-\u007e\u00a0-\u024f\u2000-\u218f\u2190-\u21ff]*$/;

/** What finishes a #tag besides a space. */
const TAG_ENDINGS = ',;:!?)]}';

/** The change that takes a mark off what is typed next. */
function unmark(mark: InlineShortcut['mark']): RunFormat {
  switch (mark) {
    case 'bold':
      return { bold: null, boldCs: null };
    case 'italic':
      return { italic: null, italicCs: null };
    case 'strikethrough':
      return { strike: null, doubleStrike: null };
    case 'highlight':
      return { highlight: null };
    default:
      return { style: null, fonts: null };
  }
}

/** Squiggles wait this long after the last keystroke for the word just typed. */
const SPELL_SETTLE_MS = 1000;
/** A word counts as just finished when the caret is within this many characters after it (a space, or a space and a mark). */
const SPELL_FINISHED_REACH = 2;

/** The words and grammar rules ignored in one document (Ignore All, Ignore Rule). */
interface Ignored {
  words: Set<string>;
  rules: Set<string>;
}
/** Words the user added to the dictionary, for every document. */
const spelling = { words: new Set<string>() };
/**
 * What is ignored with no document open here: a plain text file's, checked through `spellText`. Each open document keeps its own
 * (`OpenDocument.ignored`, docs/panes-stage-4.md step 11).
 */
let unopenedIgnored: Ignored = { words: new Set<string>(), rules: new Set<string>() };
/** The ignored words and rules the dictionaries hold now: each check first takes those of what it checks (`useIgnored`). */
let ignoring: Ignored | null = null;

/** Checks from here on are of text with these ignored: the dictionaries take its words, unless they already have them. */
function useIgnored(ignored: Ignored): void {
  if (ignoring === ignored) return;
  ignoring = ignored;
  const words = [...ignored.words];
  for (const dictionary of loadedDictionaries.values()) dictionary.setIgnored(words);
}
/** What is underlined as the user types. */
const live = { spelling: true, grammar: true, autoFormat: true, autoCorrect: { ...AUTOCORRECT_DEFAULTS }, replacements: new Map<string, string>() };

/** The autocorrect rules that are on, and the user's replacement list. */
function setAutoCorrect(wire: Extract<WireCommand, { kind: 'autoCorrect' }>): void {
  live.autoCorrect = wire.options;
  live.replacements = new Map(wire.replacements);
}
const dictionaries = new Map<SpellLanguage, Promise<Dictionary>>();
const loadedDictionaries = new Map<SpellLanguage, Dictionary>();
/** Changes when what counts as a mistake does, so checked paragraphs are checked again. */
let spellVersion = 0;
const checked = new WeakMap<object, { text: string; version: number; documentLang: SpellLanguage | Unchecked; issues: TextIssue[] }>();

/** The language a document is in, for text that doesn't say: kept while its beginning is unchanged. */
const documentLanguages = new WeakMap<Editor, { declared: string | undefined; sample: string; locale: string; language: SpellLanguage | Unchecked }>();

function documentLanguageOf(editor: Editor): SpellLanguage | Unchecked {
  const declared = editor.doc.styles.defaultRunProperties?.lang?.val;
  let sample = '';
  for (const paragraph of editor.paragraphs()) {
    sample += `${paragraphText(paragraph)}\n`;
    if (sample.length >= 4000) break;
  }
  const locale = getLocale();
  const known = documentLanguages.get(editor);
  if (known && known.declared === declared && known.sample === sample && known.locale === locale) return known.language;
  const language = documentLanguage(declared, () => sample, locale);
  documentLanguages.set(editor, { declared, sample, locale, language });
  return language;
}

/** The language of a paragraph (see spelling/languages.ts). */
function paragraphLanguageOf(paragraph: Parameters<typeof paragraphText>[0], documentLang: SpellLanguage | Unchecked, text = paragraphText(paragraph)): SpellLanguage | Unchecked {
  return paragraphLanguage(runPropertiesAt(paragraph, 0)?.lang?.val, text, documentLang);
}

/**
 * What is wrong in a paragraph: kept until its text (or what counts as wrong) changes. A paragraph
 * in a language whose dictionary isn't loaded yet has nothing wrong for now, and `needs` says so.
 */
function issuesOf(paragraph: Parameters<typeof paragraphText>[0], documentLang: SpellLanguage | Unchecked, needs: (language: SpellLanguage) => void): TextIssue[] {
  const text = paragraphText(paragraph);
  const known = checked.get(paragraph);
  if (known && known.text === text && known.version === spellVersion && known.documentLang === documentLang) return known.issues;
  const language = paragraphLanguageOf(paragraph, documentLang, text);
  if (language === 'none') return [];
  const dictionary = loadedDictionaries.get(language);
  if (!dictionary) {
    needs(language);
    return [];
  }
  const issues = checkText(text, language, dictionary, live);
  checked.set(paragraph, { text, version: spellVersion, documentLang, issues });
  return issues;
}

/** What is wrong in a text, with the dictionary of its language (the grammar rules are English). */
function checkText(text: string, language: SpellLanguage, dictionary: Dictionary, what: { spelling: boolean; grammar: boolean }): TextIssue[] {
  return findIssues(text, { dictionary, grammar: what.grammar && language === 'en', ignoredRules: ignoring?.rules }).filter((i) => what.spelling || i.kind !== 'spelling');
}

/** Answers a `spellText`: the lines are checked in their own languages (the file's, unless a line says another), once the dictionaries are in. */
async function spellText(message: Extract<ToWorker, { type: 'spellText' }>): Promise<void> {
  const documentLang = documentLanguage(undefined, () => message.sample, getLocale());
  const languages = message.texts.map((text) => paragraphLanguage(undefined, text, documentLang));
  let loading = false;
  for (const language of new Set(languages)) {
    if (language === 'none' || loadedDictionaries.has(language)) continue;
    try {
      await loadDictionary(language);
    } catch {
      loading = true;
    }
  }
  // A plain text file has no document here: what is ignored in it is what was sent with none open.
  useIgnored(unopenedIgnored);
  const issuesAt = (index: number): { issues: TextIssue[]; dictionary: Dictionary | null } => {
    const language = languages[index];
    const dictionary = language === 'none' ? null : (loadedDictionaries.get(language) ?? null);
    return { dictionary, issues: dictionary && language !== 'none' ? checkText(message.texts[index], language, dictionary, message) : [] };
  };
  if (message.at) {
    const { issues, dictionary } = issuesAt(message.at.index);
    const text = message.texts[message.at.index];
    const issue = issues.find((i) => i.start <= message.at!.offset && message.at!.offset <= i.end);
    post({ type: 'spellText', request: message.request, marks: [], issue: issue && dictionary ? describeIssue(text, issue, dictionary) : null, loading });
    return;
  }
  const marks = message.texts.map((_, i) => issuesAt(i).issues.map((m): TextMark => ({ start: m.start, end: m.end, kind: m.kind === 'spelling' ? 0 : 1 })));
  post({ type: 'spellText', request: message.request, marks, issue: null, loading });
}

/** An issue with the sentence around it, and its suggestions, for the dialog or the menu. */
function describeIssue(text: string, issue: TextIssue, dictionary: Dictionary): SpellIssue {
  let sentenceStart = 0;
  for (const m of text.slice(0, issue.start).matchAll(/[.!?]["'”’)]*\s+/g)) sentenceStart = m.index + m[0].length;
  const before = text.slice(Math.max(sentenceStart, issue.start - 200), issue.start);
  const rest = /[.!?]["'”’)]*(?=\s|$)/.exec(text.slice(issue.end));
  const after = text.slice(issue.end, Math.min(rest ? issue.end + rest.index + rest[0].length : text.length, issue.end + 200));
  return { kind: issue.kind, before, text: issue.text, after, message: issue.message, suggestions: issue.kind === 'spelling' ? dictionary.suggest(issue.text) : issue.suggestions, rule: issue.rule };
}

/** A language's dictionary, read the first time something in it is checked. */
function loadDictionary(language: SpellLanguage): Promise<Dictionary> {
  let load = dictionaries.get(language);
  if (!load) {
    load = readDictionary(language).catch((error: unknown) => {
      // Try again next time.
      dictionaries.delete(language);
      throw error;
    });
    dictionaries.set(language, load);
  }
  return load;
}

async function readDictionary(language: SpellLanguage): Promise<Dictionary> {
  const file = DICTIONARY_FILES[language];
  const [aff, dic] = await Promise.all([fetch(`${DICTIONARY_BASE}${file}.aff`), fetch(`${DICTIONARY_BASE}${file}.dic`)]);
  if (!aff.ok || !dic.ok) throw new Error('the dictionary could not be loaded');
  const affix = new Uint8Array(await aff.arrayBuffer());
  // Some dictionaries are not UTF-8 (German is ISO 8859-1): the .aff says which.
  const decoder = new TextDecoder(affixEncoding(affix));
  const dictionary = Dictionary.parse(decoder.decode(affix), decoder.decode(await dic.arrayBuffer()), { smallWords: language === 'en' ? ENGLISH_SMALL_WORDS : undefined });
  dictionary.accept(...APP_WORDS[language], ...spelling.words);
  dictionary.setIgnored([...(ignoring?.words ?? [])]);
  loadedDictionaries.set(language, dictionary);
  return dictionary;
}

/** Words to treat as spelled correctly in every document, from now on. */
async function acceptSpelling(words: string[]): Promise<void> {
  for (const word of words) spelling.words.add(word);
  spellVersion++;
  for (const dictionary of loadedDictionaries.values()) dictionary.accept(...words);
  // A dictionary still being read takes them when it is done (it reads `spelling.words`).
}

/** What is ignored from now on in a document (or, with none, in a plain text file): a new set, so it is taken at the next check. */
function ignoreSpelling(words: string[], rules: string[]): Ignored {
  spellVersion++;
  // A dictionary still being read takes the words of what is checked when it is done (it reads `ignoring`).
  return { words: new Set(words), rules: new Set(rules) };
}

/** The documents open here, by the number the page gave each (docs/panes-stage-3.md: one per document pane). */
const documents = new Map<number, OpenDocument>();
/** The document opened last: what a message about the open document that names none is about. */
let latest: OpenDocument | null = null;
/** The open document numbered `doc`, if it is open. */
const openDoc = (doc: number): OpenDocument | null => documents.get(doc) ?? null;
/** The documents a message is about: the one it names, or every one when it names none (a page with one document). */
const docsFor = (doc: number | undefined): OpenDocument[] => (doc === undefined ? [...documents.values()] : documents.has(doc) ? [documents.get(doc)!] : []);

/** Leaves a document's room, stops what it is doing and forgets it. */
function drop(entry: OpenDocument): void {
  entry.leave();
  entry.controller.abort();
  documents.delete(entry.doc);
  if (latest === entry) latest = [...documents.values()].at(-1) ?? null;
}

/**
 * Opens a document. Everything up to the first `await` happens at once, as the message is handled: the new document is open from
 * then on, so the messages sent after this one find it. `replaces`: the document it takes the place of (in the same pane), which is
 * dropped; every other document when it names none, as a page with one document has it.
 */
async function open(doc: number, source: DocumentSource, requestedRoom?: RoomOptions, keepRoom?: boolean, version?: number, readOnly = false, replaces?: number, pdfPassword?: string, again?: 'changed' | 'same', theirs = false): Promise<void> {
  // Read-only from the start: never in a room (there is no one to edit it with).
  if (readOnly) requestedRoom = undefined;
  const replaced = docsFor(replaces);
  // The same picture or drawing, changed: it keeps its room (when alone in it) rather than leaving and joining again.
  const carried = keepRoom && !readOnly ? (replaced.at(-1)?.handOverRoom() ?? null) : null;
  const left = again ? (replaced.at(-1)?.shownBefore() ?? null) : null;
  // The same document, opened again as its room answered late: it goes on from that answer.
  const joined = replaced.at(-1)?.handOverJoined(requestedRoom) ?? null;
  for (const entry of replaced) drop(entry);
  const entry = new OpenDocument(doc);
  entry.viewOnly = readOnly;
  entry.theirs = theirs;
  if (pdfPassword !== undefined) entry.pdfPassword = pdfPassword;
  documents.set(doc, entry);
  latest = entry;
  // It starts with nothing ignored (`OpenDocument.ignored`): the page sends what is ignored in it once it is open.
  if (carried) entry.takeRoom(carried);
  // It could not keep it (it was being handed over): the page joins again once the document is next saved.
  else if (keepRoom) post({ type: 'roomGone', doc });
  const joinedStart = joined && entry.takeJoined(joined);
  let roomMs = 0;
  let embedsMs = 0;
  try {
    const fonts = await fontsReady;
    const t0 = performance.now();
    const loaded = await load(source, fonts);
    if (entry.closed) return;
    await entry.unlock(loaded);
    if (entry.closed) return;
    // In a room the first person's embeds go to the others with the document (a picture's bytes are in the file the room starts from).
    if (loaded.document && loaded.lens === 'md') {
      entry.storedEmbeds = shownEmbeds(loaded.document.body);
      const asked = performance.now();
      await showEmbeds(loaded.document, fonts, doc);
      embedsMs = performance.now() - asked;
      if (entry.closed) return;
    }
    entry.format = loaded.lens;
    entry.origin = loaded.origin;
    entry.extensions = loaded.extensions;
    entry.original = loaded.original;
    entry.pagesCurrent = loaded.pagesCurrent;
    const name = loaded.name;
    // Shown as PDF: the original's own pages, even when its text has since been edited as
    // something else (the page is told, to say that the edits aren't on them).
    if (loaded.lens === 'pdf' && loaded.original) {
      const pdfClient = carried?.clientId ?? crypto.randomUUID().slice(0, 8);
      const pdfRoom = carried ? undefined : requestedRoom;
      // Others in the room: the pages open from the room's file, not ours.
      let source = loaded;
      let start: RoomStart | null = null;
      if (pdfRoom) {
        const asked = performance.now();
        start = await entry.joinWithin(pdfRoom, pdfClient, pdfRoom.wait ?? OPEN_JOIN_MS);
        roomMs = performance.now() - asked;
        if (entry.closed) return;
        if (start?.kind === 'room') {
          source = await load({ kind: 'wdoc', name: loaded.name, bytes: start.bytes.slice().buffer }, fonts);
          await entry.unlock(source);
          if (entry.closed) return;
        }
      }
      return await openPdf(entry, source, fonts, t0, { start, client: pdfClient, roomMs, ...(carried && { version: version ?? null }) });
    }
    // A PDF edited as anything else is reflowed into a flowing document the first time.
    let document = loaded.document ?? (await reflow(loaded.original!, loaded.extensions, async () => editFontsFor(await fonts)));
    // Rooms share the document itself, so any format edited through it can be in one. A picture is the exception: its pixels are not
    // edited together, but the shapes drawn over it (its layers) are, in a room of their own kind.
    const layered = isLayeredFormat(entry.format);
    const room = carried ? undefined : requestedRoom;
    const readMs = performance.now() - t0;
    if (entry.closed) return;
    const clientId = (carried ?? joined)?.clientId ?? crypto.randomUUID().slice(0, 8);
    // The room's document says what everyone edits it as (a person who joined by a link starts from a blank Word one).
    const adopt = async (shared: { lens: Format; origin: Format; extensions: Extensions }, from: WordDocument): Promise<void> => {
      entry.format = shared.lens;
      entry.origin = shared.origin;
      entry.extensions = await withDrawingText(from, shared.lens, shared.extensions);
    };
    let start: RoomStart | null = null;
    if (room) {
      const asked = performance.now();
      start = joinedStart ?? (await entry.joinWithin(room, clientId, room.wait ?? OPEN_JOIN_MS));
      roomMs = performance.now() - asked;
      if (entry.closed) return;
      if (start?.kind === 'room') {
        if (layered) {
          // A picture's or drawing's room: everyone starts from the room's copy of the picture and its shapes.
          const shared = await load({ kind: 'wdoc', name, bytes: start.bytes.slice().buffer }, fonts);
          document = shared.document!;
          entry.extensions = shared.extensions;
        } else {
          // Someone else is already editing: everyone starts from the room's copy, not ours.
          const shared = await readRoomDocument(start.bytes);
          document = await WordDocument.read(shared.docx);
          await adopt(shared, document);
        }
      }
    }
    // Operations need paragraph ids and normalized content: set up before layout sees the document.
    const replica = new Replica(document, { clientId });
    const session = await LayoutSession.create(document, fonts);
    if (entry.closed) return;
    entry.document = document;
    // A picture another person added is fetched from the room when it is first needed.
    document.fetchPart = (part) => entry.fetchRoomMedia(part);
    entry.replica = replica;
    entry.fromRoom = start?.kind === 'room';
    replica.onTransaction = (transaction) => {
      entry.changes++;
      entry.journalEdit(transaction.ops);
      if (transaction.ops.some((op) => op.type === 'insertBlocks')) entry.bindEmbeds(); // (an embed pasted, or put back)
    };
    // Inside every edit: a fault in what follows the changes shown must never stop the edit itself.
    replica.onMapping = (mapping) => {
      try {
        entry.reviewMoved(mapping);
      } catch (e) {
        console.error(e);
      }
    };
    entry.session = session;
    entry.setFlow(entry.ownFlow);
    entry.editor = new Editor(replica, session);
    entry.formats = new FormatReader(document);
    // A picture's shapes (its layers), or the nodes of a drawing others are editing, are set up before the room's messages are handled.
    if (isPictureFormat(entry.format)) await entry.setupLayers(clientId);
    else if (isVectorFormat(entry.format) && start?.kind === 'room') await entry.ensureVector();
    entry.ready();
    if (left) entry.openedAgain(left, again === 'same');
    if (start) entry.net!.ready(start);
    // Opened again in place of itself (watching, it was saved): the room may let it be changed now.
    if (carried) entry.net?.refreshed(version);
    // A book: what its reading place is kept under (the same text on every device, whatever file it came in). Told before
    // any page is sent, so the page can open the book at its place rather than at its first page.
    if (entry.book) {
      const key = await bookKey(entry.editor.paragraphs().map(paragraphText));
      if (entry.closed) return;
      post({ type: 'book', doc, key });
    }
    post({ type: 'opened', doc, name, format: entry.format, annotating: false, outdated: false });
    if (entry.layers) entry.postShapes();
    // (The room's copy, or the file's: what it shows of a document encrypted since.)
    if (entry.fromRoom) entry.storedEmbeds = shownEmbeds(document.body);
    void entry.hideEmbeds();
    // The drawing's nodes have ids of their own now: the editor is given them, so that what it changes is named as the room names it.
    if (entry.vectorLayers) entry.postVector(true);
    await entry.pump();
    if (entry.closed) return;
    post({ type: 'done', doc, pages: session.pages.length, timings: { read: readMs - embedsMs, embeds: embedsMs, room: roomMs, ...session.timings }, ...(start?.kind === 'room' && { fromRoom: true }) });
  } catch (e) {
    if (entry.closed) return;
    console.error(e);
    post({ type: 'error', doc, message: (e as Error).message });
  } finally {
    // Failed, or stopped for another: what waits on it is answered as for no document.
    entry.setUpDone();
  }
}

/** Opens a PDF's own pages for marking up, in a room (`options.start`) if it is in one: the file it opens from is the room's. */
async function openPdf(
  entry: OpenDocument,
  source: Loaded,
  fonts: FontSet,
  t0: number,
  options: { start: RoomStart | null; client: string; roomMs: number; /** Opened again in place of itself (see `open`): the version it is. */ version?: number | null },
): Promise<void> {
  const { openPdfView, PdfAnnotator } = await import('../formats/handlers/pdf.ts');
  const view = await openPdfView(source.original!, fonts, { annotations: source.extensions.pdf?.annotations, fields: source.extensions.pdf?.fields, edits: source.extensions.pdf?.edits, editFonts: await editFontsFor(fonts) });
  const readMs = performance.now() - t0;
  if (entry.closed) return;
  // What it is edited as comes from the file it opens from (a person who joined by a link starts as Word).
  entry.format = source.lens;
  entry.origin = source.origin;
  entry.extensions = source.extensions;
  entry.original = source.original;
  entry.pagesCurrent = source.pagesCurrent;
  entry.document = source.document; // kept as it is, for saving
  entry.pdf = { view, bytes: source.original! };
  const annotator = new PdfAnnotator(view, undefined, source.original);
  entry.annotator = annotator;
  entry.ready();
  if (options.start) entry.net!.ready(options.start);
  if (options.version !== undefined) entry.net?.refreshed(options.version ?? undefined);
  post({ type: 'opened', doc: entry.doc, name: source.name, format: 'pdf', annotating: true, outdated: !!source.document && !source.pagesCurrent });
  const bodyMs = await entry.pumpPdf();
  if (entry.closed) return;
  post({ type: 'done', doc: entry.doc, pages: view.pageCount, timings: { read: readMs - options.roomMs, embeds: 0, room: options.roomMs, fonts: 0, body: bodyMs, headers: 0 } });
}

async function media(doc: number, request: number, part: string): Promise<void> {
  let bytes: ArrayBuffer | null = null;
  try {
    const open = openDoc(doc);
    // After the document has loaded and the commands sent before (a picture just put in) have run.
    const turn = open?.turn();
    if (turn) await turn;
    if (open?.pdf) bytes = (await open.pdf.view.media(part))?.slice().buffer ?? null;
    else if (open?.document) bytes = (await open.document.media(part)).slice().buffer;
  } catch {
    bytes = null;
  }
  post({ type: 'media', request, bytes }, bytes ? [bytes] : []);
}

/** The font files edits to a PDF need, fetched as asked for (see formats/pdfFonts.ts). */
async function editFontsFor(fonts: FontSet) {
  const { EditFonts } = await import('../formats/handlers/pdf.ts');
  return new EditFonts(fonts, fontFile);
}

/** The document's extensions, with the PDF's annotations and form fields as they are now when its pages are shown. */
function currentExtensions(open: OpenDocument): Extensions {
  if (!open.annotator) return open.extensions;
  return { ...open.extensions, pdf: { annotations: [...open.annotator.annotations], fields: [...open.annotator.fields], edits: [...open.annotator.edits] } };
}

/** The time now as a document property (W3CDTF, to the second, in UTC). */
const now = (): string => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

/** The whole open document as a .wdoc, to be edited as `lens` (default: as now) when next opened. */
async function save(doc: number, request: number, lens?: Format, caughtUp = false): Promise<void> {
  const open = openDoc(doc);
  try {
    // Asked for while the document was loading, or with commands still to run: once they have.
    const turn = open?.doc === doc ? open.turn() : null;
    if (turn) await turn;
    if (caughtUp && !(await (open?.net?.caughtUp ?? true))) throw new Error('its room was lost');
    taskLog.begin('save');
    if (open?.doc !== doc || (!open.document && !open.original)) throw new Error(t('app.documentNotOpen'));
    await open.hideEmbeds();
    // Pictures others added that haven't been needed yet are brought in, so the file holds them all.
    await open.document?.fetchMissingMedia();
    taskLog.begin('save');
    // A document changed since it was opened records when.
    if (open.document && open.edited) open.document.properties.modified = now();
    // What the body holds is known exactly: the edits up to this one, read in the same synchronous stretch as it is written. What is written
    // after it (styles, comments, properties) may hold later edits too, which replace rather than add, so replaying those is harmless.
    let seq = open.journalSeq;
    // The undo steps, like `seq`, as the body is written: they fit exactly what it holds.
    let undo: string | null | undefined = null;
    // Taken before the write: a change made while it is written counts as after it.
    const changes = open.changes;
    let extensions = currentExtensions(open);
    // Converted to another format, a PDF locked with a password is no longer kept: the converted document is its text (reflowed now
    // if it wasn't yet), which opens without the password. Converted back to PDF, it is made from that text.
    const unlocking = !!lens && lens !== 'pdf' && !!open.original && !!open.pdfLock && open.pdfLock.password !== '';
    let reflowed: WordDocument | null = null;
    if (unlocking) {
      if (!open.document) reflowed = await reflow(open.original!, extensions, async () => editFontsFor(await fontsReady));
      const { pdf: _pdf, ...rest } = extensions;
      extensions = rest;
    }
    const document = open.document ?? reflowed;
    const bytes = await writeWdoc({
      manifest: { version: WDOC_VERSION, lens: lens ?? open.format, origin: open.origin, pagesCurrent: !unlocking && open.pagesCurrent && !open.edited },
      document: document
        ? await document.write({
            onBody: () => {
              seq = open.journalSeq;
              undo = open.undoForSave();
              if (open.format === 'md') open.storedEmbeds = shownEmbeds(document.body);
            },
          })
        : null,
      ...(unlocking ? { original: null } : await open.storedPdf(extensions)),
      // (Of the document after it is written: the words of the file it came from fit one that changed meanwhile as well.)
      extensions: await storedExtensions(document, extensions),
    });
    const buffer = bytes.slice().buffer;
    post({ type: 'saved', request, bytes: buffer, seq, changes, ...(undo !== undefined && { undo, doc }) }, [buffer]);
  } catch (e) {
    // The steps read for this save never reached the page: the next save sends them again rather than "unchanged".
    if (open?.doc === doc) open.undoVersion = -1;
    post({ type: 'saved', request, bytes: null, error: (e as Error).message });
  }
}

/** What `source` holds with edits put in it, as a .wdoc: for edits made on top of a copy that isn't the one stored any more. */
async function journalCopy(request: number, source: DocumentSource, batches: Operation[][]): Promise<void> {
  try {
    const loaded = await load(source, await fontsReady);
    if (!loaded.document) throw new Error(t('app.documentNotOpen'));
    const replica = new Replica(loaded.document);
    for (const ops of batches) replica.external(ops);
    const bytes = await writeWdoc({
      manifest: { version: WDOC_VERSION, lens: loaded.lens, origin: loaded.origin, pagesCurrent: false },
      document: await loaded.document.write(),
      original: loaded.original,
      extensions: await storedExtensions(loaded.document, loaded.extensions),
    });
    const buffer = bytes.slice().buffer;
    post({ type: 'saved', request, bytes: buffer }, [buffer]);
  } catch (e) {
    post({ type: 'saved', request, bytes: null, error: (e as Error).message });
  }
}

/** A document that is not open (its stored file) exported as a file of a format, leaving the open one alone. */
async function exportCopy(request: number, source: DocumentSource, to: Format, guarded?: string): Promise<void> {
  try {
    const fonts = await fontsReady;
    const loaded = await load(source, fonts);
    if (!loaded.document) throw new Error(t('app.documentNotOpen'));
    if (guarded !== undefined) await withholdEmbeds(loaded.document, embedWithheld({ from: guarded }));
    await loaded.document.fetchMissingMedia();
    const bytes = await exportDocument(loaded.document, loaded.extensions, to, fonts);
    const buffer = bytes.slice().buffer;
    post({ type: 'saved', request, bytes: buffer }, [buffer]);
  } catch (e) {
    post({ type: 'saved', request, bytes: null, error: (e as Error).message });
  }
}

/** What `source` (the library's `from`) holds without what it kept of documents that may not be shown in it, as a .wdoc: no bytes when it kept nothing. */
async function withheldCopy(request: number, source: DocumentSource, from: string, alike = false): Promise<void> {
  try {
    // Only a Markdown note shows any: nothing else has to be readable.
    const loaded = source.kind === 'wdoc' && (await wdocLens(new Uint8Array(source.bytes))) === 'md' ? await load(source, await fontsReady) : null;
    let buffer: ArrayBuffer | null = null;
    const hidden = async (document: WordDocument): Promise<boolean> => {
      if (!alike) return withholdEmbeds(document, embedWithheld({ from }));
      collapseAlike(document, await withheldEmbeds(shownEmbeds(document.body), embedWithheld({ from })));
      return true;
    };
    if (loaded?.document && loaded.lens === 'md' && (await hidden(loaded.document))) {
      const document = await loaded.document.write();
      buffer = (await writeWdoc({ manifest: { version: WDOC_VERSION, lens: loaded.lens, origin: loaded.origin, pagesCurrent: loaded.pagesCurrent }, document, original: loaded.original, extensions: await storedExtensions(loaded.document, loaded.extensions) })).slice().buffer;
    }
    post({ type: 'saved', request, bytes: buffer }, buffer ? [buffer] : []);
  } catch (e) {
    const damaged = source.kind === 'wdoc' && (await isDamaged(new Uint8Array(source.bytes)));
    post({ type: 'saved', request, bytes: null, error: (e as Error).message, ...(damaged && { damaged }) });
  }
}

/** Whether a .wdoc that something failed for can't be read at all, as opposed to one a newer app wrote, or a failure of the app's own. */
async function isDamaged(bytes: Uint8Array): Promise<boolean> {
  try {
    const { document } = await readWdoc(bytes);
    if (document) await WordDocument.read(document);
    return false;
  } catch (e) {
    return !(e instanceof NewerWdoc || (e instanceof RangeError && /alloc|memory/i.test(e.message)));
  }
}

/** The open document exported as a file of a format: only what that format can hold. */
async function exportAs(doc: number, request: number, to: Format, title?: string, unlocked = false): Promise<void> {
  try {
    const open = openDoc(doc);
    // Asked for while the document was loading, or with commands still to run: once they have.
    const turn = open?.doc === doc ? open.turn() : null;
    if (turn) await turn;
    if (open?.doc !== doc || (!open.document && !open.original)) throw new Error(t('app.documentNotOpen'));
    let bytes: Uint8Array;
    // A PDF whose text wasn't edited exports as the original, pages and all.
    await open.document?.fetchMissingMedia();
    // One locked with a password stays locked (unless it is only to print).
    if (to === 'pdf' && open.original && (!open.document || (open.pagesCurrent && !open.edited))) {
      bytes = await annotatedPdf(open.original, currentExtensions(open), async () => editFontsFor(await fontsReady));
      if (!unlocked) bytes = await lockedPdf(bytes, open.pdfLock);
    } else bytes = await exportDocument(open.document ?? (await reflow(open.original!, currentExtensions(open), async () => editFontsFor(await fontsReady))), open.extensions, to, await fontsReady, { title });
    const buffer = bytes.slice().buffer;
    post({ type: 'saved', request, bytes: buffer }, [buffer]);
  } catch (e) {
    post({ type: 'saved', request, bytes: null, error: (e as Error).message });
  }
}

/** The open picture's own file with its shapes and this person's steps over them (see `restoreLayerHistory`). */
async function pictureState(doc: number, request: number): Promise<void> {
  try {
    const open = openDoc(doc);
    if (open?.doc !== doc || !open.document) throw new Error(t('app.documentNotOpen'));
    const picture = await (await import('../formats/imageDoc.ts')).firstPicture(open.document);
    if (!picture) throw new Error(t('app.notImage'));
    const buffer = picture.image.bytes.slice().buffer;
    post({ type: 'pictureState', request, bytes: buffer, ...open.pictureState() }, [buffer]);
  } catch (e) {
    post({ type: 'pictureState', request, bytes: null, shapes: [], history: null, error: (e as Error).message });
  }
}

/** The open picture's own file, without the shapes drawn over it, answered like an export. */
async function pictureBase(doc: number, request: number): Promise<void> {
  try {
    const open = openDoc(doc);
    if (open?.doc !== doc || !open.document) throw new Error(t('app.documentNotOpen'));
    const picture = await (await import('../formats/imageDoc.ts')).firstPicture(open.document);
    if (!picture) throw new Error(t('app.notImage'));
    const buffer = picture.image.bytes.slice().buffer;
    post({ type: 'saved', request, bytes: buffer }, [buffer]);
  } catch (e) {
    post({ type: 'saved', request, bytes: null, error: (e as Error).message });
  }
}

/** Whether a command puts an equation in the document (an inserted one, or a paste that holds one). */
function commandHasMath(wire: WireCommand): boolean {
  if (wire.kind === 'insertContent') return containsMath(wire.content);
  if (wire.kind === 'pasteContent') return containsMath(wire.blocks);
  return false;
}

function containsMath(nodes: readonly { kind: string; [key: string]: any }[]): boolean {
  for (const node of nodes) {
    if (node.kind === 'raw') {
      if (isMathInline(node as Inline)) return true;
    } else {
      for (const key of ['children', 'rows', 'cells']) if (Array.isArray(node[key]) && containsMath(node[key])) return true;
    }
  }
  return false;
}

/** The text a command puts in the document (typing, IME commits, paste, replace). */
function commandText(wire: WireCommand): string {
  switch (wire.kind) {
    case 'insertText':
      return wire.text;
    case 'replaceAll':
      return wire.with;
    case 'setLink':
      return wire.text;
    case 'insertContent':
      return contentText(wire.content);
    case 'pasteContent':
      return contentText(wire.blocks);
    default:
      return '';
  }
}

/** The text of runs in content (inlines, or paragraphs and tables), however deep. */
function contentText(nodes: readonly { kind: string; [key: string]: any }[]): string {
  let text = '';
  const walk = (list: readonly { kind: string; [key: string]: any }[]) => {
    for (const node of list) {
      if (node.kind === 'run') for (const c of node.content) if (c.kind === 'text') text += c.text;
      if (node.children) walk(node.children);
      if (node.rows) walk(node.rows);
      if (node.cells) walk(node.cells);
    }
  };
  walk(nodes);
  return text;
}

/** Text without a language of its own is drawn in the catalog for the app's language. */
function setCjkLang(): Promise<void> {
  return fontsReady.then((fonts) => {
    const locale = getLocale();
    fonts.defaultCjkLang = locale.startsWith('zh-Hant') ? 'zh-Hant' : locale.startsWith('zh') ? 'zh-Hans' : locale.startsWith('ko') ? 'ko' : 'ja';
  });
}

/** Settles once the page's language is loaded; documents wait for it so their errors are translated. */
let localeReady: Promise<unknown> = Promise.resolve();

// A failure nothing is waiting on (a layout pass after an edit, say) is still reported: otherwise the
// pages would just stop changing, with nothing said.
self.onunhandledrejection = (event: PromiseRejectionEvent) => {
  console.error(event.reason);
  if (latest && !latest.closed) post({ type: 'error', doc: latest.doc, message: event.reason instanceof Error ? event.reason.message : String(event.reason) });
};

/** What the worker has been doing, so an edit can say what it waited behind (View › Debug › Edit times). */
const taskLog = new TaskLog();

/** Names a message for the task log: a command by its kind ("insert", "delete"...), anything else by its type. */
const taskName = (message: ToWorker): string => (message.type === 'command' ? message.command.kind : message.type);

/** Messages from the page not handled yet, in the order they were sent. */
const inbox: ToWorker[] = [];
/** An `open` is waiting for the page's language: the messages after it wait with it. */
let held = false;

self.onmessage = (event: MessageEvent<ToWorker>) => {
  inbox.push(event.data);
  if (!held) handleInbox();
};

/**
 * Handles the page's messages strictly in the order they were sent. Only the start of an `open`
 * holds the others up (see `open`): its loading and layout go on while later messages are handled,
 * and those for the new document find it, waiting for it to load where they need it.
 */
function handleInbox(): void {
  while (!held && inbox.length) {
    const message = inbox.shift()!;
    const handledAt = clock();
    taskLog.begin(taskName(message), handledAt);
    const waiting = message.type === 'command' && message.sentAt ? openDoc(message.doc) : null;
    if (waiting && message.type === 'command' && message.sentAt)
      waiting.waited = { ms: Math.max(0, handledAt - message.sentAt), behind: taskLog.within(message.sentAt, handledAt) };
    if (message.type === 'open') {
      // After the language (at start-up), so the document's errors and name are in it. A language
      // that failed to load leaves English, rather than the document never opening.
      held = true;
      void localeReady
        .catch(() => {})
        .then(() => {
          held = false;
          void open(message.doc, message.source, message.room, message.keepRoom, message.version, message.readOnly, message.replaces, message.pdfPassword, message.again, message.theirs);
          handleInbox();
        });
    } else {
      try {
        handle(message);
      } catch (e) {
        // One message going wrong mustn't stop the ones after it.
        console.error(e);
      }
    }
  }
}

function handle(message: Exclude<ToWorker, { type: 'open' }>): void {
  // The open document the message is about, for those that name one.
  const target = 'doc' in message && typeof message.doc === 'number' ? openDoc(message.doc) : null;
  switch (message.type) {
    case 'warm':
      void warmFonts();
      break;
    case 'locale':
      localeReady = loadLocale(message.locale).then(setCjkLang);
      break;
    case 'pointer':
      if (target) target.sendPointer(message.pointer);
      break;
    case 'joinRoom':
      if (target) void target.joinLate(message.room);
      break;
    case 'takeOver':
      if (target) target.takeOver();
      break;
    case 'roomReleased':
      if (target) target.released();
      break;
    case 'gaveToRoom':
      if (target) target.gaveToRoom(message.give, message.error);
      break;
    case 'leave':
      // Only the page going away asks this (main.ts, pagehide): it may be back in a moment, as a reloaded page.
      for (const entry of docsFor(message.doc)) entry.leave(true);
      break;
    case 'leaveRoom':
      if (target) target.leaveRoom();
      break;
    case 'hold':
      if (target) {
        target.held = message.on;
        if (!message.on) void target.hideEmbeds();
      }
      break;
    case 'close':
      for (const entry of docsFor(message.doc)) drop(entry);
      break;
    case 'a11y':
      screenReader = message.on;
      for (const entry of documents.values()) entry.sendSelection();
      break;
    case 'a11yPages':
      if (target) target.a11yPages(message.pages, message.headings);
      break;
    case 'marks':
      setFormattingMarks(message.on);
      for (const entry of documents.values()) entry.relayout();
      break;
    case 'reflow':
      if (message.focus !== undefined && message.focus !== focusBand) {
        focusBand = message.focus;
        for (const entry of docsFor(message.doc)) entry.sendSelection();
      }
      if (message.width === undefined) break;
      {
        const settings = { ...message, width: message.width };
        const targets = docsFor(message.doc);
        // A width that comes to the same pieces (a zoom while the column is narrower than the window) needs no new layout.
        const before = targets.map((entry) => ({ width: entry.flowWidth(), flow: entry.flow() }));
        // Named, a document (its pane's width) gets settings of its own; unnamed, they are every document's.
        if (message.doc === undefined) {
          setReflow(settings);
          for (const entry of targets) entry.setFlow(null);
        } else for (const entry of targets) entry.setFlow(withReflow(entry.flow(), settings));
        targets.forEach((entry, i) => {
          const was = before[i];
          const now = entry.flow();
          // A measure set or not also moves the text down (more room above it, as a reading page has).
          if (entry.flowWidth() === was.width && now.breaks === was.flow.breaks && (now.measure !== null) === (was.flow.measure !== null)) return;
          if (message.view) entry.holdView(message.view);
          entry.relayout();
        });
      }
      break;
    case 'media':
      void media(message.doc, message.request, message.part);
      break;
    case 'embedFile':
      embedAnswers.get(message.request)?.(message);
      break;
    case 'spellText':
      void spellText(message).catch((e: unknown) => {
        console.error(e);
        post({ type: 'spellText', request: message.request, marks: [], issue: null, loading: false });
      });
      break;
    case 'thesaurus':
      loadThesaurus().then(
        (thesaurus) => post({ type: 'thesaurus', request: message.request, result: thesaurus.lookUp(message.word) }),
        (e: unknown) => {
          console.error(e);
          post({ type: 'thesaurus', request: message.request, result: null, failed: true });
        },
      );
      break;
    case 'textAt':
      post({ type: 'textAt', request: message.request, place: target ? target.textAt(message.page, message.x, message.y) : null });
      break;
    case 'goTo':
      if (target) target.goTo(message.place);
      break;
    case 'appendText': {
      const { request, text } = message;
      if (!target) post({ type: 'appendText', request, done: false });
      else void target.appendText(text, message.until).then((done) => post({ type: 'appendText', request, done }));
      break;
    }
    case 'livePart':
      post({ type: 'livePart', request: message.request, part: target ? target.partAtCaret() : null });
      break;
    case 'outline':
      post({ type: 'outline', request: message.request, nodes: target ? target.outline() : null });
      break;
    case 'headings':
      post({ type: 'headings', request: message.request, headings: target ? target.headingsForPanel(message.places) : null });
      break;
    case 'ping':
      post({ type: 'pong', request: message.request });
      break;
    case 'view':
      if (target) target.setView(message.from, message.to);
      break;
    case 'linkAt':
      post({ type: 'linkAt', request: message.request, ...(target ? target.linkAt(message.page, message.x, message.y) : { url: null, text: '', checkbox: false }) });
      break;
    case 'command':
      // The settings are the worker's own (the dictionary, what is underlined), so they hold with no document open.
      if (!target && SETTINGS_COMMANDS.has(message.command.kind)) applySettings(message.command);
      if (target) {
        try {
          target.command(message.command);
        } catch (e) {
          // Keep editing possible: report, and put the selection somewhere valid.
          console.error(e);
          target.editor?.setSelectionIds(target.editor.selectionIds);
          target.sendSelection();
        }
      }
      break;
    case 'insertImage':
      if (target) target.insertImage(new Uint8Array(message.bytes), message.ext, message.width, message.height, message.description);
      break;
    case 'shapes':
      if (target) target.setShapes(message.shapes, message.base);
      break;
    case 'shapesStep':
      if (target) target.stepShapes(message.action);
      break;
    case 'vectorScene':
      if (target) target.setVectorScene(message.scene, message.base);
      break;
    case 'vectorStep':
      if (target) target.stepVector(message.action);
      break;
    case 'replacePicture':
      if (target) target.replacePicture(new Uint8Array(message.bytes), message.ext, message.aspect);
      break;
    case 'putDrawing':
      if (target) target.putDrawing(message.svg, new Uint8Array(message.png), message.width, message.height, message.description, message.replace);
      break;
    case 'save':
      void save(message.doc, message.request, message.lens, message.caughtUp);
      break;
    case 'restoreUndo':
      if (target) target.restoreUndo(message.undo);
      break;
    case 'replayJournal':
      if (target) target.replayJournal(message.batches);
      break;
    case 'exportCopy':
      void exportCopy(message.request, message.source, message.to, message.guarded);
      break;
    case 'withheldCopy':
      void withheldCopy(message.request, message.source, message.from, message.alike);
      break;
    case 'guardEmbeds':
      guarding = message.on;
      for (const entry of documents.values()) void entry.hideEmbeds();
      break;
    case 'journalCopy':
      void journalCopy(message.request, message.source, message.batches);
      break;
    case 'convert':
      void exportAs(message.doc, message.request, message.to, message.title, message.unlocked);
      break;
    case 'pictureBase':
      void pictureBase(message.doc, message.request);
      break;
    case 'pictureState':
      void pictureState(message.doc, message.request);
      break;
    case 'restoreLayerHistory':
      if (target) target.restoreLayerHistory(message.history);
      break;
    case 'changedSince':
      void (target ? target.changedSince(message.source) : Promise.resolve(null))
        .catch((e: unknown) => {
          console.error(e);
          return null;
        })
        .then((result) => post({ type: 'changedSince', request: message.request, result }));
      break;
    case 'clearSince':
      target?.clearSince();
      break;
    case 'outsideChanges':
      target?.outsideChanges(message.begin);
      break;
    case 'goToSince':
      post({ type: 'goneToSince', request: message.request, result: target ? target.goToSince(message.backward) : null });
      break;
    case 'showRemoved':
      target?.setShowRemoved(message.on);
      break;
    case 'acceptChange':
      target?.acceptChange(message.all);
      break;
    case 'rejectChange':
      target?.rejectChange(message.all);
      break;
    case 'refresh':
      void (target ? target.refresh(message.source, message.view, message.changes, message.undoable, message.quiet) : Promise.resolve(false))
        .catch((e: unknown) => {
          console.error(e);
          return false;
        })
        .then((done) => post({ type: 'refreshed', request: message.request, ok: done !== false, ...(done === 'typed' && { typed: true }) }));
      break;
  }
}

/** #rrggbb as RGB 0–1. */
function parseHex(css: string): [number, number, number] | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec(css);
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
