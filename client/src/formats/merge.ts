// A three-way merge of a stored document (a .wdoc, or a bare .docx), for an upload that found the cloud copy changed elsewhere (see
// ../library.ts): `base` is the version this copy and the cloud last agreed on, `mine` this copy, `theirs` the cloud's. The document in
// it is merged by `mergeDocuments` (@golemdocs/ops), which only merges changes to different paragraphs; every other entry (what the
// document is edited as, front matter, a format's extension) is taken whole from whichever side changed it, and is a conflict if both
// did. Pictures, drawings and PDFs are not merged. Null whenever it can't be done with confidence: the caller keeps the two apart.

import { paragraphsIn, paragraphText, WordDocument, ZipArchive, writeZip } from '@golemdocs/docx';
import { bodyChanges, canonical, mergeDocuments } from '@golemdocs/ops';
import { addsText, changesKept } from './changesKept.ts';
import { merge3 } from './merge3.ts';
import { isWdoc, storedExtensions, type Extensions } from './wdoc.ts';

/** Formats whose document isn't flowing text: one person edits them at a time, or they are drawn, so there is nothing to merge. */
const UNMERGED_LENSES = new Set(['pdf', 'png', 'jpeg', 'webp', 'gif', 'svg', 'svgz']);
const DOCUMENT = 'document.docx';
const DELIMITED = 'originals/delimited';
const MARKDOWN = 'extensions/mdSource.json';

function mergedSource(base: Uint8Array | undefined, mine: Uint8Array, theirs: Uint8Array): Uint8Array {
  const lines = (entry: Uint8Array | undefined): string[] => (entry ? (JSON.parse(new TextDecoder().decode(entry)) as { text: string }).text.split('\n') : []);
  return new TextEncoder().encode(JSON.stringify({ text: merge3(lines(base), lines(mine), lines(theirs)).join('\n') }, null, 2));
}

const same = (a: Uint8Array | undefined, b: Uint8Array | undefined): boolean => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));

/** A stored file as read: its entries by name (a bare .docx is one entry, its document), and that document once asked for (`documentIn`). */
interface Stored {
  wdoc: boolean;
  entries: Map<string, Uint8Array>;
  document?: Promise<WordDocument>;
  paragraphs?: Promise<{ text: string[]; looks: string[] }>;
}

/** Null for anything else. */
async function readStored(bytes: Uint8Array): Promise<Stored | null> {
  let zip: ZipArchive;
  try {
    zip = ZipArchive.read(bytes);
  } catch {
    return null;
  }
  if (!isWdoc(bytes)) return zip.entries.has('word/document.xml') ? { wdoc: false, entries: new Map([[DOCUMENT, bytes]]) } : null;
  const entries = new Map<string, Uint8Array>();
  for (const [name, entry] of zip.entries) entries.set(name, await entry.read());
  return { wdoc: true, entries };
}

/** The document in a stored file that has one, read once. */
const documentIn = (file: Stored): Promise<WordDocument> => (file.document ??= WordDocument.read(file.entries.get(DOCUMENT)!));

/** Its paragraphs: the text of each, and all there is to it, formatting included. */
const paragraphsOf = (file: Stored): Promise<{ text: string[]; looks: string[] }> =>
  (file.paragraphs ??= documentIn(file).then((document) => {
    const paragraphs = paragraphsIn(document.body);
    return { text: paragraphs.map(paragraphText), looks: paragraphs.map((p) => canonical(p)) };
  }));

/** The merged file, or null. */
export async function mergeStored(baseBytes: Uint8Array, mineBytes: Uint8Array, theirsBytes: Uint8Array): Promise<Uint8Array | null> {
  const [base, mine, theirs] = await Promise.all([readStored(baseBytes), readStored(mineBytes), readStored(theirsBytes)]);
  const merged = base && mine && theirs && (await mergeFiles(base, mine, theirs));
  return merged && writeStored(merged);
}

/** Stands for a merged document that isn't written yet (`writeStored`). */
const UNWRITTEN = new Uint8Array();

