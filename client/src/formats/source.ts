// Which document source a file becomes, by its extension (or, for a .wdoc, its bytes).

import type { DocumentSource } from '../layout/protocol.ts';
import { isTextName, looksLikeText, maybeText } from './textFiles.ts';
import { ZipArchive } from '@golemdocs/docx';
import { isWdoc } from './wdoc.ts';
import { sniffImage } from './images.ts';
import { mediaKindOf } from '../media/mediaFiles.ts';

const DOCX_FILE = /\.(docx|docm|dotx)$/i;
const DOC_FILE = /\.(doc|dot)$/i;
const ODT_FILE = /\.(odt|fodt)$/i;
const RTF_FILE = /\.rtf$/i;
const HTML_FILE = /\.(html?|xhtml)$/i;
const EPUB_FILE = /\.epub$/i;
const MHTML_FILE = /\.(mht|mhtml)$/i;
const CSV_FILE = /\.csv$/i;
const TSV_FILE = /\.(tsv|tab)$/i;
const TEX_FILE = /\.(tex|latex)$/i;
const ADOC_FILE = /\.(adoc|asciidoc|asc)$/i;
const RST_FILE = /\.(rst|rest)$/i;
const ORG_FILE = /\.org$/i;
const MEDIAWIKI_FILE = /\.(wiki|mediawiki)$/i;
const TEXTILE_FILE = /\.textile$/i;
const TYPST_FILE = /\.typ$/i;
const DOCBOOK_FILE = /\.(dbk|docbook)$/i;
const JATS_FILE = /\.(nxml|jats)$/i;
const FB2_FILE = /\.fb2$/i;
const OPML_FILE = /\.opml$/i;
const XML_FILE = /\.xml$/i;
const EML_FILE = /\.eml$/i;
const IPYNB_FILE = /\.ipynb$/i;
const IMAGE_FILE = /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i;
const SVG_FILE = /\.(svg|svgz)$/i;
const PDF_FILE = /\.pdf$/i;
const MARKDOWN_FILE = /\.(md|markdown)$/i;
const TEXT_FILE = /\.(txt|text)$/i;
const WDOC_FILE = /\.wdoc$/i;
const XLSX_FILE = /\.(xlsx|xlsm|xltx|xltm)$/i;
const PPTX_FILE = /\.(pptx|pptm|potx|potm|ppsx|ppsm)$/i;

const RTF_START = new TextEncoder().encode('{\\rtf');
const startsWith = (bytes: Uint8Array, start: Uint8Array): boolean => start.every((b, i) => bytes[i] === b);

/** Whether bytes are a Word document (a ZIP with `word/document.xml`), whatever the file is called. */
function isPlainDocx(input: ArrayBuffer): boolean {
  const bytes = new Uint8Array(input);
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) return false;
  try {
    return ZipArchive.read(bytes).entries.has('word/document.xml');
  } catch {
    return false;
  }
}

/**
 * The source for a file's bytes, or null when it isn't one we open. A .wdoc is
 * recognised by its bytes whatever its name: saved documents keep the name of the format they
 * are edited as ("Report.md") while their bytes hold the whole document. Under a name that says
 * nothing ("config.env", "Makefile"), text is text and anything else is not opened; asked by the
 * name alone (no bytes), such a name is null.
 */
export function sourceFromFile(name: string, bytes: ArrayBuffer): DocumentSource | null {
  if (WDOC_FILE.test(name) || isWdoc(bytes)) return { kind: 'wdoc', name, bytes };
  // A PDF or a picture with another format's extension (renamed, or saved under the wrong one) opens as what it is.
  const content = contentKind(bytes);
  if (content === 'pdf' && !PDF_FILE.test(name)) return { kind: 'pdf', name, bytes };
  if (content === 'image' && !IMAGE_FILE.test(name)) return { kind: 'image', name, bytes };
  if (DOCX_FILE.test(name)) return { kind: 'docx', name, bytes };
  // A room that ended wrote its document as plain Word into a file named for another format ("Report.md"): reading it as that format would make nonsense of the ZIP.
  if (isPlainDocx(bytes)) return { kind: 'docx', name, bytes };
  if (DOC_FILE.test(name)) return { kind: 'doc', name, bytes };
  // A workbook opens in the spreadsheet editor (client/src/sheet), not as a document.
  if (XLSX_FILE.test(name)) return { kind: 'xlsx', name, bytes };
  // A deck opens in the slides editor (client/src/slides).
  if (PPTX_FILE.test(name)) return { kind: 'pptx', name, bytes };
  if (ODT_FILE.test(name)) return { kind: 'odt', name, bytes };
  if (RTF_FILE.test(name)) return { kind: 'rtf', name, bytes };
  if (HTML_FILE.test(name)) return { kind: 'html', name, bytes };
  if (EPUB_FILE.test(name)) return { kind: 'epub', name, bytes };
  if (MHTML_FILE.test(name)) return { kind: 'mhtml', name, bytes };
  if (CSV_FILE.test(name)) return { kind: 'csv', name, bytes };
  if (TSV_FILE.test(name)) return { kind: 'tsv', name, bytes };
  if (TEX_FILE.test(name)) return { kind: 'tex', name, bytes };
  if (ADOC_FILE.test(name)) return { kind: 'adoc', name, bytes };
  if (RST_FILE.test(name)) return { kind: 'rst', name, bytes };
  if (ORG_FILE.test(name)) return { kind: 'org', name, bytes };
  if (MEDIAWIKI_FILE.test(name)) return { kind: 'mediawiki', name, bytes };
  if (TEXTILE_FILE.test(name)) return { kind: 'textile', name, bytes };
  if (TYPST_FILE.test(name)) return { kind: 'typst', name, bytes };
  if (DOCBOOK_FILE.test(name)) return { kind: 'docbook', name, bytes };
  if (JATS_FILE.test(name)) return { kind: 'jats', name, bytes };
  if (FB2_FILE.test(name)) return { kind: 'fb2', name, bytes };
  if (OPML_FILE.test(name)) return { kind: 'opml', name, bytes };
  if (XML_FILE.test(name)) {
    const kind = xmlDocumentKind(bytes);
    if (kind) return { kind, name, bytes };
  }
  if (EML_FILE.test(name)) return { kind: 'eml', name, bytes };
  if (IPYNB_FILE.test(name)) return { kind: 'ipynb', name, bytes };
  if (IMAGE_FILE.test(name)) return { kind: 'image', name, bytes };
  if (SVG_FILE.test(name)) return { kind: 'svg', name, bytes };
  if (PDF_FILE.test(name)) return { kind: 'pdf', name, bytes };
  const media = mediaKindOf(name);
  if (media) return { kind: media, name, bytes };
  if (MARKDOWN_FILE.test(name)) return { kind: 'md', name, bytes };
  if (TEXT_FILE.test(name) || isTextName(name)) return { kind: 'txt', name, bytes };
  // Rich Text is text by its bytes, but not to be read or edited as such.
  if (startsWith(new Uint8Array(bytes), RTF_START)) return { kind: 'rtf', name, bytes };
  if (bytes.byteLength && looksLikeText(new Uint8Array(bytes))) return { kind: 'txt', name, bytes };
  return null;
}

