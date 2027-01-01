// What changed in a document since an earlier version of it (compare_versions): the versions Golem Docs kept (versions.ts), as text, line by line.

import type { Env } from '../cf.ts';
import { readDocument } from '../fileStore.ts';
import { historyKey } from '../keys.ts';
import { REFUSED_VERSION } from '@golemdocs/ops';
import { existingUserDb } from '../userDb.ts';
import { versionsOf, type VersionRow } from '../versions.ts';
import { stamp, timeOf } from './find.ts';
import { pathOf, type LibraryDocument } from './library.ts';
import { lineDiff } from './lineDiff.ts';
import { openNote } from './note.ts';
import { MAX_FILE_BYTES } from './search.ts';
import { documentText } from './text.ts';
import { refused, type Outcome } from './write.ts';

const ANSWER_CHARS = 60_000;
/** Characters and lines the two versions may have together: each line takes memory of its own. */
const MAX_CHARS = 10_000_000;
const MAX_LINES = 400_000;

export function countLines(text: string): number {
  let n = 1;
  for (const _ of text.matchAll(/\r\n?|\n/g)) n++;
  return n;
}

/** A document's file as the text read_document gives of it; null when there is none to give. */
export async function readText(bytes: Uint8Array, name: string): Promise<{ text: string; note: boolean } | { none: 'sealed' | 'unsupported' | 'too-large' | 'unreadable' }> {
  // A note as its exact text, so that a passage of it can be quoted to edit_document.
  const note = await openNote(bytes, name);
  if (note) return { text: note.text, note: true };
  const read = await documentText(bytes, name);
  return 'none' in read ? read : { text: read.text, note: false };
}

/** A version by its number (the time it was saved, in milliseconds) or a time; null when it is neither. */
const moment = (value: string): number | null => (/^\d{12,15}$/.test(value.trim()) ? Number(value) : timeOf(value));

export async function compareVersions(env: Env, userId: string, doc: LibraryDocument, from: string, to: string): Promise<Outcome> {
  const db = await existingUserDb(env, userId);
  const live = await db?.first<{ updated_at: number; encrypted: number | null; r2_key: string; name: string }>('SELECT * FROM documents WHERE id = ?', [doc.id]);
  if (!db || !live || live.encrypted) return refused('There is no such document.');
  const all = await versionsOf(db, doc.id);
  // One kept while the document was encrypted can't be read here.
  const kept = all.filter((v) => !v.sealed && v.version !== live.updated_at);
  const sealed = all.filter((v) => v.sealed).length;
  const left = sealed ? `\n\n${sealed} encrypted ${sealed === 1 ? 'version is' : 'versions are'} left out.` : '';
  if (!from.trim()) {
    const list = kept.map((v) => `- version ${v.version} · saved ${stamp(v.version)}${v.name ? ` · “${v.name}”` : ''}`);
    return { done: `“${pathOf(doc)}”\n  id: ${doc.id}\n\n- version ${live.updated_at} · saved ${stamp(live.updated_at)} · as it is now\n${list.join('\n') || 'No earlier version was kept.'}\n\nNot every save is kept: the older they are, the fewer.${left}` };
  }
  const start = moment(from);
  const end = to.trim() ? moment(to) : live.updated_at;
  if (start === null || end === null) return refused('Give a version’s number from the list, or a time such as 2027-01-31T09:00Z.');
  if (start > end) return refused('The version to compare from is newer than the other one.');
  const now: Pick<VersionRow, 'version' | 'name'> = { version: live.updated_at, name: null };
  /** What the document was at a time: the last one saved by then. A save that was refused never was the document, and is only meant by its own number. */
  const at = (time: number) => [now, ...kept].find((v) => v.version === time) ?? [now, ...kept].filter((v) => v.version <= time && v.name !== REFUSED_VERSION).sort((a, b) => b.version - a.version)[0];
  const older = at(start);
  const newer = at(end);
  if (!older || !newer) return refused(`No version from then or before was kept. The oldest is ${kept.length ? `version ${kept[kept.length - 1]!.version}, saved ${stamp(kept[kept.length - 1]!.version)}` : `the one there is now, saved ${stamp(live.updated_at)}`}.${left}`);
  // Changed since, only not by then.
  if (older.version === newer.version && older.version !== live.updated_at) return { done: `“${pathOf(doc)}” did not change between those times, as far as the kept versions show: it was version ${older.version}, saved ${stamp(older.version)}. It has been changed since, last ${stamp(live.updated_at)}.${left}` };
  if (older.version === newer.version) return { done: `“${pathOf(doc)}” has not changed since then, as far as the kept versions show: it was last saved ${stamp(older.version)}.${left}` };

  const texts: string[] = [];
  for (const version of [older, newer]) {
    const bytes = await readDocument(env, version.version === live.updated_at ? live.r2_key : historyKey(userId, doc.id, version.version), userId, doc.id, MAX_FILE_BYTES);
    const read = bytes === null ? null : bytes === 'too-large' ? { none: 'too-large' as const } : await readText(bytes, live.name);
    if (!read) return refused(`The file of version ${version.version} is missing.`);
    if ('none' in read) return refused(read.none === 'too-large' ? 'This document is too large to compare here.' : read.none === 'sealed' ? `Version ${version.version} is encrypted.` : `“${doc.name}” is a kind of file that can’t be read as text here, or is damaged.`);
    texts.push(read.text);
  }
  if (texts[0]!.length + texts[1]!.length > MAX_CHARS || countLines(texts[0]!) + countLines(texts[1]!) > MAX_LINES) return refused('This document is too long to compare here.');
  const diff = lineDiff(texts[0]!, texts[1]!);
  const called = (v: Pick<VersionRow, 'version'>) => `version ${v.version} (saved ${stamp(v.version)}${v.version === live.updated_at ? ', as it is now' : ''})`;
  const near = older.version < start ? `\nThat is the last one kept from before ${stamp(start)}, so this may have older changes in it too.` : '';
  const head = `“${pathOf(doc)}”\n  id: ${doc.id}\nFrom ${called(older)} to ${called(newer)}: ${diff.added} ${diff.added === 1 ? 'line' : 'lines'} added, ${diff.removed} removed.${near}`;
  if (!diff.text) return { done: `${head}\n\nThe text is the same. Something else may have changed, such as formatting or a picture.${left}` };
  const cut = diff.text.length > ANSWER_CHARS ? `\n\n[Cut short: ${ANSWER_CHARS} of ${diff.text.length} characters. read_document gives the document as it is now.]` : '';
  return { done: `${head}\n\n${diff.text.slice(0, ANSWER_CHARS)}${cut}${left}` };
}
