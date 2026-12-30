// The values a chart's part keeps of the cells it reads (`<c:numCache>`, `<c:strCache>`), brought up to date when a
// workbook is saved (docs/spreadsheets.md, M6). Excel reads the cells again; what shows a file without doing so (a preview,
// another program) shows these.

import { cloneElement, el, elements, serializeXml, textContent } from '@golemdocs/docx';
import type { OpcPackage, XmlElement } from '@golemdocs/docx';
import { displayText } from '../format/display.ts';
import { ERRORS, Kind } from '../model/column.ts';
import { isWorksheet } from '../model/workbook.ts';
import type { Workbook } from '../model/workbook.ts';
import type { CellRange, Worksheet } from '../model/worksheet.ts';
import { parseRange } from '../refs.ts';
import type { LeftOut } from '../xlsx/removed.ts';
import { kid, kids, local } from './model.ts';

/** The cells a chart's reference names, or null (a name, several ranges, a sheet whose cells are not read). */
function cellsOf(book: Workbook, ref: string): { sheet: Worksheet; range: CellRange } | null {
  const m = /^(?:'((?:[^']|'')+)'|([^'!()[\],]+))!([$A-Z0-9:]+)$/i.exec(ref.trim());
  const range = m && parseRange(m[3].replace(/\$/g, ''));
  if (!m || !range) return null;
  const name = (m[1]?.replace(/''/g, "'") ?? m[2]).toLowerCase();
  const index = book.sheets.findIndex((s) => s.name.toLowerCase() === name);
  const sheet = book.sheets[index];
  return sheet && isWorksheet(sheet) && book.source?.parts[index].loaded ? { sheet, range } : null;
}

/** Brings one cache up to date; whether it was not. */
function refresh(book: Workbook, holder: XmlElement, visibleOnly: boolean): boolean {
  const text = local(holder) === 'strRef';
  const f = kid(holder, 'f');
  const found = f && cellsOf(book, textContent(f));
  if (!found) return false;
  const name = text ? 'strCache' : 'numCache';
  let cache = kid(holder, name);
  if (!cache) {
    // None (one was dropped when the reference changed, by versions before 0.71.3): it goes after the reference.
    cache = el(f.name.replace(/[^:]*$/, name));
    holder.children.splice(holder.children.indexOf(f) + 1, 0, cache);
  }
  const { sheet, range: r } = found;
  // Points go along the cells, row by row; those of hidden rows and columns are left out, as Excel does.
  const places = (hidden: (i: number) => boolean, from: number, to: number): { count: number; at: Int32Array } => {
    const at = new Int32Array(to - from + 1);
    let count = 0;
    for (let i = from; i <= to; i++) at[i - from] = visibleOnly && hidden(i) ? -1 : count++;
    return { count, at };
  };
  const rows = places((i) => sheet.rowSizes.hidden(i), r.r0, r.r1);
  const cols = places((i) => sheet.colSizes.hidden(i), r.c0, r.c1);
  const count = rows.count * cols.count;
  // With every cell hidden there is nothing to show: the values it had stay.
  if (!count) return false;
  const now = new Map<number, string>();
  for (let c = r.c0; c <= r.c1; c++) {
    const col = cols.at[c - r.c0];
    if (col < 0) continue;
    sheet.grid.columns[c]?.forEach(r.r0, r.r1 + 1, (row, kind, value, style) => {
      const at = rows.at[row - r.r0];
      if (at < 0 || kind === Kind.Empty || kind === Kind.Blank) return;
      const v = kind === Kind.Error ? ERRORS[value] : text ? displayText(book, kind, value, style).text : kind === Kind.Number ? String(value) : null;
      if (v !== null && v !== undefined) now.set(at * cols.count + col, v);
    });
  }
  const old = new Map(kids(cache, 'pt').map((p) => [+(p.attrs.idx ?? 0), p]));
  const said = (p: XmlElement | undefined) => (p ? textContent(kid(p, 'v') ?? p) : undefined);
  const same = (a: string | undefined, b: string | undefined) => a === b || (!text && a !== undefined && b !== undefined && +a === +b);
  const size = kid(cache, 'ptCount');
  if (+(size?.attrs.val ?? 0) === count && [...new Set([...old.keys(), ...now.keys()])].every((i) => same(said(old.get(i)), now.get(i)))) return false;
  const prefix = cache.name.slice(0, cache.name.indexOf(':') + 1);
  const points = [...now].sort((a, b) => a[0] - b[0]).map(([idx, v]) => el(`${prefix}pt`, { ...old.get(idx)?.attrs, idx }, [el(`${prefix}v`, {}, [v])]));
  const rest = cache.children.filter((k) => typeof k !== 'string' && local(k) !== 'pt' && local(k) !== 'ptCount') as XmlElement[];
  cache.children = [...rest.filter((k) => local(k) === 'formatCode'), el(`${prefix}ptCount`, { val: count }), ...points, ...rest.filter((k) => local(k) !== 'formatCode')];
  return true;
}

