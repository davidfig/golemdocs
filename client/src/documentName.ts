// The name of the open document: what a typed or suggested name becomes, and what the title shows.

import { stem } from './formats/source.ts';
import { hasExtension } from './formats/textFiles.ts';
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
 * An open file's name once `typed` in its title, which shows the name without its extension: the extension it had stays (it says what
 * the file is, "main.py"), unless a new one is typed ("main.js"). An ending with no letter in it ("Plan v1.2") is part of the name.
 */
export function retitledFileName(old: string, typed: string): string {
  const name = cleanDocumentName(typed).replace(/\.+$/, '');
  if (!name || /[a-z]/i.test(splitExtension(name)[1])) return name;
  return cleanDocumentName(name + splitExtension(old)[1]);
}

/**
 * A listed document's file name once it is renamed to `typed`: the name it shows (without its extension) is what is typed, and
 * the extension stays, since it decides how the document opens. Null when nothing is left of it, or nothing changes.
 */
export function renamedFileName(old: string, typed: string): string | null {
  const [, extension] = splitExtension(old);
  let name = typed.trim();
  // Typed with its extension ("Plan.docx"): not twice.
  if (extension && name.toLowerCase().endsWith(extension.toLowerCase())) name = name.slice(0, -extension.length);
  name = cleanDocumentName(name);
  if (!name) return null;
  const renamed = cleanDocumentName(name + extension);
  return renamed === old ? null : renamed;
}
