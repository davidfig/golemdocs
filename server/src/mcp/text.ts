// A stored document as text for an AI app to read (tools.ts): Word documents and everything the app keeps as one (Markdown,
// ODT, HTML...) as light Markdown, plain text files as they are, and a PDF's extracted text. Nothing here is
// ever written back (notes that can be changed are read by note.ts), so this keeps what matters for reading (headings, lists, tables) and not the formatting.

import { WordDocument, ZipArchive, isPlainText, paragraphSegments, paragraphsIn, type Block, type Paragraph, type Segment, type ZipEntry } from '@golemdocs/docx';
import { isSealed } from '@golemdocs/ops';
import { PdfDocument, extractText, withinBudget } from '@golemdocs/pdf';

/** Why a document has no text to give. `sealed` is an encrypted file: it is refused by its bytes too, whatever its row says. */
export type NoText = 'sealed' | 'unsupported' | 'too-large' | 'unreadable';

/** `partial`: some of it could not be read, besides what `limit` cut off. */
export type DocumentText = { text: string; partial?: true } | { none: NoText };

// A Worker has 128 MB of memory for everything it is doing, and a small file can hold a great deal once inflated, by accident or on
// purpose. So nothing is inflated before its size is known to be reasonable, and a PDF gets a budget.
/** Most a part of a file may inflate to. */
export const MAX_PART_BYTES = 12 * 1024 * 1024;
/** A Word document with more XML than this is read by its text alone (`xmlText`): the model of it takes some 45 times the memory. */
export const MAX_MODEL_BYTES = 512 * 1024;
/** A PDF is loaded afresh after this much, because it holds on to every page it has inflated. */
const PDF_FRESH_BYTES = 16 * 1024 * 1024;
/** What reading a PDF may use: enough for the first pages of any ordinary one when searching, and for a long book when it is asked for. */
const PDF_SEARCH = { bytes: 24 * 1024 * 1024, tokens: 600_000 };
const PDF_READ = { bytes: 64 * 1024 * 1024, tokens: 5_000_000 };
/** And one page of it: a page's operations are all in memory at once. */
const PDF_PAGE = { bytes: 8 * 1024 * 1024, tokens: 250_000 };

class TooLarge extends Error {
  override name = 'TooLarge';
}

/** The part, if it isn't too large to inflate. */
function modest(entry: ZipEntry, most = MAX_PART_BYTES): ZipEntry {
  if (entry.size > most) throw new TooLarge();
  return entry;
}

const WDOC_MIME = 'application/x-golem-document';

const isPdf = (bytes: Uint8Array): boolean => bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;

