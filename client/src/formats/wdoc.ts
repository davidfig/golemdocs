// The app's own file format (.wdoc): the whole document, whatever format it is being edited as.
// Every other format is an export that holds only what that format can express; a .wdoc keeps
// everything, so switching formats (see main.ts convertTo) never loses anything.
//
// A .wdoc is a ZIP:
//   mimetype              WDOC_MIME, stored first and uncompressed, so the file is recognised
//                         from its first bytes (the same trick as OpenDocument files)
//   manifest.json         WdocManifest: file format version, current format, where it came from
//   document.docx         the flowing document, in the model's lossless serialisation (absent for
//                         a PDF that hasn't been reflowed yet)
//   extensions/<ns>.json  what only one format can express (Extensions), one file per namespace
//   originals/source.pdf  the original PDF, when the document came from one
//   originals/locked-written.pdf
//                         a PDF locked with a password, with the markup made in the app written in and locked again
//                         (`Wdoc.lockedWritten`): what the vault and a download of a document that isn't open give, since
//                         they have no password to write it in with. Written only for such a PDF, and only when its markup
//                         differs from the file's own; `manifest.json` says what it was made from (`lockedWrittenFrom`), and
//                         one made from another original or other markup is not used. Older readers ignore it.

import { ZipArchive, writeZip, type WordDocument } from '@golemdocs/docx';
import type { OdtExtension } from '@golemdocs/odt';
import type { HtmlExtension } from './html.ts';
import type { Annotation, FormField, PdfEdit } from '@golemdocs/pdf';
import type { Format } from './convert.ts';
import type { Shape } from './imageDraw.ts';
import type { DefObject, MetaObject, NodeObject } from '../vector/nodes.ts';
import { t } from '../i18n/index.ts';

export const WDOC_MIME = 'application/x-golem-document';
export const WDOC_EXTENSION = '.wdoc';
/** The version this code writes; files from newer versions are refused rather than misread. */
export const WDOC_VERSION = 1;

export interface WdocManifest {
  version: number;
  /** The format the document is being edited as. */
  lens: Format;
  /** The format it was first imported from (or created in). */
  origin: Format;
  /**
   * Whether the original PDF's pages still show the document's text: true until the reflowed
   * text is edited. Only meaningful when there is an original PDF.
   */
  pagesCurrent: boolean;
}

/**
 * What only one format can express, by namespace. Each exporter reads its own namespace and
 * ignores the others, so an extension survives any number of switches through other formats.
 */
export interface Extensions {
  md?: MarkdownExtension;
  mdSource?: MarkdownSourceExtension;
  txt?: TextExtension;
  pdf?: PdfExtension;
  /** What only ODF can express (styles, sections, frames...), see @golemdocs/odt. */
  odt?: OdtExtension;
  /** What only HTML can express (head, tags, attributes, unmappable elements), see html.ts. */
  html?: HtmlExtension;
  /** How a CSV or TSV file was written (delimiter, line endings, encoding), see csv.ts. */
  csv?: CsvExtension;
  /** What an email message has that the document doesn't show (headers, attachments), see eml.ts. */
  eml?: EmlExtension;
  /** What a Jupyter notebook has that the document doesn't show (its output, metadata), see ipynb.ts. */
  ipynb?: IpynbExtension;
  /** A vector drawing: its SVG text, which the page showing it is drawn from (see vectorDoc.ts). */
  svg?: SvgExtension;
  /** A picture's layers: the shapes drawn over it, which are not in its pixels until it is flattened (see layout/pictureLayers.ts). */
  img?: ImgExtension;
  /** A drawing edited together: its nodes, definitions and page settings as objects (see vector/nodes.ts). While it is there it is the drawing; `svg` follows it. */
  vec?: VecExtension;
}

export interface VecExtension {
  meta: MetaObject[];
  nodes: NodeObject[];
  defs: DefObject[];
}

export interface ImgExtension {
  shapes: Shape[];
}

export interface SvgExtension {
  /** The drawing as SVG text. */
  source: string;
  /** The file was gzip-compressed (.svgz). */
  gzip?: true;
}

export interface IpynbExtension {
  notebook: { metadata: Record<string, unknown>; nbformat: number; nbformat_minor: number };
  /** Each code cell of the notebook as opened, to give its output back to the same code when written. */
  code: { source: string; outputs: unknown[]; executionCount: number | null; metadata: Record<string, unknown> }[];
}

export interface EmlExtension {
  /** The headers that are written back (who, when, which message), in order. */
  headers: [string, string][];
  /** The attachments, kept with the document so the message can be written again with them. */
  attachments?: { name: string; type: string; data: string }[];
}

/** How a CSV or TSV file looks in the grid: what the file itself cannot hold, kept beside it (see wdocDelimited.ts). */
export interface SheetLayout {
  /** Column widths that differ from the default: [column, points]. */
  columns?: [number, number][];
  /** Row heights that differ from the default: [row, points]. */
  rows?: [number, number][];
  hiddenColumns?: number[];
  /** Rows and columns frozen at the top and left. */
  frozen?: { rows: number; cols: number };
}

