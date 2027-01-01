// What a document's file in R2 holds. The app saves its own .wdoc (a ZIP with the document as
// `document.docx` inside, see client/src/formats/wdoc.ts) under the document's key, and what the
// server reads of a document (its search index, its search by meaning) needs the .docx in it.

import { ZipArchive, writeZip } from '@golemdocs/docx';

/** The first entry of a .wdoc, and what it holds. */
const WDOC_MIME = 'application/x-golem-document';
/** The Markdown file's own text, kept beside its document (see client/src/formats/markdownKept.ts). */
const SOURCE = 'extensions/mdSource.json';

export interface MarkdownExtensions {
  md?: { frontMatter?: string };
  mdSource?: { text: string };
}

/**
 * The .docx in a stored file: the one inside a .wdoc, or the bytes themselves when it is a plain .docx
 * (or anything else, for the reader to refuse). Null for a .wdoc with no flowing document in it (a PDF
 * that hasn't been turned into one): it has no text for the server to read.
 */
export async function storedDocx(bytes: Uint8Array): Promise<Uint8Array | null> {
  let zip: ZipArchive;
  try {
    zip = ZipArchive.read(bytes);
  } catch {
    return bytes;
  }
  const mime = zip.entries.get('mimetype');
  if (!mime || (await mime.text()) !== WDOC_MIME) return bytes;
  const document = zip.entries.get('document.docx');
  return document ? document.read() : null;
}

/**
 * A stored file with its document replaced by `docx`. A .wdoc keeps everything else it has (the format the document is
 * edited as, its extensions) exactly as it was, but a Markdown file's own text, which `source` brings up to the new document (without it, or
 * when it can't, the text goes: what was taken out of the document would stay in it); a plain .docx (or anything that isn't a .wdoc) is just replaced.
 */
export async function replaceStoredDocx(stored: Uint8Array, docx: Uint8Array, source?: (extensions: MarkdownExtensions) => Promise<string | null>): Promise<Uint8Array> {
  let zip: ZipArchive;
  try {
    zip = ZipArchive.read(stored);
  } catch {
    return docx;
  }
  const mime = zip.entries.get('mimetype');
  if (!mime || (await mime.text()) !== WDOC_MIME) return docx;
  const json = async (name: string) => (zip.entries.has(name) ? JSON.parse(await zip.entries.get(name)!.text()) : undefined);
  let text: string | null = null;
  if (source && zip.entries.has(SOURCE)) {
    try {
      text = await source({ md: await json('extensions/md.json'), mdSource: await json(SOURCE) });
    } catch (error) {
      console.error('bringing a note’s own text up to date failed:', error instanceof Error ? error.name : 'unknown error');
    }
  }
  return writeZip(
    [...zip.entries.values()].flatMap((entry): Parameters<typeof writeZip>[0] => {
      // The document is already compressed (a .docx is a ZIP), so it is stored.
      if (entry.name === 'document.docx') return [{ name: entry.name, data: docx, compress: false }];
      if (entry.name !== SOURCE) return [{ name: entry.name, entry }];
      return text === null ? [] : [{ name: SOURCE, data: new TextEncoder().encode(JSON.stringify({ text }, null, 2)) }];
    }),
  );
}
