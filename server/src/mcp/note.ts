// A note as the text an AI app reads and changes: a Markdown document as its whole Markdown, a text file as it is. Only these can be
// changed (write.ts). The reading, writing and merging of Markdown are the app's own (client/src/formats), the same the desktop vault uses
// when an agent edits a .md file there, so a change made here keeps what Markdown can't say: colours, fonts, pictures, comments' dates.

import { WordDocument, ZipArchive, isPlainText } from '@golemdocs/docx';
import { isSealed } from '@golemdocs/ops';
import { isWdoc, markdownFile, markdownToDocument, mergeMarkdownWdoc, readWdoc, splitFrontMatter, WDOC_VERSION, writeWdoc } from './appFormats.js';
import { MAX_TABLE_CELLS, cellsIn, modestSource } from './proportion.ts';
import { MAX_MODEL_BYTES, MAX_PART_BYTES, xmlSize } from './text.ts';

export interface Note {
  text: string;
  /** The file with `text` in place of the note's own. */
  with(text: string): Promise<Uint8Array>;
}

export const isMarkdownName = (name: string): boolean => /\.(md|markdown)$/i.test(name);
export const isNoteName = (name: string): boolean => isMarkdownName(name) || /\.txt$/i.test(name);

/** The note in a file, or null when it is another kind of file, or one too large or damaged to take apart. */
export async function openNote(bytes: Uint8Array, name: string): Promise<Note | null> {
  if (!isNoteName(name) || isSealed(bytes)) return null;
  try {
    if (isPlainText(bytes)) return textNote(bytes);
    return isMarkdownName(name) && isWdoc(bytes) ? await markdownNote(bytes) : null;
  } catch (error) {
    console.error('opening a note failed:', error instanceof Error ? error.name : 'unknown error');
    return null;
  }
}

function textNote(bytes: Uint8Array): Note {
  // Anything but UTF-8 throws: it could not be written back as it was.
  const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const bom = decoded.startsWith('\ufeff') ? '\ufeff' : '';
  const ends = lineEnds(decoded.slice(bom.length));
  return { text: ends.text, with: async (text) => new TextEncoder().encode(bom + ends.back(text)) };
}

/** A text shown with plain line ends, and written back with its own when they are all alike. */
function lineEnds(own: string): { text: string; back(text: string): string } {
  const windows = own.includes('\r\n') && !/(^|[^\r])\n/.test(own);
  return {
    text: windows ? own.replaceAll('\r\n', '\n') : own,
    back: (text) => (windows ? text.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n') : text),
  };
}

async function markdownNote(bytes: Uint8Array): Promise<Note | null> {
  // Sizes first, as in text.ts: nothing is inflated or built that is out of proportion.
  const { entries } = ZipArchive.read(bytes);
  for (const entry of entries.values()) if (entry.size > MAX_PART_BYTES) return null;
  const inner = entries.get('document.docx');
  if (!inner || xmlSize(ZipArchive.read(await inner.read()).entries.values()) > MAX_MODEL_BYTES) return null;
  const wdoc = await readWdoc(bytes);
  if (!wdoc.document || wdoc.delimited || wdoc.manifest.lens !== 'md') return null;
  const document = await WordDocument.read(wdoc.document);
  if (cellsIn(document.body) > MAX_TABLE_CELLS) return null;
  const file = await markdownFile(document, modestSource(wdoc.extensions));
  const bom = file.startsWith('\ufeff') ? '\ufeff' : '';
  const ends = lineEnds(file.slice(bom.length));
  return {
    text: ends.text,
    async with(text) {
      const merged = await mergeMarkdownWdoc(bytes, bom + ends.back(text));
      if (!merged) throw new Error('not a Markdown document');
      return merged;
    },
  };
}

/**
 * The file for a new note: its text as it was given, as the account keeps a Markdown file someone uploads. The app makes its own document
 * of it when the person changes it there.
 */
export async function newNote(name: string, text: string): Promise<Uint8Array> {
  const plain = new TextEncoder().encode(text);
  // Text that starts as another kind of file does ("PK", "%PDF") would be taken for one.
  if (isPlainText(plain)) return plain;
  const made = await appNote(name, text);
  return (isWdoc(made) && (await mergeMarkdownWdoc(made, text))) || made;
}

/** The document the app makes of a note with this text, without the text itself (as versions before 0.71.3 stored it): it reads back as the app would write it. */
export async function appNote(name: string, text: string): Promise<Uint8Array> {
  if (!isMarkdownName(name)) return new TextEncoder().encode(text);
  const { frontMatter, body } = splitFrontMatter(text);
  const document = await (await markdownToDocument(body)).write();
  return writeWdoc({ manifest: { version: WDOC_VERSION, lens: 'md', origin: 'md', pagesCurrent: false }, document, original: null, extensions: frontMatter === null ? {} : { md: { frontMatter } } });
}
