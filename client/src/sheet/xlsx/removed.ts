// What a save leaves out because nothing in the workbook has it any more (docs/spreadsheets.md, "What was deleted is not in
// the file"): the shared strings no cell shows, the caches of pivot tables that are gone, the values kept of another
// workbook nothing reads, the list of sheet names in docProps/app.xml and the picture of the workbook as it was. All of it
// is kept in the package in memory, so an undo that brings the cells or the sheet back brings these back in the next file.
//
// Taking away what was left behind is a courtesy; losing what is in use would be a disaster. So each part here goes only
// when it is certain that nothing uses it: whatever can't be read, counted or told is taken as used, and the part is as it was.

import { deflatePieces, el, elements, serializeXml, textContent } from '@golemdocs/docx';
import type { OpcPackage, Relationship, Relationships, XmlElement, ZipEntry } from '@golemdocs/docx';
import { quoteSheet } from '../formula/move.ts';
import { Kind } from '../model/column.ts';
import { externalBook } from '../externals.ts';
import type { ExternalBook } from '../externals.ts';
import { parseFormula } from '../formula/parser.ts';
import type { Node } from '../formula/parser.ts';
import { StringPool } from '../model/strings.ts';
import { isWorksheet } from '../model/workbook.ts';
import type { Workbook } from '../model/workbook.ts';
import { Worksheet } from '../model/worksheet.ts';
import { pivotCaches } from '../pivotWrite.ts';
import { SheetScanner } from './sheetScanner.ts';
import { siftStrings } from './sharedStrings.ts';

const local = (e: XmlElement): string => e.name.slice(e.name.indexOf(':') + 1);
const kid = (e: XmlElement | undefined, name: string): XmlElement | undefined => (e ? [...elements(e)].find((c) => local(c) === name) : undefined);

/** What was left out of the file as it was last written, to be brought back. */
export interface LeftOut {
  /** The shared strings as they were read, and which of them (a bit each) the file has emptied. */
  strings?: { entry: ZipEntry; emptied: Uint8Array } | undefined;
  /** Entries of the workbook's `<pivotCaches>`, with their relationships, by the cache's part. */
  caches: Map<string, { entry: XmlElement; rel: Relationship }>;
  /** What charts kept of deleted sheets, by the chart's part: the sheet, which of the part's references it is (of how many), and what its element had in it (charts/cache.ts). */
  charts?: Map<string, { name: string; index: number; of: number; children: XmlElement['children'] }[]>;
  /** docProps/app.xml as it was read. */
  app?: Uint8Array;
  /** The package's picture of itself. */
  thumbnail?: { rel: Relationship; part: string };
}

/**
 * Leaves out what is gone. `skipped`: sheet parts that are not in the file (deleted sheets'). `cells`: cells changed, or a
 * sheet went or came back (what of the rest can have changed otherwise is little, and always looked at).
 */
export async function leaveOutRemoved(book: Workbook, rels: Relationships, skipped: ReadonlySet<string>, cells: boolean): Promise<void> {
  const source = book.source!;
  const out: LeftOut = (source.leftOut ??= { caches: new Map() });
  const emptied = cells ? await emptyStrings(book, out, skipped) : !!out.strings?.emptied.some((b) => b);
  if (book.dirty) {
    await leaveOutCaches(book, out, rels, skipped);
    await leaveOutTitles(source.pkg, book, out);
  }
  if (cells || book.dirty) await leaveOutExternals(source.pkg, book);
  await leaveOutThumbnail(source.pkg, out, emptied || skipped.size > 0);
}

/** Every sheet's part that is in the file: the tabs' (whatever the file says they are), and those nothing points to. */
function sheetParts(book: Workbook, skipped: ReadonlySet<string>): Set<string> {
  const { pkg, parts } = book.source!;
  const names = [...parts.map((p) => p.part), ...pkg.partNames.filter((name) => /sheet\+xml$/i.test(pkg.contentType(name) ?? ''))];
  return new Set(names.filter((name) => name && pkg.has(name) && !skipped.has(name)));
}

