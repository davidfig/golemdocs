// A note as the text an AI app reads and changes: a Markdown document as its whole Markdown, a text file as it is. Only these can be
// changed (write.ts). The reading, writing and merging of Markdown are the app's own (client/src/formats), the same the desktop vault uses
// when an agent edits a .md file there, so a change made here keeps what Markdown can't say: colours, fonts, pictures, comments' dates.

import { WordDocument, ZipArchive, isPlainText, type Block } from '@golemdocs/docx';
import { isSealed } from '@golemdocs/ops';
import { documentToMarkdown, isWdoc, markdownToDocument, mergeMarkdownWdoc, readWdoc, splitFrontMatter, WDOC_VERSION, writeWdoc } from './appFormats.js';
import { MAX_MODEL_BYTES, MAX_PART_BYTES, xmlSize } from './text.ts';

export interface Note {
  text: string;
  /** It is the app's own document, which can't say all that Markdown can: a code block's language, a line break alone, a comment in the text. */
  app?: true;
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

/** Cells the tables of a note may come to as Markdown, where every row is filled up to the widest: a small file can ask for hundreds of millions. */
const MAX_TABLE_CELLS = 200_000;

function tableCells(blocks: readonly Block[]): number {
  let cells = 0;
  for (const block of blocks) {
    if (block.kind === 'wrapper') cells += tableCells(block.children);
    if (block.kind !== 'table') continue;
    let widest = 1;
    let rows = 0;
    for (const row of block.rows) {
      if (row.kind !== 'row') continue;
      rows++;
      let width = 0;
      for (const cell of row.cells) {
        if (cell.kind !== 'cell') continue;
        width += Math.max(1, cell.properties.gridSpan ?? 1);
        cells += tableCells(cell.children);
      }
      widest = Math.max(widest, width);
    }
    cells += rows * widest;
  }
  return cells;
}

function textNote(bytes: Uint8Array): Note {
  // Anything but UTF-8 throws: it could not be written back as it was.
  const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const bom = decoded.startsWith('\ufeff') ? '\ufeff' : '';
  const own = decoded.slice(bom.length);
  // Shown with plain line ends, and written back with the file's when they are all alike.
  const windows = own.includes('\r\n') && !/(^|[^\r])\n/.test(own);
  return {
    text: windows ? own.replaceAll('\r\n', '\n') : own,
    with: async (text) => new TextEncoder().encode(bom + (windows ? text.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n') : text)),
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
  if (tableCells(document.body) > MAX_TABLE_CELLS) return null;
  const body = documentToMarkdown(document);
  const front = wdoc.extensions.md?.frontMatter;
  return {
    app: true,
    text: front === undefined ? body : `---\n${front}\n---\n\n${body}`,
    async with(text) {
      const merged = await mergeMarkdownWdoc(bytes, text);
      if (!merged) throw new Error('not a Markdown document');
      return merged;
    },
  };
}

/**
 * The file for a new note: its text as it was given, as the account keeps a Markdown file someone uploads. The app makes its own document
 * of it when the person changes it there; made here, that would lose what such a document can't say (`Note.app`).
 */
export async function newNote(name: string, text: string): Promise<Uint8Array> {
  const plain = new TextEncoder().encode(text);
  // Text that starts as another kind of file does ("PK", "%PDF") would be taken for one.
  return isPlainText(plain) ? plain : appNote(name, text);
}

/** The file the app itself saves for a note with this text. */
export async function appNote(name: string, text: string): Promise<Uint8Array> {
  if (!isMarkdownName(name)) return new TextEncoder().encode(text);
  const { frontMatter, body } = splitFrontMatter(text);
  const document = await (await markdownToDocument(body)).write();
  return writeWdoc({ manifest: { version: WDOC_VERSION, lens: 'md', origin: 'md', pagesCurrent: false }, document, original: null, extensions: frontMatter === null ? {} : { md: { frontMatter } } });
}