export interface CsvExtension {
  /** A file kept whole in the container (`Wdoc.delimited`): how it looks in the grid. */
  layout?: SheetLayout;
  /** The delimiter of a .csv, when it isn't a comma. */
  delimiter?: ';' | '|' | '\t';
  lineEnding?: '\r\n' | '\r';
  bom?: boolean;
  /** Not UTF-8: the file is written back in the same encoding (UTF-16 keeps its byte order mark). */
  encoding?: 'windows-1252' | 'utf-16le' | 'utf-16be';
  /** The file had no line ending after its last row. */
  trailingNewline?: false;
}

export interface MarkdownExtension {
  /** YAML front matter, without its `---` fences. */
  frontMatter?: string;
}

/** A Markdown file as it was last read or written: what the document can't hold of how it is spelled (markdownKept.ts). */
export interface MarkdownSourceExtension {
  text: string;
}

export interface TextExtension {
  /** Line ending of the original file, when it wasn't '\n'. */
  lineEnding?: '\r\n' | '\r';
  /** The original file started with a byte order mark. */
  bom?: boolean;
  /** Not UTF-8: the file is written back in the same encoding (UTF-16 keeps its byte order mark). */
  encoding?: 'windows-1252' | 'utf-16le' | 'utf-16be';
}

export interface PdfExtension {
  /** The markup annotations over the original PDF's pages (they replace the file's own). */
  annotations: Annotation[];
  /** The form fields, filled in and arranged (they replace the file's own); missing: as in the file. */
  fields?: FormField[];
  /** Changes to the pages' own content: text edited or added. Applied to the original's content, so undoing one gives its page back. */
  edits?: PdfEdit[];
  /**
   * A live export (docs/live-blocks.md §3, *A PDF that is always another document's export*): the live tag of the document
   * this PDF is written from (`live:Report.docx stamp=…`), whose PDF replaces this one's pages whenever it changes.
   */
  export?: string;
}

export interface Wdoc {
  manifest: WdocManifest;
  /** The document as .docx bytes; null for a PDF that hasn't been reflowed. */
  document: Uint8Array | null;
  /** The original PDF's bytes, when the document came from one. */
  original: Uint8Array | null;
  /** A CSV or TSV file kept whole, byte for byte, when it has a layout to keep beside it (`extensions.csv.layout`). */
  delimited?: Uint8Array | null;
  /**
   * An original PDF locked with a password, with the markup written in and locked again, and what it was made from
   * (`lockedWrittenKey` in pdfFile.ts, of `original` and `extensions.pdf`): see `storedPdfFile`.
   */
  lockedWritten?: { bytes: Uint8Array; from: string } | null;
  extensions: Extensions;
}

const encoder = new TextEncoder();
/** A CSV or TSV file kept whole, stored so a large one is not compressed at every save (see wdocDelimited.ts). */
const DELIMITED_ENTRY = 'originals/delimited';
/** A locked PDF with its markup written in (`Wdoc.lockedWritten`). */
const LOCKED_WRITTEN_ENTRY = 'originals/locked-written.pdf';
const MIME_BYTES = encoder.encode(WDOC_MIME);
const NAMESPACES = ['md', 'mdSource', 'txt', 'pdf', 'odt', 'html', 'csv', 'eml', 'ipynb', 'svg', 'img', 'vec'] as const satisfies readonly (keyof Extensions)[];

/** What the app stores for a CSV or TSV file with a layout: the file itself, and how it looks in the grid. */
export function delimitedWdoc(file: Uint8Array, kind: 'csv' | 'tsv', layout: SheetLayout): Promise<Uint8Array> {
  return writeWdoc({ manifest: { version: WDOC_VERSION, lens: kind, origin: kind, pagesCurrent: false }, document: null, original: null, delimited: file, extensions: { csv: { layout } } });
}

/** Whether bytes are a .wdoc: a ZIP whose first entry is the stored `mimetype`. */
export function isWdoc(input: Uint8Array | ArrayBuffer): boolean {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const name = encoder.encode('mimetype');
  const start = 30 + name.length;
  if (bytes.length < start + MIME_BYTES.length) return false;
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) return false;
  if (bytes[8] !== 0 || bytes[9] !== 0) return false; // stored
  if (bytes[26] !== name.length || bytes[27] !== 0 || bytes[28] !== 0 || bytes[29] !== 0) return false;
  for (let i = 0; i < name.length; i++) if (bytes[30 + i] !== name[i]) return false;
  for (let i = 0; i < MIME_BYTES.length; i++) if (bytes[start + i] !== MIME_BYTES[i]) return false;
  return true;
}

/**
 * A document's extensions as they are to be stored with it. A Markdown file's own text is brought up to what the document says now, so that
 * nothing taken out of the document stays behind in it. When it can't be, it goes: how a file was spelled must never keep it from being saved.
 */