/** Empties the shared strings no cell shows (each keeps its place: cells name them by it); whether there are any. */
async function emptyStrings(book: Workbook, out: LeftOut, skipped: ReadonlySet<string>): Promise<boolean> {
  const { pkg, stringsPart } = book.source!;
  if (!stringsPart || !pkg.has(stringsPart)) return false;
  const emptied = await unusedStrings(book, skipped).catch(() => null);
  const was = out.strings;
  if (emptied && was && emptied.every((b, i) => b === was.emptied[i])) return true;
  const entry = was?.entry ?? pkg.original(stringsPart);
  if (emptied && entry) {
    try {
      const sifted = await deflatePieces(siftStrings(entry.stream(), book.source!.sharedCount, (id) => !(emptied[id >> 3] & (1 << (id & 7)))));
      pkg.setDeflated(stringsPart, sifted);
      out.strings = { entry, emptied };
      return true;
    } catch {
      // Not as it was counted when it was read: as it was.
    }
  }
  if (was?.emptied.some((b) => b)) {
    pkg.set(stringsPart, await was.entry.read());
    // (The entry is still what to empty from: the package has the part as one set here now.)
    out.strings = { entry: was.entry, emptied: new Uint8Array(was.emptied.length) };
  }
  return false;
}

/** The shared strings no cell shows, a bit each; null when there are none, or it is not certain which. */
async function unusedStrings(book: Workbook, skipped: ReadonlySet<string>): Promise<Uint8Array | null> {
  const { pkg, sharedCount, parts, badIndex } = book.source!;
  if (!sharedCount || badIndex) return null;
  const used = new Uint8Array(sharedCount);
  const mark = (sheet: Worksheet) => {
    for (const column of sheet.grid.columns) {
      if (!column) continue;
      for (const { chunk } of column.chunks()) {
        const { kinds, values } = chunk;
        for (let i = chunk.dense ? chunk.count - 1 : chunk.n - 1; i >= 0; i--) if (kinds[i] === Kind.String && values[i] < sharedCount) used[values[i]] = 1;
      }
    }
  };
  const read = new Set<string>();
  book.sheets.forEach((sheet, i) => {
    if (!isWorksheet(sheet) || !parts[i].loaded) return;
    read.add(parts[i].part);
    mark(sheet);
  });
  // Sheets the model does not hold (a macro sheet, one not read, a part a lost tab may have) name strings too.
  for (const name of sheetParts(book, skipped)) {
    if (read.has(name)) continue;
    const sheet = new Worksheet('', 0);
    const scanner = new SheetScanner(sheet, new StringPool());
    scanner.sharedCount = sharedCount;
    for await (const piece of pkg.stream(name)) scanner.push(piece);
    scanner.finish();
    if (scanner.badIndex) return null;
    mark(sheet);
  }
  const { offsets, bytes } = book.strings.state();
  const emptied = new Uint8Array((sharedCount + 7) >> 3);
  let any = false;
  for (let id = 0; id < sharedCount; id++) {
    if (used[id] || (id + 1 < offsets.length ? offsets[id + 1] : bytes.length) === offsets[id]) continue;
    emptied[id >> 3] |= 1 << (id & 7);
    any = true;
  }
  return any ? emptied : null;
}