/** A plain text file's text: UTF-8, UTF-16 with a byte order mark, or else Windows-1252. `part`: it may stop in the middle of a character. */
function plainText(bytes: Uint8Array, part = false): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: part });
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** A Word document as light Markdown: headings, list items and table rows marked, everything else as its words. */
export function documentMarkdown(doc: WordDocument): string {
  const segments = new Map<Paragraph, Segment>();
  const all = paragraphSegments(doc);
  paragraphsIn(doc.body).forEach((p, i) => segments.set(p, all[i]!));
  const line = (p: Paragraph): string => {
    const segment = segments.get(p);
    if (!segment) return '';
    const level = /^heading ([1-6])$/i.exec(segment.style ?? '')?.[1];
    if (level && segment.text.trim()) return `${'#'.repeat(Number(level))} ${segment.text}`;
    return segment.list ? `${segment.list === 'bullet' ? '-' : '1.'} ${segment.text}` : segment.text;
  };
  const out: string[] = [];
  const walk = (blocks: readonly Block[]): void => {
    for (const block of blocks) {
      if (block.kind === 'paragraph') out.push(line(block));
      else if (block.kind === 'wrapper') walk(block.children);
      else if (block.kind === 'table') {
        for (const row of block.rows) {
          if (row.kind !== 'row') continue;
          const cells = row.cells.flatMap((cell) => (cell.kind === 'cell' ? [paragraphsIn(cell.children).map((p) => segments.get(p)?.text ?? '').join(' ')] : []));
          out.push(`| ${cells.join(' | ')} |`);
        }
      }
    }
  };
  walk(doc.body);
  return out.join('\n');
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unescape = (text: string): string =>
  text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(lt|gt|amp|quot|apos));/gi, (_, decimal?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name.toLowerCase()]!;
    const code = decimal ? Number(decimal) : parseInt(hex!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

/** The words of a Word document's XML, a paragraph to a line, without building the document: for searching, and for very long ones. */
export function xmlText(xml: string, limit = Infinity): string {
  let out = '';
  // Inside mc:Fallback is a second copy of what came before it.
  let fallback = 0;
  // No part of this can look further than the next `<`, so it takes one pass whatever the file holds.
  for (const [tag, text, heading, blank] of xml.matchAll(/<w:t(?: [^<>]*)?>([^<]*)|<w:pStyle w:val="Heading([1-6])"|<w:(tab|br|cr)(?: [^<>]*)?\/>|<\/w:p>|<\/?mc:Fallback>/g)) {
    if (tag === '<mc:Fallback>') fallback++;
    else if (tag === '</mc:Fallback>') fallback--;
    else if (fallback > 0) continue;
    else if (text !== undefined) out += unescape(text);
    else if (heading) out += `${'#'.repeat(Number(heading))} `;
    else if (blank) out += blank === 'tab' ? '\t' : ' ';
    else out += '\n';
    if (out.length > limit) break;
  }
  return out;
}

/** How much of a Word file could be read as XML, whatever it is called: a picture hardly shrinks in a ZIP, and XML does. */
export function xmlSize(entries: Iterable<ZipEntry>): number {
  let xml = 0;
  for (const entry of entries) if (/\.(xml|rels)$/i.test(entry.name) || entry.size > 2 * entry.raw.length) xml += entry.size;
  return xml;
}

/** A Word document's text: as Markdown when there is a use for that, or else just its words. */
async function wordText(bytes: Uint8Array, limit: number, searching: boolean): Promise<string> {
  const { entries } = ZipArchive.read(bytes);
  if (!searching && xmlSize(entries.values()) <= MAX_MODEL_BYTES) return documentMarkdown(await WordDocument.read(bytes));
  const body = entries.get('word/document.xml');
  return body ? xmlText(await modest(body).text(), limit) : '';
}

/** A PDF's text, page by page, up to about `limit` characters. */
function pdfText(bytes: Uint8Array, limit: number, searching: boolean): DocumentText {
  const left = { ...(searching ? PDF_SEARCH : PDF_READ) };
  let short = false;
  /** Runs one step on its share of the budget, and takes what it used off the whole. */
  const step = <T>(run: () => T): T => {
    const given = { bytes: Math.min(left.bytes, PDF_PAGE.bytes), tokens: Math.min(left.tokens, PDF_PAGE.tokens) };
    const share = { ...given };
    try {
      return withinBudget(share, run);
    } finally {
      if (share.tokens < 0 || share.bytes <= 0) short = true;
      left.bytes -= given.bytes - share.bytes;
      left.tokens -= given.tokens - share.tokens;
    }
  };
  let loadedAt = left.bytes;
  let pdf: PdfDocument | null = step(() => PdfDocument.load(bytes));
  let out = '';
  let partial = false;
  let words = false;
  let pages = step(() => pdf!.pages);
  const count = pages.length;
  for (let i = 0; i < count && out.length < limit && left.tokens > 0; i++) {
    let text = '';
    try {
      // What a page ran out of its share on (a font the next one uses) is remembered as damaged, so the next starts afresh.
      if (short || loadedAt - left.bytes > PDF_FRESH_BYTES) {
        pdf = null;
        pages = [];
        loadedAt = left.bytes;
        pdf = step(() => PdfDocument.load(bytes));
        pages = step(() => pdf!.pages);
      }
      short = false;
      text = step(() => extractText(pages[i]!)).text;
    } catch {
      // One bad page doesn't lose the rest.
      partial = true;
    }
    // Said in the text, so that nobody takes a part for the whole.
    if (short) partial = true;
    if (text.trim()) words = true;
    const note = short && !searching ? '\n[This page has too much on it to read all of it here.]' : '';
    out += `${out ? '\n\n' : ''}[Page ${i + 1}]\n${text}${note}`;
    if (left.tokens <= 0 && i + 1 < count) partial = true;
    if (left.tokens <= 0 && !searching && i + 1 < count) out += `\n\n[Pages ${i + 2} to ${count} could not be read here: the PDF is too large.]`;
  }
  // A scan: pictures of pages, with nothing to search.
  if (searching && !words && !partial) return { none: 'unsupported' };
  return { ...cut(out, limit), ...(partial ? { partial } : {}) };
}

/** The text of a stored file, up to about `limit` characters; `searching` reads only its words, more cheaply. Never throws for a file it can't read. */
export async function documentText(bytes: Uint8Array, name: string, limit = Infinity, searching = false): Promise<DocumentText> {
  if (isSealed(bytes)) return { none: 'sealed' };
  try {
    if (isPdf(bytes)) return pdfText(bytes, limit, searching);
    // A drawing is text too, but not text to read.
    if (/\.svgz?$/i.test(name)) return { none: 'unsupported' };
    // For searching, no more is decoded than is kept (a character is at most 3 bytes for each of its UTF-16 units).
    if (isPlainText(bytes)) {
      const part = searching && bytes.length > limit * 3;
      return cut(plainText(part ? bytes.subarray(0, limit * 3) : bytes, part), limit);
    }
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return { none: 'unsupported' };
    const { entries } = ZipArchive.read(bytes);
    const mime = entries.get('mimetype');
    if (!mime || mime.size !== WDOC_MIME.length || (await mime.text()) !== WDOC_MIME) {
      if (!entries.has('word/document.xml')) return { none: 'unsupported' };
      return cut(await wordText(bytes, limit, searching), limit);
    }
    // The app's own container (client/src/formats/wdoc.ts).
    const document = entries.get('document.docx');
    if (document) {
      const text = await wordText(await modest(document).read(), limit, searching);
      const front = entries.get('extensions/md.json');
      const matter = front ? (JSON.parse(await modest(front, 256 * 1024).text()) as { frontMatter?: unknown }).frontMatter : undefined;
      return cut(typeof matter === 'string' && matter ? `---\n${matter}\n---\n${text}` : text, limit);
    }
    const table = entries.get('originals/delimited');
    if (table) return cut(plainText(await modest(table).read()), limit);
    const pdf = entries.get('originals/source.pdf');
    if (pdf) return pdfText(await modest(pdf).read(), limit, searching);
    return { none: 'unsupported' };
  } catch (error) {
    if (error instanceof TooLarge) return { none: 'too-large' };
    // The kind of failure only: a message could quote the document.
    console.error('reading a document as text failed:', error instanceof Error ? error.name : 'unknown error');
    return { none: 'unreadable' };
  }
}

const cut = (text: string, limit: number): { text: string } => ({ text: text.length > limit ? text.slice(0, limit) : text });