export async function storedExtensions(document: WordDocument | null, extensions: Extensions): Promise<Extensions> {
  if (!document || !extensions.mdSource) return extensions;
  try {
    const { markdownFile } = await import('./markdown.ts');
    return { ...extensions, mdSource: { text: await markdownFile(document, extensions) } };
  } catch (error) {
    console.error('a Markdown file’s own text could not be kept:', error);
    const { mdSource: _source, ...rest } = extensions;
    return rest;
  }
}

/** Whether a document has something beside it that Word can't hold (a Markdown file's own text is only how it was spelled). */
export const hasExtensions = ({ mdSource: _source, ...extensions }: Extensions): boolean => Object.values(extensions).some((value) => value && Object.keys(value).length);

export async function writeWdoc(wdoc: Wdoc): Promise<Uint8Array> {
  const json = (value: unknown) => encoder.encode(JSON.stringify(value, null, 2));
  const manifest: WdocManifest & { lockedWrittenFrom?: string } = { ...wdoc.manifest, version: WDOC_VERSION };
  const lockedWritten = wdoc.original ? wdoc.lockedWritten : null;
  if (lockedWritten) manifest.lockedWrittenFrom = lockedWritten.from;
  const entries: Parameters<typeof writeZip>[0] = [
    { name: 'mimetype', data: MIME_BYTES, compress: false },
    { name: 'manifest.json', data: json(manifest) },
  ];
  // Both are already compressed (a .docx is a ZIP, PDF streams are deflated): store them.
  if (wdoc.document) entries.push({ name: 'document.docx', data: wdoc.document, compress: false });
  for (const ns of NAMESPACES) {
    const extension = wdoc.extensions[ns];
    if (extension && Object.keys(extension).length) entries.push({ name: `extensions/${ns}.json`, data: json(extension) });
  }
  if (wdoc.original) entries.push({ name: 'originals/source.pdf', data: wdoc.original, compress: false });
  if (lockedWritten) entries.push({ name: LOCKED_WRITTEN_ENTRY, data: lockedWritten.bytes, compress: false });
  if (wdoc.delimited) entries.push({ name: DELIMITED_ENTRY, data: wdoc.delimited, compress: false });
  return writeZip(entries);
}

/** Stored bytes without the Markdown file's own text, so that they are written as the app spells everything: two files that say the same are then the same. */
export async function withoutOwnSpelling(stored: Uint8Array): Promise<Uint8Array> {
  if (!isWdoc(stored)) return stored;
  const wdoc = await readWdoc(stored);
  const { mdSource, ...extensions } = wdoc.extensions;
  return mdSource ? writeWdoc({ ...wdoc, extensions }) : stored;
}

/** The format a .wdoc is edited as, without reading the rest of it. */
export async function wdocLens(bytes: Uint8Array): Promise<string | undefined> {
  const manifest = await ZipArchive.read(bytes).entries.get('manifest.json')?.text();
  if (!manifest) throw new Error(t('app.wdocNoManifest'));
  return (JSON.parse(manifest) as WdocManifest | null)?.lens;
}

/** Written by a newer version of the app than this. */
export class NewerWdoc extends Error {}

export async function readWdoc(bytes: Uint8Array): Promise<Wdoc> {
  if (!isWdoc(bytes)) throw new Error(t('app.notWdoc'));
  const zip = ZipArchive.read(bytes);
  const text = async (name: string) => {
    const entry = zip.entries.get(name);
    return entry ? entry.text() : null;
  };
  const binary = async (name: string) => {
    const entry = zip.entries.get(name);
    return entry ? entry.read() : null;
  };
  const manifestText = await text('manifest.json');
  if (!manifestText) throw new Error(t('app.wdocNoManifest'));
  const manifest = JSON.parse(manifestText) as (WdocManifest & { lockedWrittenFrom?: unknown }) | null;
  if (typeof manifest?.version !== 'number' || manifest.version > WDOC_VERSION) {
    throw new NewerWdoc(t('app.wdocNewer'));
  }
  const extensions: Extensions = {};
  for (const ns of NAMESPACES) {
    const value = await text(`extensions/${ns}.json`);
    if (value) extensions[ns] = JSON.parse(value);
  }
  const document = await binary('document.docx');
  const original = await binary('originals/source.pdf');
  const delimited = await binary(DELIMITED_ENTRY);
  const lockedWrittenBytes = original && typeof manifest.lockedWrittenFrom === 'string' ? await binary(LOCKED_WRITTEN_ENTRY) : null;
  if (!document && !original && !delimited) throw new Error(t('app.wdocNoContent'));
  return {
    manifest: { version: manifest.version, lens: manifest.lens, origin: manifest.origin ?? manifest.lens, pagesCurrent: manifest.pagesCurrent ?? false },
    document,
    original,
    delimited,
    ...(lockedWrittenBytes && { lockedWritten: { bytes: lockedWrittenBytes, from: manifest.lockedWrittenFrom as string } }),
    extensions,
  };
}
