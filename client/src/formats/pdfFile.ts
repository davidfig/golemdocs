// A PDF document as a file (its original with what was done to its pages written in), or reflowed into a flowing
// document. What Download gives (the layout worker) and what the vault puts on disk (the convert worker) are the same
// file. The PDF code is fetched only for a PDF that has something to write in, is reflowed, or is locked with a password.
// A locked PDF stays locked: it is opened decrypted (`openOriginal`) and written encrypted again as it was (`lockedPdf`,
// see pdfUnlock.ts). One that needs a password is also kept written in and locked again (`lockedWrittenPdf`), while the
// password is known, for what has none to write it in with (`storedPdfFile`).

import { sha256Hex, type WordDocument } from '@golemdocs/docx';
import type { EditFonts } from './pdfFonts.ts';
import type { PdfLock } from './pdfUnlock.ts';
import type { Extensions, Wdoc } from './wdoc.ts';
import { mayBeEncrypted } from './source.ts';

/** Thrown when a locked PDF is opened without the password that opens it (the page asks for it first: see main.ts `unlockPdf`). */
export class PdfPasswordNeeded extends Error {}

/**
 * A PDF's original as it is opened: decrypted with `password` (the empty one when none was asked for: a PDF locked by its
 * owner only) if it is encrypted, with what saving it locked again needs. Throws `PdfPasswordNeeded` when the password does not open it.
 */
export async function openOriginal(original: Uint8Array, password = ''): Promise<{ plain: Uint8Array; lock: PdfLock | null }> {
  if (!mayBeEncrypted(original)) return { plain: original, lock: null };
  const { unlockOriginal } = await import('./handlers/pdf.ts');
  const opened = await unlockOriginal(original, password);
  if (!opened) throw new PdfPasswordNeeded('the PDF needs its password');
  return opened;
}

/** `bytes` (the original, or a file written from it) as it is kept and downloaded: locked again as the original was, when it was. `remember`: the original. */
export async function lockedPdf(bytes: Uint8Array, lock: PdfLock | null, remember = false): Promise<Uint8Array> {
  if (!lock) return bytes;
  const { lockPdf } = await import('./handlers/pdf.ts');
  return lockPdf(bytes, lock, remember);
}

/**
 * The PDF file of a stored original and what was done to it, when nobody is there to give its password (the vault, a download of a
 * document that isn't open): written in and locked again for one that opens without a password. One that needs a password can't be
 * written in here: it is the copy written in while it was open (`lockedWritten`, see `lockedWrittenPdf`) when that was made from this
 * original and this markup, and otherwise the locked original as it is.
 */
export async function storedPdfFile(original: Uint8Array, extensions: Extensions, editFonts: () => Promise<EditFonts>, lockedWritten?: Wdoc['lockedWritten']): Promise<Uint8Array> {
  let opened: Awaited<ReturnType<typeof openOriginal>>;
  try {
    opened = await openOriginal(original);
  } catch (e) {
    if (!(e instanceof PdfPasswordNeeded)) throw e;
    if (lockedWritten && lockedWritten.from === (await lockedWrittenKey(original, extensions))) return lockedWritten.bytes.slice();
    return original.slice();
  }
  return lockedPdf(await annotatedPdf(opened.plain, extensions, editFonts), opened.lock);
}

/** What a locked PDF's written-in copy is made from: the original as it is kept (locked) and the markup over it, hashed. */
export async function lockedWrittenKey(storedOriginal: Uint8Array, extensions: Extensions): Promise<string> {
  const { annotations, fields, edits } = extensions.pdf ?? {};
  return sha256Hex(new TextEncoder().encode((await sha256Hex(storedOriginal)) + JSON.stringify([annotations ?? null, fields ?? null, edits ?? null])));
}

/**
 * A PDF locked with a password, open (`plain`, decrypted with its `lock`), with its markup written in and locked again: what
 * `storedPdfFile` gives for it later, when there is no password. Null when its markup is the file's own (there is nothing to write
 * in: the locked original is that file already) or it opens without a password (it can be written in without one).
 */
export async function lockedWrittenPdf(plain: Uint8Array, lock: PdfLock | null, extensions: Extensions, editFonts: () => Promise<EditFonts>): Promise<Uint8Array | null> {
  if (!lock || lock.password === '') return null;
  const { annotations, fields, edits } = extensions.pdf ?? {};
  if (!annotations && !fields && !edits?.length) return null;
  const { PdfDocument, readAnnotations, readFields } = await import('./handlers/pdf.ts');
  if (!edits?.length) {
    // The same markup as the file's own (an open PDF keeps what it read from the file until it is changed).
    const own = PdfDocument.load(plain);
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    if ((!annotations || same(annotations, readAnnotations(own))) && (!fields || same(fields, readFields(own)))) return null;
  }
  return lockedPdf(await annotatedPdf(plain, extensions, editFonts), lock);
}

/**
 * The original PDF with the document's annotations, form fields and edits written in. Markup and
 * fields go in as an incremental update (the original bytes, then the changes); edits to the page's
 * own content are written in full, so that what they removed isn't left in the file behind them.
 * The original itself when there is nothing to write. `editFonts` is only asked for when there are edits
 * (the fonts they set text in are written into the file, from their font files).
 */
export async function annotatedPdf(original: Uint8Array, extensions: Extensions, editFonts: () => Promise<EditFonts>): Promise<Uint8Array> {
  const { annotations, fields, edits } = extensions.pdf ?? {};
  if (!annotations && !fields && !edits?.length) return original.slice();
  const { PdfDocument, applyAnnotations, applyEdits, applyFields } = await import('./handlers/pdf.ts');
  const doc = PdfDocument.load(original);
  if (annotations) applyAnnotations(doc, annotations);
  if (fields) applyFields(doc, fields);
  if (edits?.length) {
    const fonts = await editFonts();
    await fonts.ensure(edits);
    applyEdits(doc, edits, fonts.options);
    return doc.save();
  }
  return doc.save({ incremental: true });
}

/**
 * A PDF reflowed into a flowing document, its markup annotations carried into the text, and its edits in it (text as edited,
 * redactions taken out). `editFonts`, when given, sets an edit's new characters in the fonts the page shows them in.
 */
export async function reflow(original: Uint8Array, extensions: Extensions, editFonts?: () => Promise<EditFonts>): Promise<WordDocument> {
  const { pdfToDocument, markupToDocument, PdfDocument, readAnnotations } = await import('./handlers/pdf.ts');
  const edits = extensions.pdf?.edits;
  let editOptions;
  if (edits?.length && editFonts) {
    const fonts = await editFonts();
    await fonts.ensure(edits);
    editOptions = fonts.options;
  }
  const document = await pdfToDocument(original, { edits, editOptions });
  const pdf = PdfDocument.load(original);
  markupToDocument(document, pdf, extensions.pdf?.annotations ?? readAnnotations(pdf));
  return document;
}