/** The caches only pivot tables of deleted sheets used (each may hold a copy of all its source's cells). */
async function leaveOutCaches(book: Workbook, out: LeftOut, rels: Relationships, skipped: ReadonlySet<string>): Promise<void> {
  const { pkg, workbookXml } = book.source!;
  const caches = kid(workbookXml, 'pivotCaches');
  if (!caches && !out.caches.size) return;
  const gone = await unusedCaches(book, skipped).catch(() => new Set<string>());
  for (const [part, { entry, rel }] of out.caches) {
    if (gone.has(part)) continue;
    entry.attrs['r:id'] = rels.add(rel.type, part);
    pivotCaches(book).children.push(entry);
    out.caches.delete(part);
  }
  for (const entry of caches ? [...elements(caches)] : []) {
    const rel = rels.byId(entry.attrs['r:id'] ?? '');
    if (local(entry) !== 'pivotCache' || !rel || !gone.has(rels.partName(rel))) continue;
    const part = rels.partName(rel);
    out.caches.set(part, { entry, rel: { ...rel } });
    caches!.children = caches!.children.filter((c) => c !== entry);
    rels.remove(rel.id);
    pkg.setAside(part);
  }
  const left = kid(workbookXml, 'pivotCaches');
  if (left && !elements(left).next().value) workbookXml.children = workbookXml.children.filter((c) => c !== left);
}

/** The caches pivot tables of deleted sheets point to, and nothing else but the workbook does. */
async function unusedCaches(book: Workbook, skipped: ReadonlySet<string>): Promise<Set<string>> {
  const { pkg, workbookPart } = book.source!;
  // A slicer or timeline goes by a cache's id, wherever the pivot tables are.
  if (pkg.partNames.some((name) => /slicer|timeline/i.test(`${name} ${pkg.contentType(name) ?? ''}`))) return new Set();
  const tablesOf = async (sheets: Iterable<string>): Promise<Set<string>> => {
    const tables = new Set<string>();
    for (const sheet of sheets) {
      const from = await pkg.relationships(sheet);
      for (const r of from.list) if (r.type.endsWith('/pivotTable')) tables.add(from.partName(r));
    }
    return tables;
  };
  const kept = await tablesOf(sheetParts(book, skipped));
  const deleted = await tablesOf(skipped);
  const gone = new Set<string>();
  const used = new Set<string>();
  for (const owner of pkg.relationshipOwners) {
    if (owner === workbookPart) continue;
    const from = await pkg.relationships(owner);
    const to = deleted.has(owner) && !kept.has(owner) ? gone : used;
    for (const r of from.list) if (!r.external) to.add(from.partName(r));
  }
  return new Set([...gone].filter((part) => !used.has(part) && /pivotCacheDefinition\+xml$/i.test(pkg.contentType(part) ?? '')));
}

/** docProps/app.xml's list of the workbook's sheets and names, once it has one that is not there any more (it need not have the list). */
async function leaveOutTitles(pkg: OpcPackage, book: Workbook, out: LeftOut): Promise<void> {
  const root = await pkg.relationships('');
  const rel = root.list.find((r) => r.type.endsWith('/extended-properties'));
  const part = rel && root.partName(rel);
  if (!part || !pkg.has(part)) return;
  if (out.app) pkg.set(part, out.app);
  else out.app = await pkg.bytes(part);
  try {
    const xml = await pkg.xml(part);
    const names = new Set([...book.sheets.flatMap((s) => [s.name, quoteSheet(s.name)]), ...book.names.map((n) => n.name)]);
    const known = (title: string) => names.has(title) || names.has(title.slice(0, Math.max(0, title.lastIndexOf('!'))));
    const titles = [...elements(kid(kid(xml, 'TitlesOfParts'), 'vector') ?? el('none'))].map((e) => textContent(e));
    if (titles.every(known)) return;
    xml.children = xml.children.filter((c) => typeof c === 'string' || !/^(TitlesOfParts|HeadingPairs)$/.test(local(c)));
    pkg.set(part, serializeXml(xml));
  } catch {
    // Not XML as it should be: as it was.
  }
}