/** The merged file, its document not written yet if it is neither side's; or null. */
async function mergeFiles(base: Stored, mine: Stored, theirs: Stored): Promise<Stored | null> {
  // A bare .docx is a .wdoc with only its document (one uploaded as it is, or written by another app): it says nothing about the rest,
  // so a bare side counts as leaving the other entries as they were.
  const entriesOf = (side: Stored) => (side.wdoc ? side.entries : new Map([...[...base.entries].filter(([name]) => name !== DOCUMENT), ...side.entries]));
  const [ours, others] = [entriesOf(mine), entriesOf(theirs)];
  const merged: Stored = { wdoc: mine.wdoc || theirs.wdoc, entries: new Map() };
  for (const name of new Set([...base.entries.keys(), ...ours.keys(), ...others.keys()])) {
    const b = base.entries.get(name);
    const m = ours.get(name);
    const t = others.get(name);
    let take: Uint8Array | undefined;
    if (same(m, t) || same(t, b)) take = m;
    else if (same(m, b)) take = t;
    // A CSV or TSV file's layout, changed on two computers while the file was not: not worth a conflicted copy.
    else if (name === 'extensions/csv.json' && ours.has(DELIMITED) && same(ours.get(DELIMITED), others.get(DELIMITED))) take = m;
    // Markdown's own spelling, which each save writes again: both sides' changes to it, and where they meet theirs. What
    // is taken out of the document goes from it when it is written (`writeStored`).
    else if (name === MARKDOWN) take = m && t ? mergedSource(b, m, t) : (m ?? t);
    else if (name === DOCUMENT && b && m && t) {
      try {
        const document = mergeDocuments(await documentIn(base), await documentIn(mine), await documentIn(theirs));
        if (!document) return null;
        merged.document = Promise.resolve(document);
        take = UNWRITTEN;
      } catch {
        return null;
      }
    } else return null; // changed on both sides, and not something that can be merged
    if (take) merged.entries.set(name, take);
  }
  if (!merged.wdoc) return merged.entries.has(DOCUMENT) ? merged : null;
  if (!merged.entries.has('mimetype') || !merged.entries.has('manifest.json')) return null;
  const { lens } = JSON.parse(new TextDecoder().decode(merged.entries.get('manifest.json'))) as { lens?: string };
  if ((!merged.entries.has(DOCUMENT) && !merged.entries.has(DELIMITED)) || (lens !== undefined && UNMERGED_LENSES.has(lens))) return null;
  return merged;
}

async function writeStored(file: Stored): Promise<Uint8Array | null> {
  const { wdoc, entries } = file;
  const document = file.document ?? (entries.has(MARKDOWN) && entries.has(DOCUMENT) ? documentIn(file) : undefined);
  const written = new Map(entries);
  if (entries.get(DOCUMENT) === UNWRITTEN) {
    try {
      written.set(DOCUMENT, await (await document!).write());
    } catch {
      return null;
    }
  }
  if (!wdoc) return written.get(DOCUMENT) ?? null;
  const source = entries.get(MARKDOWN);
  if (source && document) {
    // Two texts merged line by line can hold what the merged document doesn't.
    const json = (entry: Uint8Array | undefined) => entry && JSON.parse(new TextDecoder().decode(entry));
    const extensions: Extensions = { md: json(entries.get('extensions/md.json')), mdSource: json(source) };
    try {
      const { mdSource } = await storedExtensions(await document, extensions);
      written.set(MARKDOWN, new TextEncoder().encode(JSON.stringify(mdSource, null, 2)));
    } catch {
      return null;
    }
  }
  // `mimetype` first and stored, so the file is still recognised by its first bytes; the document is already compressed.
  const names = ['mimetype', ...[...written.keys()].filter((name) => name !== 'mimetype')];
  return writeZip(names.map((name) => ({ name, data: written.get(name)!, compress: name.endsWith('.json') })));
}

/** The stored files, when each has a document that can be read. */
async function withDocuments(files: readonly Uint8Array[]): Promise<Stored[] | null> {
  const out: Stored[] = [];
  for (const file of await Promise.all(files.map(readStored))) {
    if (!file?.entries.has(DOCUMENT)) return null;
    await documentIn(file);
    out.push(file);
  }
  return out;
}

/**
 * Whether what was changed in `mine` since `base` is in `theirs` already (it reached the others another way, and may have been added to
 * since): then a merge that can't be made has nothing to lose. Only text is compared (`changesKept`): false when none was changed, as what
 * else was can't be told, nor may anything else have been changed (a paragraph made bold, say) where text was only taken out.
 */
export async function alreadyHas(baseBytes: Uint8Array, mineBytes: Uint8Array, theirsBytes: Uint8Array): Promise<boolean> {
  const files = await withDocuments([baseBytes, mineBytes, theirsBytes]);
  return !!files && hasAll(files[0]!, files[1]!, files[2]!);
}

/** `alreadyHas`, of files as read. */
async function hasAll(base: Stored, mine: Stored, theirs: Stored): Promise<boolean> {
  const [{ text: was }, { text: now }] = [await paragraphsOf(base), await paragraphsOf(mine)];
  if (now.length === was.length && now.every((text, i) => text === was[i])) return false;
  if (!(await hasText(base, mine, theirs))) return false;
  return addsText(was, now) || !!bodyChanges(await documentIn(base), await documentIn(mine))?.every((op) => op.type === 'delete' || op.type === 'removeBlocks');
}

/** Whether the text changed in `mine` since `base` is in `theirs`: true when none was. */
const hasText = async (base: Stored, mine: Stored, theirs: Stored): Promise<boolean> =>
  changesKept((await paragraphsOf(base)).text, (await paragraphsOf(mine)).text, (await paragraphsOf(theirs)).text);

