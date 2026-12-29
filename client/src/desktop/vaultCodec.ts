// What a document is on disk. The account keeps each document as the app's own container (a .wdoc: the whole
// document as Word, plus what the format it is edited as can say that Word cannot). The vault holds the result instead,
// the file any other program opens: `Notes.md` is Markdown, `Report.docx` Word, `Scan.pdf` the PDF with its annotations,
// form fields and edits written in (a PDF locked with a password stays locked: see `storedPdfFile`), `Photo.png` the picture with its layers drawn into it. The account keeps how it got
// there (the layers, the original PDF, the edits), so a file changed on disk replaces the document, which the account
// keeps a version of, and comes back as just that file: a picture without layers, a PDF that is its own original.
//
// Going out reads the container and writes the model in the format the file's name asks for; coming back reads the
// file with that format's reader and wraps it again. A plain Word file is kept as it is both ways (the same shortcut
// `writeRoomDocument` takes), so Word files are byte for byte what was put there. The account may also hold a document
// as the file it was uploaded as (a Markdown file never saved since): its bytes are told apart the way the app tells
// them apart when it opens one (`sourceFromFile`), and a file already in the format asked for goes out unchanged. That
// is also how a format the app reads but cannot write (`.doc`, BMP, HEIC) goes out until the app has saved it; after
// that it is written as what the app edits it as (Word, PNG, JPEG), under the same name.
//
// A Markdown file changed on disk is merged into the document it was written from rather than read afresh, so the
// document keeps what Markdown can't say (colours, fonts, pictures, comments' dates) wherever the edit didn't reach.
//
// A CSV or TSV file is kept as it is. One with a layout (column widths and the like) is kept in the container with it
// (formats/wdocDelimited.ts): the vault gets the file, byte for byte, and a file changed on disk replaces the file and keeps the layout.
//
// Text formats need no fonts. A PDF (laid out, or with its text edited) and a picture or drawing of a page of text do: the
// app's fonts are loaded the first time one asks, as the layout worker loads them (`VaultFonts`).

import { WordDocument } from '@golemdocs/docx';
import type { FontSet } from '@golemdocs/layout';
import { fontFile, loadAppFonts } from '../formats/appFonts.ts';
import { exportDocument, importDocument, isFormat, type Format } from '../formats/convert.ts';
import { withDrawingText } from '../formats/drawingText.ts';
import { reflow, storedPdfFile } from '../formats/pdfFile.ts';
import { sourceFromFile } from '../formats/source.ts';
import { delimitedWdoc, isWdoc, readWdoc, writeWdoc, WDOC_VERSION, type Extensions } from '../formats/wdoc.ts';
import { vaultFormat, vaultKind, vaultMaps, vaultMerges } from './vaultFormats.ts';
import { isMediaName } from '../media/mediaFiles.ts';
import { isConversation } from '../chat/conversation.ts';

export { vaultFormat };

/** The app's fonts, for the formats that draw or lay out text. */
export interface VaultFonts {
  fonts(): Promise<FontSet>;
  /** A font file at a path relative to the manifest (for text set in a PDF edit). */
  file(path: string): Promise<Uint8Array>;
}

let appFonts: Promise<FontSet> | null = null;

/** The fonts as the app serves them, loaded once, the first time they are needed. */
const APP_FONTS: VaultFonts = {
  // A manifest that could not be fetched (offline) is asked for again next time.
  fonts: () => (appFonts ??= loadAppFonts().catch((error: unknown) => ((appFonts = null), Promise.reject(error)))),
  file: fontFile,
};

/** The formats whose writers may measure or draw text. */
const DRAWN: ReadonlySet<Format> = new Set<Format>(['pdf', 'png', 'jpeg', 'webp', 'gif', 'svg', 'svgz']);

const hasExtensions = (extensions: Extensions): boolean => Object.values(extensions).some((value) => value && Object.keys(value).length);

/** Writes the model as `format`, with the fonts only when the format may need them. */
async function write(document: WordDocument, extensions: Extensions, format: Format, fonts: VaultFonts): Promise<Uint8Array> {
  return exportDocument(document, extensions, format, DRAWN.has(format) ? await fonts.fonts() : (undefined as never));
}