/** The values kept of other workbooks that no formula reads any more: their links stay, as formulas number them. */
async function leaveOutExternals(pkg: OpcPackage, book: Workbook): Promise<void> {
  if (!book.externals.length) return;
  const read = await externalsRead(pkg, book).catch(() => null);
  for (const external of book.externals) {
    const unread = !!read && !read.has(external);
    if (unread === !!external.unread || !external.part || !pkg.has(external.part)) continue;
    external.unread = unread;
    external.changed = true;
  }
}

/** A reference to another workbook, in any text (`[1]Sheet!A1`, `'C:\\[Book.xlsx]Sheet'!A1`, `[1]!Name`). */
const OUTSIDE = /\[[^[\]<>"]*\][^<>"[\]]*!/;

/** The other workbooks something here reads; null when that is not certain, and all are to be taken as read. */
async function externalsRead(pkg: OpcPackage, book: Workbook): Promise<Set<ExternalBook> | null> {
  // A macro sheet's formulas are not known, nor those of a sheet not read.
  if (!book.sheets.every(isWorksheet) || book.source!.parts.some((p) => !p.loaded)) return null;
  const read = new Set<ExternalBook>();
  /** Notes what a formula reads; false when that is not certain. */
  const note = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return true;
    const n = value as Node;
    // A reference made of text may name any book.
    if (n.t === 'str') return !n.v.includes('[');
    if (n.t === 'func' && n.name === 'INDIRECT') return false;
    // (`'C:\\d\\[Book.xlsx]Sheet'!A1` reads as a sheet of that name.)
    if ('sheet' in n && n.sheet && `${n.sheet.first}${n.sheet.last ?? ''}`.includes('[')) return false;
    if ('sheet' in n && n.sheet?.book !== undefined) {
      const external = externalBook(book.externals, n.sheet.book);
      if (!external) return false;
      read.add(external);
    }
    return Object.values(value).every(note);
  };
  const texts = new Set(book.names.map((n) => n.formula));
  for (const sheet of book.sheets as Worksheet[]) for (const column of sheet.grid.columns) for (const run of column?.formulas ?? []) texts.add(run.text);
  // (What does not read throws.)
  for (const text of texts) if ((text.includes('[') || /INDIRECT/i.test(text)) && !note(parseFormula(text))) return null;
  if (book.externals.every((e) => read.has(e))) return read;

  // Anything else that names a book (rules, charts, drawings, extensions) is not looked into: all are taken as read.
  const decoder = new TextDecoder();
  for (const sheet of book.sheets as Worksheet[]) {
    const { conditional, validations, charts, tables, pivots, links } = sheet;
    const around = sheet.xml ? decoder.decode(sheet.xml.prefix) + decoder.decode(sheet.xml.suffix) : '';
    if (OUTSIDE.test(around) || [conditional, validations, charts, tables, pivots, links].some((x) => JSON.stringify(x)?.split('"').some((t) => OUTSIDE.test(t)))) return null;
  }
  const { stringsPart, workbookPart, parts } = book.source!;
  const looked = new Set([stringsPart, workbookPart, ...parts.map((p) => p.part), ...book.externals.map((e) => e.part), ...(book.source!.had?.keys() ?? [])]);
  for (const name of pkg.partNames) if (!looked.has(name) && /\.(xml|vml)$/i.test(name) && OUTSIDE.test(await pkg.text(name))) return null;
  return read;
}

/** The picture of the workbook that some files have (its first sheet, as it was when Excel saved it). */
async function leaveOutThumbnail(pkg: OpcPackage, out: LeftOut, gone: boolean): Promise<void> {
  const root = await pkg.relationships('');
  if (!gone) {
    if (out.thumbnail) root.add(out.thumbnail.rel.type, out.thumbnail.part);
    out.thumbnail = undefined;
    return;
  }
  const rel = root.list.find((r) => r.type.endsWith('/thumbnail') && !r.external);
  if (!rel) return;
  out.thumbnail = { rel: { ...rel }, part: root.partName(rel) };
  root.remove(rel.id);
  pkg.setAside(out.thumbnail.part);
}