/** Every reference in a chart's part, in order, with the element that holds it (and its values). */
function references(e: XmlElement, out: { holder: XmlElement; f: XmlElement }[] = []): { holder: XmlElement; f: XmlElement }[] {
  const f = kid(e, 'f');
  if (f) out.push({ holder: e, f });
  for (const k of elements(e)) references(k, out);
  return out;
}

/** The deleted sheet's name a reference has, in lower case, or null. (Another name before the `!` may be a workbook's: `Book.xlsx!Name`.) */
function deletedSheet(book: Workbook, ref: string): string | null {
  const m = /^(?:'((?:[^']|'')+)'|([^'!()[\],]+))!/.exec(ref.trim());
  const name = m && (m[1]?.replace(/''/g, "'") ?? m[2]).toLowerCase();
  return name && book.source?.deleted?.has(name) ? name : null;
}

/**
 * Takes away what a chart keeps of sheets deleted here, wherever it names one (a title, error bars, labels), and puts it
 * back when the sheet is there again: what the model holds of a chart is only its series.
 */
function forget(book: Workbook, part: string, root: XmlElement): boolean {
  const there = (name: string) => book.sheets.some((s) => s.name.toLowerCase() === name);
  const all = references(root);
  const out: LeftOut = (book.source!.leftOut ??= { caches: new Map() });
  const kept: NonNullable<LeftOut['charts']> = (out.charts ??= new Map());
  let changed = false;
  const left = (kept.get(part) ?? []).filter(({ name, index, of, children }) => {
    if (!there(name)) return true;
    const at = all[index];
    // (Not in a chart changed since so that it is another reference's place.)
    if (all.length === of && textContent(at.f) === '#REF!') {
      at.holder.children = children;
      changed = true;
    }
    return false;
  });
  all.forEach(({ holder, f }, index) => {
    const name = deletedSheet(book, textContent(f));
    if (!name || there(name)) return;
    left.push({ name, index, of: all.length, children: cloneElement(holder).children });
    f.children = ['#REF!'];
    holder.children = holder.children.filter((k) => typeof k === 'string' || !/Cache$/.test(local(k)));
    changed = true;
  });
  if (left.length) kept.set(part, left);
  else kept.delete(part);
  return changed;
}

/** Brings the values kept in a sheet's charts' parts up to date with the cells, for those that read a sheet that changed. `gone`: a sheet was deleted, or came back, so any chart may have read it. */
export async function refreshChartCaches(pkg: OpcPackage, book: Workbook, sheet: Worksheet, changed: ReadonlySet<Worksheet>, gone: boolean): Promise<void> {
  // A chart on a sheet written now may have been given other references.
  const own = changed.has(sheet);
  for (const c of sheet.charts) {
    const refs = c.chart.groups.flatMap((g) => g.series.flatMap((s) => [s.nameRef, s.catRef, s.xRef, s.valRef]));
    if (!pkg.has(c.part) || !(own || gone || refs.some((ref) => ref && changed.has(cellsOf(book, ref)?.sheet as Worksheet)))) continue;
    const root = await pkg.xml(c.part);
    let stale = forget(book, c.part, root);
    const holders: [XmlElement, boolean][] = [];
    const walk = (e: XmlElement, name = false) => {
      if (local(e) === 'numRef' || local(e) === 'strRef') holders.push([e, name]);
      else for (const k of elements(e)) walk(k, name || local(k) === 'tx');
    };
    walk(root);
    const only = kid(kid(root, 'chart'), 'plotVisOnly');
    const visibleOnly = !!only && only.attrs.val !== '0' && only.attrs.val !== 'false';
    // (A series' name shows though its cell is hidden.)
    for (const [h, name] of holders) stale = refresh(book, h, visibleOnly && !name) || stale;
    if (stale) pkg.set(c.part, serializeXml(root));
  }
}