/** Whether nothing was changed in `mine` since `base`. */
const unchanged = async (base: Stored, mine: Stored): Promise<boolean> => bodyChanges(await documentIn(base), await documentIn(mine))?.length === 0;

const tally = (texts: readonly string[]): Map<string, number> => {
  const out = new Map<string, number>();
  for (const text of texts) if (text.trim()) out.set(text, (out.get(text) ?? 0) + 1);
  return out;
};

/** Whether a paragraph that both sides added since `base` is in `merged` more often than in either: the same one, most likely, put in twice. */
async function twice(base: Stored, mine: Stored, theirs: Stored, merged: Stored): Promise<boolean> {
  const [was, ours, others, now] = (await Promise.all([base, mine, theirs, merged].map(paragraphsOf))).map(({ text }) => tally(text)) as [Map<string, number>, Map<string, number>, Map<string, number>, Map<string, number>];
  return [...now].some(([text, n]) => {
    const [b, m, t] = [was, ours, others].map((side) => side.get(text) ?? 0) as [number, number, number];
    return m > b && t > b && n > Math.max(m, t);
  });
}

/** What of a document is neither its text nor merged paragraph by paragraph. */
const PARTS = ['styles', 'section', 'settings', 'headersFooters'] as const;

/** Whether something besides text that `mine` has otherwise than `base` is in `merged` as `base` has it: the others started from there. */
async function goneBack(base: Stored, mine: Stored, merged: Stored): Promise<boolean> {
  if (base.wdoc && mine.wdoc) {
    for (const name of new Set([...base.entries.keys(), ...mine.entries.keys()])) {
      if (name !== DOCUMENT && name !== MARKDOWN && !same(mine.entries.get(name), base.entries.get(name)) && same(merged.entries.get(name), base.entries.get(name))) return true;
    }
  }
  const [was, now, put] = [await documentIn(base), await documentIn(mine), await documentIn(merged)];
  const part = (document: WordDocument, name: (typeof PARTS)[number]) => canonical(name === 'headersFooters' ? [...document.headersFooters] : document[name]);
  if (PARTS.some((name) => part(put, name) === part(was, name) && part(now, name) !== part(was, name))) return true;
  const [before, ours, there] = [await paragraphsOf(base), await paragraphsOf(mine), await paragraphsOf(merged)];
  const [old, looks] = [new Set(before.looks), new Set(there.looks)];
  const backTo = new Set(there.text.filter((_, i) => old.has(there.looks[i]!)));
  // (One with no text, a picture say, is looked for as it is.)
  return ours.looks.some((look, i) => !old.has(look) && !looks.has(look) && (!ours.text[i]!.trim() || backTo.has(ours.text[i]!)));
}

/**
 * `mine` merged with `theirs`, from whichever of `bases` (what it was opened from, then each version sent since) leaves nothing out that
 * was changed since any of them, and puts nothing in twice. Which one the others started from isn't known: from an earlier one, a change
 * sent and then undone looks like none at all, and one they have already is put in again; from a later one, what they never had looks taken
 * out by them. The latest is tried first. 'there' when they have it all already; null when it can't be done.
 */
export async function mergeSince(bases: readonly Uint8Array[], mine: Uint8Array, theirs: Uint8Array): Promise<Uint8Array | 'there' | null> {
  const files = bases.length ? await withDocuments([mine, theirs, ...bases]) : null;
  // (A table kept as the file it came as has no document to compare: only from a version known to be the one is it merged.)
  if (!files) return bases.length === 1 ? mergeStored(bases[0]!, mine, theirs) : null;
  const [ours, others, ...from] = files as [Stored, Stored, ...Stored[]];
  const complete = async (base: Stored, file: Stored) => (await hasAll(base, ours, file)) || (await unchanged(base, ours));
  const all = async (test: (base: Stored) => Promise<boolean>, but?: Stored): Promise<boolean> => {
    for (const base of from) if (base !== but && !(await test(base))) return false;
    return true;
  };
  for (const base of [...from].reverse()) {
    const merged = await mergeFiles(base, ours, others);
    if (!merged || (await twice(base, ours, others, merged))) continue;
    // (From the first it has all that isn't text as well: only what was undone can be missing.)
    const whole = async (other: Stored) => (base === from[0] ? await hasText(other, ours, merged) : await complete(other, merged)) && !(await goneBack(other, ours, merged));
    if (!(await all(whole, base))) continue;
    const already = others.wdoc ? others.entries : new Map([...base.entries, ...others.entries]);
    const nothingNew = merged.entries.size === already.size && [...merged.entries].every(([name, data]) => same(data, already.get(name)));
    return nothingNew ? 'there' : writeStored(merged);
  }
  return (await all((base) => complete(base, others))) ? 'there' : null;
}