async function editFonts(fonts: VaultFonts) {
  const { EditFonts } = await import('../formats/handlers/pdf.ts');
  return new EditFonts(await fonts.fonts(), fonts.file);
}

/** The file to put in the vault for a document the account stores as `stored`, named `name`. Null if its format is not kept. */
export async function toVaultFile(stored: Uint8Array, name: string, fonts: VaultFonts = APP_FONTS): Promise<Uint8Array | null> {
  // Audio and video are kept as the files themselves.
  if (isMediaName(name)) return stored;
  const format = vaultFormat(name);
  if (!format) {
    // A name that says nothing (vaultMapped.ts): text goes as it is, and a text document kept in the container as its text.
    if (vaultMaps(name, stored)) return stored;
    if (!vaultMaps(name) || !isWdoc(stored)) return null;
    const { manifest, document, extensions } = await readWdoc(stored);
    return manifest.lens === 'txt' && document ? write(await WordDocument.read(document), extensions, 'txt', fonts) : null;
  }
  const kind = sourceFromFile(name, stored.slice().buffer)?.kind;
  if (kind === 'docx') {
    // Plain Word bytes (also what a room that ended leaves under another name).
    if (format === 'docx') return stored;
    return write(await WordDocument.read(stored), {}, format, fonts);
  }
  if (kind !== 'wdoc') {
    // The file as it was uploaded, in the format its name says.
    if (kind === vaultKind(name)) return stored;
    if (!kind || !isFormat(kind)) return null;
    const { document, extensions } = await importDocument(kind, stored);
    return write(document, extensions, format, fonts);
  }
  const wdoc = await readWdoc(stored);
  if (wdoc.delimited) {
    if (format === wdoc.manifest.lens) return wdoc.delimited;
    const { document, extensions } = await importDocument(wdoc.manifest.lens, wdoc.delimited);
    return write(document, extensions, format, fonts);
  }
  // A PDF whose text was not edited is its pages: the original with what was done to them. Download gives the same file (see `exportAs` in layoutWorker.ts).
  // One locked with a password stays locked: without the password nothing can be written into it here, so it goes out as the copy
  // written in while it was open (`Wdoc.lockedWritten`), or the locked original when there is none.
  if (format === 'pdf' && wdoc.original && (!wdoc.document || wdoc.manifest.pagesCurrent)) return storedPdfFile(wdoc.original, wdoc.extensions, () => editFonts(fonts), wdoc.lockedWritten);
  let document: WordDocument;
  if (wdoc.document) document = await WordDocument.read(wdoc.document);
  else if (wdoc.original) document = await reflow(wdoc.original, wdoc.extensions, () => editFonts(fonts)); // a PDF not reflowed yet, kept as another format
  else return null;
  if (format === 'docx' && wdoc.document && !hasExtensions(wdoc.extensions)) return wdoc.document;
  const extensions = await withDrawingText(document, wdoc.manifest.lens, wdoc.extensions);
  return write(document, extensions, format, fonts);
}

/**
 * The bytes for the account from a vault file named `name`. Throws if the name is not a format the vault keeps. `previous` is what
 * the account stores now (`keepsLayout`): a CSV or TSV file's layout stays with the new file, and a Markdown file is merged into it.
 */
