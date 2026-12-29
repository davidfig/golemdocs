// Which files the vault keeps, and in what format. Names only, so the page can ask without loading any converter (those are
// in the worker, see convertWorker.ts).
//
// Every file the app opens is kept. A few it reads but cannot write (legacy Word `.doc`, BMP, HEIC): the app edits
// them as another format (Word, PNG, JPEG), and that is what the vault writes once the app has saved one (see vaultCodec.ts).
// A text document whose name says nothing ("config.env") is kept as that name plus ".txt" (vaultMapped.ts).

import { isFormat, type Format } from '../formats/convert.ts';
import { isZipName, sourceFromFile, storedSource } from '../formats/source.ts';
import { isMediaName } from '../media/mediaFiles.ts';

/** Formats whose documents are flowing text, so a change to the file and one to the document can be merged by paragraph (formats/merge.ts). */
const MERGED: ReadonlySet<Format> = new Set<Format>(['docx', 'odt', 'rtf', 'html', 'epub', 'mhtml', 'tex', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'typst', 'docbook', 'jats', 'fb2', 'opml', 'eml', 'ipynb', 'md', 'txt']);

/** Whether a file with this name may be merged with its document when both changed (`mergeVaultFiles`, vaultCodec.ts). */
export function vaultMerges(name: string): boolean {
  const format = vaultFormat(name);
  return format !== null && MERGED.has(format);
}

/** The format a picture file is edited, and so written, as. */
function pictureFormat(name: string): Format {
  if (/\.(jpe?g|hei[cf])$/i.test(name)) return 'jpeg';
  if (/\.gif$/i.test(name)) return 'gif';
  return /\.webp$/i.test(name) ? 'webp' : 'png';
}

/** The format the vault writes a file named `name` in, or null when the vault does not keep such files. */
export function vaultFormat(name: string): Format | null {
  // By name alone: nothing here reads the bytes, so `.xml` (which needs them to tell DocBook from JATS) is a text file.
  const kind = sourceFromFile(name, new ArrayBuffer(0))?.kind;
  if (kind === 'doc') return 'docx';
  if (kind === 'image') return pictureFormat(name);
  if (kind === 'svg') return /\.svgz$/i.test(name) ? 'svgz' : 'svg';
  return kind && isFormat(kind) ? kind : null;
}

/** The kind of file a name is, as `sourceFromFile` tells it: the bytes of a file uploaded under this name are of this kind. */
export function vaultKind(name: string): string | null {
  return sourceFromFile(name, new ArrayBuffer(0))?.kind ?? null;
}

/** Whether the vault keeps files with this name: those in a format the app writes, and audio and video, which go as they are (never converted). */
export function vaultKeeps(name: string): boolean {
  return vaultFormat(name) !== null || isMediaName(name);
}

/** Whether a name says nothing about what a document is ("config.env", "Makefile"): one that is text (`bytes`, when given, are) is in the vault as that name plus ".txt". */
export function vaultMaps(name: string, bytes?: Uint8Array): boolean {
  return vaultKind(name) === null && !isZipName(name) && (!bytes || storedSource(name, bytes.slice().buffer).kind === 'txt');
}