/**
 * The source for a document kept in the account or this browser: opened by the kind its name and bytes say (a workbook in the
 * spreadsheet editor, a text file in the text editor...). When neither says, it is a text file that was edited, perhaps down to nothing or to
 * little but control characters, unless its bytes can't be text (a ZIP, an old .doc, anything with NUL bytes): then it is read as Word.
 */
export function storedSource(name: string, bytes: ArrayBuffer): DocumentSource {
  return sourceFromFile(name, bytes) ?? { kind: maybeText(new Uint8Array(bytes)) ? 'txt' : 'docx', name, bytes };
}

/** A PDF or a picture, told by its first bytes whatever it is called; null for anything else. */
function contentKind(bytes: ArrayBuffer): 'pdf' | 'image' | null {
  const head = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 1024));
  if (head.length < 12) return null;
  // At the very start (after a byte order mark at most): a text file that mentions "%PDF-" further on is still text.
  const at = new TextDecoder('latin1').decode(head.subarray(0, 16)).indexOf('%PDF-');
  if (at >= 0 && at < 4) return 'pdf';
  const type = sniffImage(head)?.type;
  return type === 'png' || type === 'jpeg' || type === 'gif' || type === 'webp' || type === 'bmp' ? 'image' : null;
}

/** Whether a file is a ZIP of documents, which is imported (into folders) rather than opened. */
export const isZipName = (name: string): boolean => /\.zip$/i.test(name);

/** Strips a known document extension from a file name. */
export function stem(name: string): string {
  if (isTextName(name)) return name.replace(/\.[^.]*$/, '');
  return name.replace(/\.(docx|docm|dotx|doc|dot|odt|rtf|html?|xhtml|mht|mhtml|epub|csv|tsv|tab|png|jpe?g|webp|gif|bmp|heic|heif|svgz?|tex|latex|adoc|asciidoc|asc|rst|rest|org|wiki|mediawiki|textile|typ|dbk|docbook|nxml|jats|fb2|opml|eml|ipynb|fodt|pdf|md|markdown|txt|text|wdoc|xlsx|xlsm|xltx|xltm|pptx|pptm|potx|potm|ppsx|ppsm|mp4|m4v|mov|webm|mkv|ogv|mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i, '');
}

/**
 * The document format an .xml file is written in, from its root element (DocBook and JATS files are
 * usually just .xml), or null for any other XML, which opens as text.
 */
export function xmlDocumentKind(bytes: ArrayBuffer): 'docbook' | 'jats' | 'fb2' | 'opml' | null {
  const head = new TextDecoder('windows-1252').decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 4096)));
  // The root element: the first start tag after the declaration, comments and DOCTYPE.
  const root = /<([A-Za-z][\w.:-]*)([^>]*)>/.exec(head.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<![^>]*>/g, ''));
  if (!root) return null;
  const name = root[1].slice(root[1].indexOf(':') + 1);
  const doctype = /<!DOCTYPE[^>]*>/i.exec(head)?.[0] ?? '';
  if (name === 'FictionBook') return 'fb2';
  if (name === 'opml') return 'opml';
  if (/JATS|NLM|journalpublishing|archivearticle/i.test(doctype) || (name === 'article' && /dtd-version|article-type/.test(root[2]))) return 'jats';
  if (/docbook/i.test(doctype) || /docbook\.org\/ns\/docbook/.test(root[2]) || (/^(book|article)$/.test(name) && !/xmlns=/.test(root[2]))) return 'docbook';
  return null;
}

const ENCRYPT = new TextEncoder().encode('/Encrypt');

/** A quick look at a PDF's bytes: whether it names an /Encrypt dictionary anywhere. One without is never locked with a password (see pdfUnlock.ts). */
export function mayBeEncrypted(bytes: Uint8Array): boolean {
  const first = ENCRYPT[0];
  for (let i = bytes.indexOf(first); i >= 0 && i <= bytes.length - ENCRYPT.length; i = bytes.indexOf(first, i + 1)) {
    let j = 1;
    while (j < ENCRYPT.length && bytes[i + j] === ENCRYPT[j]) j++;
    if (j === ENCRYPT.length) return true;
  }
  return false;
}