export async function fromVaultFile(file: Uint8Array, name: string, previous?: Uint8Array): Promise<Uint8Array> {
  if (isMediaName(name)) return file;
  const format = vaultFormat(name);
  if (!format) {
    if (vaultMaps(name, file)) return file;
    throw new Error(`not a file the vault keeps: ${name}`);
  }
  const kind = vaultKind(name);
  // Word, and what the app reads but cannot write (`.doc`, BMP, HEIC), go in as they are, as an upload of them would: the app
  // opens them so and saves them as what it edits them as.
  if (format === 'docx' || (kind === 'image' && !/\.(png|jpe?g|webp|gif)$/i.test(name))) return file;
  // A workbook, CSV or TSV too: the account keeps them as the files themselves, edited in the grid.
  if (format === 'csv' || format === 'tsv') {
    const layout = previous && isWdoc(previous) ? await readWdoc(previous).then((wdoc) => wdoc.extensions.csv?.layout, () => undefined) : undefined;
    return layout ? delimitedWdoc(file, format, layout) : file;
  }
  // A deck too: the account keeps the .pptx itself, edited in the slides editor.
  if (format === 'xlsx' || format === 'pptx') return file;
  // A PDF becomes its own original: what was done to the one before it is in the file now.
  if (format === 'pdf') return writeWdoc({ manifest: { version: WDOC_VERSION, lens: 'pdf', origin: 'pdf', pagesCurrent: true }, document: null, original: file, extensions: {} });
  // A conversation with an AI model is kept as its Markdown, as the chat view writes it (docs/ai-chat.md).
  if (format === 'md' && isConversation(new TextDecoder().decode(file))) return file;
  // A Markdown file is merged into the document it was written from, so what Markdown can't hold (colours, fonts, pictures...)
  // stays everywhere the edit didn't reach (formats/markdownMerge.ts).
  if (format === 'md' && previous && isWdoc(previous)) {
    // With the Markdown reader and writer, in their chunk.
    const { mergeMarkdownWdoc } = await import('../formats/markdown.ts');
    const merged = await mergeMarkdownWdoc(previous, file).catch(() => null);
    if (merged) return merged;
  }
  const { document, extensions } = await importDocument(format, file);
  return writeWdoc({ manifest: { version: WDOC_VERSION, lens: format, origin: format, pagesCurrent: false }, document: await document.write(), original: null, extensions });
}

/**
 * What the account should store for a document that changed there while its file changed on disk: `theirs` (as stored) with what the file
 * says differently (`mine`) from the one both last agreed on (`base`). Null when the two can't be told apart with confidence, as they changed
 * the same words, or the format isn't merged: the caller keeps both.
 */
export async function mergeVaultFiles(base: Uint8Array, mine: Uint8Array, theirs: Uint8Array, name: string): Promise<Uint8Array | null> {
  const format = vaultFormat(name);
  if (!format || !vaultMerges(name)) return null;
  const decoder = new TextDecoder();
  if (format === 'md' && [base, mine, theirs].some((bytes) => isConversation(decoder.decode(bytes)))) return null;
  let account: Uint8Array = theirs;
  if (!isWdoc(theirs) && format !== 'docx') {
    // Plain Word bytes under another name, or the file as it was uploaded: as the app would store it, to compare like with like.
    if (sourceFromFile(name, theirs.slice().buffer)?.kind === 'docx') account = await writeWdoc({ manifest: { version: WDOC_VERSION, lens: format, origin: format, pagesCurrent: false }, document: theirs, original: null, extensions: {} });
    else account = await fromVaultFile(theirs, name);
  }
  // The files as changes to the account's document, so what the format can't hold (colours, fonts...) is the same in all three.
  const from = await fromVaultFile(base, name, account);
  const changed = await fromVaultFile(mine, name, from);
  const { mergeStored } = await import('../formats/merge.ts');
  const merged = await mergeStored(from, changed, account);
  if (merged) return merged;
  const lines = async (stored: Uint8Array) => textLines(await toVaultFile(stored, name));
  const [b, m, t] = [await lines(from), await lines(changed), await lines(account)];
  return b && m && t && alreadyIn(b, m, t) ? theirs : null;
}

/** A text file's lines, but for empty ones; null for a file that isn't text (Word, EPUB...). */
function textLines(file: Uint8Array | null): string[] | null {
  if (!file || file.includes(0)) return null;
  return new TextDecoder()
    .decode(file)
    .split(/\r?\n/)
    .filter((line) => line.trim());
}

/**
 * Whether the account has all of the file's changes already: this very merge was sent before (the app ended then, or another computer that
 * shares the folder made it). Every line the file added is there, every one it took out is gone, and those both have are in the same order.
 */
export function alreadyIn(base: readonly string[], mine: readonly string[], theirs: readonly string[]): boolean {
  const [inBase, inMine, inTheirs] = [new Set(base), new Set(mine), new Set(theirs)];
  const added = mine.filter((line) => !inBase.has(line));
  const removed = base.filter((line) => !inMine.has(line));
  if (!added.length && !removed.length) return false;
  if (!added.every((line) => inTheirs.has(line)) || removed.some((line) => inTheirs.has(line))) return false;
  const shared = mine.filter((line) => inTheirs.has(line));
  const there = theirs.filter((line) => inMine.has(line));
  return shared.length === there.length && shared.every((line, i) => line === there[i]);
}
