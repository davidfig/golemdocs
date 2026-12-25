// The name of the open document: what a typed or suggested name becomes, and what the title shows.

import type { DocumentSource } from './layout/protocol.ts';
import { sourceFromFile, stem } from './formats/source.ts';
import { hasExtension, isTextName, textFileName } from './formats/textFiles.ts';
import { splitExtension } from './ui/fileIcons.ts';

const MAX_LENGTH = 120;

/**
 * A typed name made safe for a file: no path or reserved characters, tidy spaces, not too long (cut
 * before its extension, which decides how it opens). Composed the one way (NFC), as macOS ZIPs
 * store "é" as "e" and an accent, so it matches the same name typed here. Empty when nothing is left.
 */
export function cleanDocumentName(input: string): string {
  // eslint-disable-next-line no-control-regex
  const name = input.normalize('NFC').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').trim();
  if (name.length <= MAX_LENGTH) return name;
  const extension = /\.[a-z0-9]{1,10}$/i.exec(name)?.[0] ?? '';
  return name.slice(0, MAX_LENGTH - extension.length).trim() + extension;
}

/** What the title shows: the name without its extension, except that a text file keeps the one it came with ("main.py"). */
export function displayDocumentName(name: string, kind: string): string {
  return kind === 'txt' && hasExtension(name) ? name : stem(name);
}

/**
 * The extension the format box shows beside the name, lower case: the document's own when it is one of its kind's (a WAV among the
 * audio kinds reads ".wav", not the kind's first, ".mp3"), else the kind's first. A kind that lists none (the text editor, which opens
 * any text file, and an HTML page shown as a page) reads as whatever the file has, or `fallback` for a name with no extension.
 */
export function shownExtension(name: string, extensions: readonly string[], fallback = ''): string {
  const [, own] = splitExtension(name);
  const lower = own.toLowerCase();
  if (lower && (!extensions.length || extensions.some((e) => e.toLowerCase() === lower))) return lower;
  return (extensions[0] ?? fallback).toLowerCase();
}

/**
 * The formats that read any text as theirs, so a text file given one of their extensions still opens (documentName.test.ts checks each
 * against its reader). The others refuse a file that isn't already theirs: a ZIP or a picture, but also RTF, SVG, a notebook or an email.
 */
const READS_ANY_TEXT = new Set<DocumentSource['kind']>(['txt', 'md', 'html', 'csv', 'tsv', 'tex', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'typst']);

/** What a name says its file is, before its bytes are looked at; null for an extension the app doesn't know, or none. */
const kindByName = (name: string): DocumentSource['kind'] | null => sourceFromFile(name, new ArrayBuffer(0))?.kind ?? null;

/** An .xml file is a text file or a document (DocBook, JATS, FictionBook, OPML): only its bytes say which (`xmlDocumentKind`). */
export const isXmlName = (name: string): boolean => /\.xml$/i.test(name);

/** The name a text file is saved under: one that opens as text again (a file with no extension gets `.txt`). */
export const textFileNameOf = (name: string): string => textFileName(name, kindByName(name) !== null);

/**
 * A text file's (or HTML page's) name once `typed` over its name shown without the extension: the extension it had stays (it says what
 * the file is, "main.py"), unless a new one is typed ("main.js"). An ending with no letter in it ("Plan v1.2") is part of the name, and
 * so is the extension of a format its text could not be opened as ("main.docx", "main.svg").
 */
export function retitledFileName(old: string, typed: string): string {
  const name = cleanDocumentName(typed).replace(/\.+$/, '');
  if (!name) return name;
  const kind = kindByName(name);
  if (/[a-z]/i.test(splitExtension(name)[1]) && (!kind || READS_ANY_TEXT.has(kind))) return name;
  return cleanDocumentName(name + splitExtension(old)[1]);
}

/**
 * A listed document's file name once it is renamed to `typed`: the name it shows (without its extension) is what is typed, and
 * the extension stays, since it decides how the document opens. Only a text file takes a new one, as from its title.
 * Null when nothing is left of it, or nothing changes. `text`: whether it is a text file, for a name that doesn't say (see `isXmlName`).
 */
export function renamedFileName(old: string, typed: string, text = isTextName(old)): string | null {
  if (text) {
    const retitled = retitledFileName(old, typed);
    return !retitled || retitled === old ? null : textFileNameOf(retitled);
  }
  const [, extension] = splitExtension(old);
  let name = typed.trim();
  // Typed with its extension ("Plan.docx"): not twice.
  if (extension && name.toLowerCase().endsWith(extension.toLowerCase())) name = name.slice(0, -extension.length);
  name = cleanDocumentName(name);
  if (!name) return null;
  const renamed = cleanDocumentName(name + extension);
  return renamed === old ? null : renamed;
}
