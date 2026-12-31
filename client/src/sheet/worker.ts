// The sheet worker (docs/spreadsheets.md, "The model lives in a worker"): it holds the open workbook, reads it (from its
// memory image when one matches the file, else from the .xlsx), answers the page's requests for tiles and cell contents,
// applies edits with undo, and saves. Messages are in protocol.ts.
//
// Reading gives way to the event loop between pieces, so tile requests are answered while a big sheet is still coming in.

import { anchorBox, type SheetDrawing } from './drawings.ts';
import { linkAddress } from './links.ts';
import { pivotButtons, pivotChoice, pivotFieldItems, pivotLookOf } from './pivot.ts';
import { calculateDataTables, goalSeek, runSolver, scenarioSummaryRows } from './whatIf.ts';
import { readSolverModel } from './solver.ts';
import { delimitedWdoc, type SheetLayout } from '../formats/wdoc.ts';
import { applySheetLayout, DELIMITED_BATCH, DelimitedLoad, sheetLayout, writeDelimitedSheet } from './delimited.ts';
import type { DelimitedFormat, DelimitedKind } from './delimited.ts';
import { printNames } from './print.ts';
import { parseRange, rangeName } from './refs.ts';
import { quoteSheet } from './formula/move.ts';
import type { CellRange } from './model/worksheet.ts';
import { currentRegion } from './edit.ts';
import { usedExtent } from './region.ts';
import { chartScene } from './charts/scene.ts';
import { sparklineScene } from './charts/sparklineScene.ts';
import { tableFilter } from './tables.ts';
import { hasPassword, hiddenFormula, isProtected, lockedCell } from './protection.ts';
import { fingerprint } from '../image/container.ts';
import { Kind, MAX_COLUMNS, MAX_ROWS } from './model/column.ts';
import { isWorksheet } from './model/workbook.ts';
import type { Workbook } from './model/workbook.ts';
import type { Worksheet } from './model/worksheet.ts';
import type { Sizes } from './model/sizes.ts';
import { displayText, editText } from './format/display.ts';
import { look, untoggled } from './format/styleChange.ts';
import { fromFileFormula } from './formula/fileNames.ts';
import { shiftFormula } from './formula/shift.ts';
import { History, contentsWritten } from './edit.ts';
import { columnTexts } from './columnTexts.ts';
import { liveRangeIn } from '../live/sheetRanges.ts';
import { Engine } from './formula/engine.ts';
import { ConditionalPainter } from './conditional.ts';
import { filterValues } from './filter.ts';
import { allows, listChoices, validationAt } from './validation.ts';
import { resolveColor } from './model/theme.ts';
import type { CellBox } from './formula/engine.ts';
import { mapWorkbook, workbookImage } from './image.ts';
import { cellTile, drawCells, printData, overviewTile, TileCache } from './tiles.ts';
import type { BookInfo, CellContent, Changed, EditOp, FromWorker, SheetInfo, ToWorker } from './protocol.ts';
import { loadSheet, readWorkbook } from './xlsx/read.ts';
import { writeWorkbook } from './xlsx/write.ts';
import { copyRange } from './clipboard.ts';
import { liveAddress } from '../live/sheetAddress.ts';
import { findNext } from './find.ts';

let book: Workbook | null = null;
let cache: TileCache | null = null;
let history: History | null = null;
let engine: Engine | null = null;
/** The open file's fingerprint (what its image must match). */
let source: { sha256: string; size: number } | null = null;
/** A CSV or TSV file in the grid: how to write it back (null for a workbook). */
let delimited: DelimitedFormat | null = null;
/** A save under way: edits wait for it, so the file is written from one state of the workbook (tiles and reads go on). */
let saving: Promise<unknown> | null = null;
/** A recalculation under way (it gives way to tile requests): edits and saves wait for it. */
let calculating: Promise<unknown> | null = null;
/** The open workbook being read (its rows streaming in): edits and saves wait for it, tiles and reads go on. */
let loading: Promise<unknown> | null = null;
/** Settles once the workbook being opened can be shown; messages that come before then wait for it. */
let ready: Promise<void> | null = null;

/**
 * A number for each sheet's drawings as placed: a new list (they are never changed in place) gets a new one, and so does a
 * change of the row heights or column widths they are placed by (a resize, hiding, a filter), so the page places them again.
 */
const drawingVersions = new WeakMap<readonly SheetDrawing[], { sizes: string; version: number }>();
let nextDrawingVersion = 1;
const drawingsVersion = (list: readonly SheetDrawing[], rows: Sizes, cols: Sizes): number => {
  const sizes = `${rows.revision}:${cols.revision}`;
  let known = drawingVersions.get(list);
  if (known?.sizes !== sizes) drawingVersions.set(list, (known = { sizes, version: nextDrawingVersion++ }));
  return known.version;
};

const post = (message: FromWorker, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(message, transfer);

/**
 * Waits until the workbook is all read and no save or recalculation is under way (another edit may start one while this
 * waits, so it checks again). Tiles and cells are answered while a large file is still coming in; edits and saves wait.
 */
async function settled(): Promise<void> {
  while (saving || calculating || loading) {
    await loading;
    await saving;
    await calculating;
  }
}

/** Lets messages that arrived meanwhile be handled (a read of a big file awaits this between pieces). */
const yieldToEvents = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function info(b: Workbook): BookInfo {
  return {
    sheets: b.sheets.map((sheet, i): SheetInfo => {
      if (!isWorksheet(sheet)) {
        return { name: sheet.name, state: sheet.state, grid: false, rows: 0, cols: 0, rowSizes: { defaultSize: 15, own: null, hidden: null }, colSizes: { defaultSize: 48, own: null, hidden: null }, pane: null, gridlines: true, zoom: 100, active: { row: 0, col: 0 }, merges: [], loaded: true };
      }
      return {
        name: sheet.name,
        state: sheet.state,
        grid: true,
        ...usedExtent(b, sheet),
        rowSizes: sheet.rowSizes.state(),
        colSizes: sheet.colSizes.state(),
        pane: sheet.pane,
        gridlines: sheet.view.gridlines,
        zoom: sheet.view.zoom,
        active: sheet.view.active,
        merges: sheet.merges,
        loaded: b.source?.parts[i]?.loaded ?? true,
        outline: sheet.rowOutline.size || sheet.colOutline.size ? { rows: [...sheet.rowOutline].slice(0, 200000).map(([i, o]): [number, number, boolean] => [i, o.level, o.collapsed]), cols: [...sheet.colOutline].map(([i, o]): [number, number, boolean] => [i, o.level, o.collapsed]) } : undefined,
        charts: sheet.charts.length || undefined,
        drawings: sheet.drawings.length ? { count: sheet.drawings.length, version: drawingsVersion(sheet.drawings, sheet.rowSizes, sheet.colSizes) } : undefined,
        sparklines: sheet.sparklines.some((g) => g.sparklines.length) || undefined,
        pivots: sheet.pivots.length ? sheet.pivots.map((p) => ({ name: p.name, range: { ...p.location, r0: Math.max(0, p.location.r0 - (p.pageFields.length ? p.pageFields.length + 1 : 0)) } })) : undefined,
        pivotButtons: sheet.pivots.length
          ? sheet.pivots.flatMap((p, pivot) => {
              const look = pivotLookOf(b, p);
              return look ? pivotButtons(p, look).map((x) => ({ ...x, pivot, style: sheet.styleAt(x.row, x.col), fields: x.fields.map((field) => ({ field, name: p.cache.fields[field]?.name ?? '' })) })) : [];
            })
          : undefined,
        protection: isProtected(sheet.protection) ? { password: hasPassword(sheet.protection) } : undefined,
        notes: sheet.notes.length ? sheet.notes.slice(0, 20000).map((n): [number, number] => [n.row, n.col]) : undefined,
        links: sheet.links.length ? sheet.links.slice(0, 20000).map((l) => ({ ref: l.ref, address: linkAddress(l), ...(l.tooltip && { tooltip: l.tooltip }) })) : undefined,
        filter: sheet.autoFilter ? { range: sheet.autoFilter.range, filtered: sheet.autoFilter.columns.map((c) => sheet.autoFilter!.range.c0 + c.col), heads: headerStyles(sheet, sheet.autoFilter.range) } : undefined,
        tableFilters: sheet.tables.some((t) => tableFilter(t))
          ? sheet.tables.flatMap((t) => {
              const f = tableFilter(t);
              return f ? [{ table: t.displayName, range: f.range, filtered: f.columns.filter((c) => c.values !== null).map((c) => f.range.c0 + c.col), heads: headerStyles(sheet, f.range) }] : [];
            })
          : undefined,
      };
    }),
    activeSheet: b.activeSheet,
    canUndo: history?.canUndo ?? false,
    canRedo: history?.canRedo ?? false,
  };
}

/** `opened` is called once the workbook can be shown (its first rows are in); the promise settles once all of it is read. */
async function open(bytes: Uint8Array, image: Uint8Array | null, name = '', format: DelimitedKind | undefined, layout: SheetLayout | undefined, opened: () => void): Promise<void> {
  const started = performance.now();
  source = await fingerprint(bytes);
  delimited = null;
  if (format) {
    // A CSV or TSV file: read into one sheet a batch of rows at a time, shown as they come in (as an .xlsx sheet streams
    // in), then its formulas calculated; it has no memory image.
    const load = new DelimitedLoad(bytes, name, format);
    let more = load.step(DELIMITED_BATCH);
    book = load.book;
    if (layout) applySheetLayout(book.sheets[0] as Worksheet, layout);
    delimited = load.format;
    cache = new TileCache(book);
    history = new History(book);
    engine = new Engine(book);
    painters = new Map();
    post({ t: 'opened', info: info(book), fromImage: false, ms: performance.now() - started });
    opened();
    while (more) {
      await yieldToEvents();
      more = load.step(DELIMITED_BATCH);
      cache.forgetOverview(0);
      post({ t: 'progress', sheet: 0, rows: load.rows });
    }
    engine.recalculateAll();
    post({ t: 'loaded', info: info(book) });
    return;
  }
  const mapped = await mapWorkbook(image, bytes, source).catch(() => null);
  // From the file: the workbook's structure first, then the active sheet as it streams in (shown as it comes), then the rest.
  book = mapped ?? (await readWorkbook(bytes, { structureOnly: true }));
  cache = new TileCache(book);
  history = new History(book);
  engine = new Engine(book);
  painters = new Map();
  post({ t: 'opened', info: info(book), fromImage: !!mapped, ms: performance.now() - started });
  opened();
  if (!mapped) {
    const active = book.activeSheet;
    const progress = (sheet: number, rows: number) => {
      cache!.forgetOverview(sheet);
      post({ t: 'progress', sheet, rows });
    };
    await loadSheet(book, active, progress, yieldToEvents);
    for (let i = 0; i < book.sheets.length; i++) {
      if (book.source?.parts[i]?.loaded) continue;
      await yieldToEvents();
      await loadSheet(book, i, undefined, yieldToEvents);
    }
    engine?.formulasChanged();
    engine?.remember();
    // A file that asks to be calculated on opening is (its values may be missing), as Excel does.
    if (book.fullCalcOnLoad) resetEngine(byOldVersion());
    await refreshStale();
    post({ t: 'loaded', info: info(book) });
    // The image of what was just read, for the next open (the page keeps it next to the file).
    const made = workbookImage(book, source, false);
    post({ t: 'image', bytes: made.buffer as ArrayBuffer, sha256: source.sha256 }, [made.buffer as ArrayBuffer]);
  } else if (byOldVersion()) {
    await refreshStale();
    post({ t: 'loaded', info: info(book) });
  }
}

/** Whether a version of this app before 0.71.3 saved the file (`stale`, whichever way it asks to be calculated). */
const byOldVersion = (): boolean => book!.source?.pkg.stamp === 0;

/** A file whose results may be old: those that can be are calculated once (doubt.ts). Sheets whose results come out otherwise are written with the next save. */
async function refreshStale(): Promise<void> {
  if (!book!.stale) {
    if (byOldVersion() && !book!.fullCalcOnLoad) engine!.settleRanges();
    return;
  }
  if (!book!.fullCalcOnLoad) {
    // (What-if data tables are calculated with the next edit.)
    await engine!.refreshOld(yieldToEvents);
    painters = new Map();
    for (let i = 0; i < book!.sheets.length; i++) cache!.forgetOverview(i);
  }
  book!.stale = false;
}

/** Each sheet's conditional formats, as they are worked out for the tiles; forgotten whenever cells change. */
let painters = new Map<number, ConditionalPainter>();

function painterFor(index: number, sheet: Worksheet): ConditionalPainter {
  let painter = painters.get(index);
  if (!painter) painters.set(index, (painter = new ConditionalPainter(engine!, index, sheet, (c) => resolveColor(c, book!.theme, 0, book!.styles.indexedColors) & 0xffffff)));
  return painter;
}

/**
 * After an edit: why it may not stand, or null. A live range among the cells it wrote (`written`, worked out before the
 * edit: a sort's region from the rows before they moved), or a validation rule (with the Stop style) that does not allow
 * what was typed.
 */
function refused(index: number, op: EditOp, written: CellRange[] | null): string | null {
  // A live range is filled from its source: an edit of its cells would be undone at the next update (docs/live-blocks.md §9).
  const live = (written && liveRangeIn(book!, index, written)) || (op.kind === 'moveCells' && liveRangeIn(book!, op.from, [op.source]));
  if (live) return `live:${live.tag.source}`;
  const sheet = book!.sheets[index];
  if (op.kind !== 'input' || !engine || !sheet || !isWorksheet(sheet) || !sheet.validations.length) return null;
  const { r0, c0, r1, c1 } = op.range;
  for (let row = r0; row <= Math.min(r1, r0 + 999); row++) {
    for (let col = c0; col <= Math.min(c1, c0 + 99); col++) {
      const rule = validationAt(sheet.validations, row, col);
      if (!rule || rule.errorStyle !== 'stop' || !rule.showError || sheet.grid.columns[col]?.formulaAt(row)) continue;
      if (!allows(rule, engine.value(index, row, col), engine, index, row, col)) return rule.error || 'invalidValue';
    }
  }
  return null;
}

/** A fresh engine for the workbook as it now is, with every formula calculated again: after a sheet is deleted (or comes back). */
function resetEngine(old = false): void {
  engine = new Engine(book!);
  engine.recalculateAll(old);
  calculateDataTables(book!, engine);
  for (let i = 0; i < book!.sheets.length; i++) cache!.forgetOverview(i);
}

/** Brings formulas up to date after an edit of a sheet, adding the cells they changed to what the page redraws. */
async function recalculate(sheet: number, changed: Changed): Promise<void> {
  if (!engine || (!changed.ranges.length && !engine.sheetsChanged)) return;
  const first: CellBox[] = [];
  if (engine.sheetsChanged) {
    const after = engine.afterSheets();
    engine = after.engine;
    first.push(...after.changed);
  }
  engine.formulasChanged();
  const boxes: CellBox[] = changed.ranges.map((r) => ({ sheet, ...r }));
  const elsewhere = new Set<number>();
  if (changed.cutFrom) {
    boxes.push({ sheet: changed.cutFrom.sheet, ...changed.cutFrom.range });
    elsewhere.add(changed.cutFrom.sheet);
    cache!.forgetOverview(changed.cutFrom.sheet);
  }
  const work = engine.recalculateInSlices(boxes, yieldToEvents, history!.edited);
  calculating = work.catch(() => undefined);
  const done = await work.finally(() => (calculating = null));
  done.push(...first);
  // Data tables are worked out again from the values just calculated.
  done.push(...calculateDataTables(book!, engine));
  // Conditional formats look at the values just calculated.
  painters = new Map();
  for (const box of done) {
    if (box.sheet === sheet) changed.ranges.push({ r0: box.r0, c0: box.c0, r1: box.r1, c1: box.c1 });
    else elsewhere.add(box.sheet);
    cache!.forgetOverview(box.sheet);
  }
  if (elsewhere.size) changed.elsewhere = [...elsewhere];
}

/** A filter's header cells' styles, so each button can stand level with its header's text. */
function headerStyles(sheet: Worksheet, range: CellRange): [number, number][] {
  const out: [number, number][] = [];
  const row = range.r0;
  for (let col = range.c0; col <= Math.min(range.c1, range.c0 + 4096); col++) out.push([col, sheet.styleAt(row, col)]);
  return out;
}

function cellContent(sheet: Worksheet, row: number, col: number): CellContent {
  const column = sheet.grid.columns[col];
  const kind = column?.kind(row) ?? Kind.Empty;
  const value = column?.value(row) ?? 0;
  const style = column?.style(row) ?? 0;
  const run = column?.formulaAt(row);
  const display = displayText(book!, kind, value, style, 255).text;
  const cellLook = look(book!.styles, book!.theme, sheet.styleAt(row, col));
  const locked = isProtected(sheet.protection) && lockedCell(book!, sheet, row, col) && { locked: true };
  const number = kind === Kind.Number && { number: value };
  if (run) {
    // A hidden cell's formula is not shown while its sheet is protected: only its value.
    if (hiddenFormula(book!, sheet, row, col)) return { input: display, display, isFormula: false, look: cellLook, ...locked };
    const text = row === run.originRow && col === run.originCol ? run.text : shiftFormula(run.text, row - run.originRow, col - run.originCol);
    return { input: '=' + fromFileFormula(text), display, isFormula: true, look: cellLook, ...number, ...(validationAt(sheet.validations, row, col)?.type === 'list' && { list: true }), ...locked };
  }
  const rule = validationAt(sheet.validations, row, col);
  return { input: editText(book!, kind, value, style), display, isFormula: false, look: cellLook, ...number, ...(rule?.type === 'list' && rule.dropDown && { list: true }), ...locked };
}

/** Where Ctrl+arrow goes from a cell: the edge of the block of filled cells it is in, or the next filled cell, or the sheet's edge. */
function jump(sheet: Worksheet, row: number, col: number, dRow: number, dCol: number): { row: number; col: number } {
  const filled = (r: number, c: number) => r >= 0 && c >= 0 && r < MAX_ROWS && c < MAX_COLUMNS && sheet.grid.filled(r, c);
  const limitRow = dRow > 0 ? MAX_ROWS - 1 : 0;
  const limitCol = dCol > 0 ? MAX_COLUMNS - 1 : 0;
  let r = row;
  let c = col;
  const next = () => {
    r += dRow;
    c += dCol;
  };
  const atLimit = () => (dRow && r === limitRow) || (dCol && c === limitCol);
  if (atLimit()) return { row: r, col: c };
  if (filled(r, c) && filled(r + dRow, c + dCol)) {
    while (!atLimit() && filled(r + dRow, c + dCol)) next();
    return { row: r, col: c };
  }
  // Empty cells to skip: past the data, go straight to the edge rather than walk a million rows.
  const lastRow = sheet.grid.rows;
  const lastCol = sheet.grid.cols;
  do {
    next();
    if ((dRow > 0 && r >= lastRow) || (dCol > 0 && c >= lastCol)) return { row: dRow ? limitRow : r, col: dCol ? limitCol : c };
  } while (!atLimit() && !filled(r, c));
  return { row: r, col: c };
}

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const m = event.data;
  try {
    if (m.t === 'open') {
      book = null;
      let opened!: () => void;
      ready = new Promise<void>((resolve) => (opened = resolve));
      const reading = open(new Uint8Array(m.bytes), m.image ? new Uint8Array(m.image) : null, m.name, m.format, m.layout, opened);
      loading = reading.then(
        () => undefined,
        () => undefined,
      );
      try {
        await reading;
      } finally {
        loading = null;
        opened();
      }
      return;
    }
    // A message sent just after `open` (a save) waits for the workbook rather than failing.
    if (!book && ready) await ready;
    if (!book || !cache || !history) throw new Error('no workbook is open');
    switch (m.t) {
      case 'tiles': {
        const sheet = book.sheets[m.sheet];
        if (!sheet || !isWorksheet(sheet)) return post({ t: 'tiles', id: m.id, cells: [], overview: [] });
        const conditional = sheet.conditional.length && engine ? painterFor(m.sheet, sheet) : undefined;
        const cells = m.keys.filter((k) => k.level === 0).map((k) => cellTile(book!, m.sheet, sheet, k, cache!, conditional));
        const overview = m.keys.filter((k) => k.level > 0).map((k) => overviewTile(book!, m.sheet, sheet, k, cache!, conditional));
        post({ t: 'tiles', id: m.id, cells, overview }, overview.map((o) => o.rgba.buffer as ArrayBuffer).filter((b, i, all) => b.byteLength && all.indexOf(b) === i));
        return;
      }
      case 'mapPicture': {
        const sheet = book.sheets[m.sheet];
        if (!sheet || !isWorksheet(sheet)) return post({ t: 'mapPicture', id: m.id, rgba: new Uint8Array(0) });
        const conditional = sheet.conditional.length && engine ? painterFor(m.sheet, sheet) : undefined;
        const rgba = drawCells(book, sheet, m.x, m.y, m.texel, cache, conditional, m.w, m.h);
        post({ t: 'mapPicture', id: m.id, rgba }, [rgba.buffer as ArrayBuffer]);
        return;
      }
      case 'styles':
        return post({ t: 'styles', id: m.id, styles: m.ids.map((i) => [i, cache!.style(i)]) });
      case 'cell': {
        const sheet = book.sheets[m.sheet];
        const content = sheet && isWorksheet(sheet) ? cellContent(sheet, m.row, m.col) : { input: '', display: '', isFormula: false };
        return post({ t: 'cell', id: m.id, content });
      }
      case 'edit': {
        await settled();
        const target = book.sheets[m.sheet];
        if (m.op.kind === 'format' && m.op.toggle && target && isWorksheet(target)) m.op.change = untoggled(m.op.change, look(book.styles, book.theme, target.styleAt(m.op.toggle.row, m.op.toggle.col)));
        const written = contentsWritten(m.op, target && isWorksheet(target) ? target.grid : undefined);
        const changed = history.apply(m.sheet, m.op, engine?.filled());
        const refusal = refused(m.sheet, m.op, written);
        if (refusal !== null) {
          history.refuse();
          return post({ t: 'changed', id: m.id, changed: { ranges: [], message: refusal, info: info(book) } });
        }
        cache.forgetOverview(m.sheet);
        painters = new Map();
        if (m.op.kind === 'deleteSheet') resetEngine();
        else await recalculate(m.sheet, changed);
        // A formula typed or pasted that makes a circular reference is warned of, as Excel does.
        const loop = m.op.kind === 'input' || m.op.kind === 'paste' || m.op.kind === 'pasteCells' || m.op.kind === 'moveCells' || m.op.kind === 'fill' ? engine?.circularCell() : null;
        if (loop && !changed.message) {
          const at = rangeName({ r0: loop.row, c0: loop.col, r1: loop.row, c1: loop.col });
          changed.message = `circular:${loop.sheet === m.sheet ? at : `${quoteSheet(book.sheets[loop.sheet].name)}!${at}`}`;
        }
        changed.info = info(book);
        return post({ t: 'changed', id: m.id, changed });
      }
      case 'undo':
      case 'redo': {
        await settled();
        const changed = (m.t === 'undo' ? history.undo() : history.redo()) ?? { ranges: [] };
        painters = new Map();
        for (let i = 0; i < book.sheets.length; i++) cache.forgetOverview(i);
        if (history.lastKind === 'deleteSheet') resetEngine();
        else await recalculate(history.lastSheet, changed);
        changed.info = info(book);
        return post({ t: 'changed', id: m.id, changed });
      }
      case 'filterValues': {
        const sheet = book.sheets[m.sheet];
        if (m.pivot) {
          const p = sheet && isWorksheet(sheet) ? sheet.pivots[m.pivot.index] : undefined;
          const items = p ? pivotFieldItems(p, m.pivot.field) : { values: [], shown: null };
          return post({ t: 'filterValues', id: m.id, values: items.values, blanks: false, shown: items.shown, shownBlanks: true });
        }
        const table = m.table && sheet && isWorksheet(sheet) ? sheet.tables.find((t) => t.displayName === m.table) : undefined;
        const filter = sheet && isWorksheet(sheet) ? (m.table ? table && tableFilter(table) : sheet.autoFilter) : null;
        if (!sheet || !isWorksheet(sheet) || !filter) return post({ t: 'filterValues', id: m.id, values: [], blanks: false, shown: null, shownBlanks: true });
        const { values, blanks } = filterValues(book, sheet, filter, m.col);
        const column = filter.columns.find((c) => c.col === m.col - filter.range.c0);
        return post({ t: 'filterValues', id: m.id, values, blanks, shown: column?.values ?? null, shownBlanks: column ? column.blanks : true });
      }
      case 'thumbnail': {
        const sheet = book.sheets[m.sheet];
        if (!sheet || !isWorksheet(sheet)) return post({ t: 'thumbnail', id: m.id, tile: null, cols: [], rows: [] });
        const tile = cellTile(book, m.sheet, sheet, { level: 0, tx: 0, ty: 0 }, cache);
        return post({ t: 'thumbnail', id: m.id, tile, cols: Array.from({ length: 16 }, (_, c) => sheet.colSizes.size(c)), rows: Array.from({ length: 64 }, (_, r) => sheet.rowSizes.size(r)) });
      }
      case 'pageSetup': {
        const sheet = book.sheets[m.sheet];
        if (!sheet || !isWorksheet(sheet)) return;
        return post({ t: 'pageSetup', id: m.id, setup: sheet.pageSetup, ...printNames(book.names, m.sheet) });
      }
      case 'print': {
        await settled();
        const sheet = book.sheets[m.sheet];
        if (!sheet || !isWorksheet(sheet)) return;
        const conditional = sheet.conditional.length && engine ? painterFor(m.sheet, sheet) : undefined;
        const data = printData(book, m.sheet, sheet, cache, conditional);
        // Charts and sparklines print where they are, in each page's cells.
        if (engine) {
          data.charts = sheet.charts.map((c, i) => chartScene(book!, engine!, m.sheet, sheet, c, `${m.sheet}:${i}`));
          const sparklines = sparklineScene(book, engine, m.sheet, sheet);
          if (sparklines) data.charts.push(sparklines);
        }
        return post({ t: 'print', id: m.id, data });
      }
      case 'saveAs': {
        await settled();
        let file: Uint8Array;
        if (m.format === 'xlsx') file = await writeWorkbook(book, { pause: yieldToEvents, recalculate: engine?.incomplete ?? true });
        else {
          // A CSV or TSV file as it was (its encoding and line endings), or as Excel writes one.
          const base: DelimitedFormat = delimited ?? { kind: m.format, delimiter: ',', encoding: 'utf-8', bom: false, lineEnding: '\r\n', trailingNewline: true, widths: [] };
          file = writeDelimitedSheet(book, { ...base, kind: m.format, delimiter: m.format === 'tsv' ? '\t' : base.delimiter === '\t' ? ',' : base.delimiter }).bytes;
          // This becomes what is stored, so its layout goes with it.
          const layout = sheetLayout(book);
          if (layout) file = await delimitedWdoc(file, m.format, layout);
        }
        return post({ t: 'savedAs', id: m.id, file: file.buffer as ArrayBuffer }, [file.buffer as ArrayBuffer]);
      }
      case 'solverModel':
        return post({ t: 'solverModel', id: m.id, model: readSolverModel(book.names, m.sheet) });
      case 'solve': {
        await settled();
        if (!engine) return post({ t: 'solve', id: m.id, status: 'error', values: [], objective: NaN });
        return post({ t: 'solve', id: m.id, ...runSolver(book, engine, m.sheet, m.model) });
      }
      case 'scenarios': {
        await settled();
        const sheet = book.sheets[m.sheet];
        const scenarios = sheet && isWorksheet(sheet) ? sheet.scenarios : null;
        const values: Record<string, string> = {};
        for (const i of scenarios?.list.flatMap((x) => x.inputs) ?? []) {
          const v = engine?.value(m.sheet, i.row, i.col);
          values[`${i.row},${i.col}`] = typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' ? String(v) : '';
        }
        return post({ t: 'scenarios', id: m.id, scenarios, values });
      }
      case 'scenarioSummary': {
        await settled();
        return post({ t: 'scenarioSummary', id: m.id, rows: engine ? scenarioSummaryRows(book, engine, m.sheet, m.results, m.labels) : null });
      }
      case 'goalSeek': {
        await settled();
        const sheet = book.sheets[m.sheet];
        if (!engine || !sheet || !isWorksheet(sheet)) return post({ t: 'goalSeek', id: m.id, found: false, value: 0, result: null });
        return post({ t: 'goalSeek', id: m.id, ...goalSeek(engine, sheet, m.sheet, m.target, m.goal, m.changing) });
      }
      case 'pivotFields': {
        await settled();
        const sheet = book.sheets[m.sheet];
        const pivot = m.index !== undefined && sheet && isWorksheet(sheet) ? sheet.pivots[m.index] : undefined;
        let range: CellRange | null = null;
        let sourceSheet = m.sheet;
        if (pivot) {
          sourceSheet = book.sheets.findIndex((s) => s.name.toLowerCase() === pivot.cache.sheet.toLowerCase());
          range = parseRange(pivot.cache.ref);
        } else if (m.range && sheet && isWorksheet(sheet)) {
          const r = m.range;
          range = r.r0 === r.r1 && r.c0 === r.c1 ? currentRegion(sheet.grid, r.r0, r.c0) : r;
        }
        if (!range || sourceSheet < 0) return post({ t: 'pivotFields', id: m.id, names: [], values: [], choice: null });
        const width = Math.min(range.c1 - range.c0 + 1, 200);
        const text = (r: number, c: number) => {
          const v = engine ? engine.value(sourceSheet, r, c) : null;
          return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
        };
        const names = Array.from({ length: width }, (_, i) => text(range!.r0, range!.c0 + i) || `Column${i + 1}`);
        // Each field's values, for a filter's choices (the first thousand different ones).
        const values = names.map((_, i) => {
          const seen = new Set<string>();
          for (let r = range!.r0 + 1; r <= Math.min(range!.r1, range!.r0 + 100000) && seen.size < 1000; r++) {
            const v = text(r, range!.c0 + i);
            if (v) seen.add(v);
          }
          return [...seen];
        });
        return post({ t: 'pivotFields', id: m.id, names, values, choice: pivot ? pivotChoice(pivot) : null });
      }
      case 'charts': {
        await settled();
        const sheet = book.sheets[m.sheet];
        const ok = sheet && isWorksheet(sheet) && engine;
        const scenes = ok ? sheet.charts.map((c, i) => chartScene(book!, engine!, m.sheet, sheet, c, `${m.sheet}:${i}`)) : [];
        const sparklines = ok ? sparklineScene(book!, engine!, m.sheet, sheet) : null;
        return post({ t: 'charts', id: m.id, scenes, sparklines }, [...scenes, ...(sparklines ? [sparklines] : [])].flatMap((s) => [s.points.buffer, s.colors.buffer]));
      }
      case 'drawings': {
        const sheet = book.sheets[m.sheet];
        const items = sheet && isWorksheet(sheet) ? sheet.drawings.map((d) => ({ xml: d.xml, rels: d.rels, box: anchorBox(sheet.rowSizes, sheet.colSizes, d.anchor) })) : [];
        return post({ t: 'drawings', id: m.id, items, theme: book.themeXml });
      }
      case 'media': {
        const added = book.media.get(m.part);
        const pkg = book.source?.pkg;
        const bytes = added ?? (pkg?.has(m.part) ? await pkg.bytes(m.part) : null);
        const copy = bytes ? bytes.slice().buffer : null;
        return post({ t: 'media', id: m.id, bytes: copy }, copy ? [copy] : []);
      }
      case 'note': {
        const sheet = book.sheets[m.sheet];
        const note = sheet && isWorksheet(sheet) ? sheet.notes.find((n) => n.row === m.row && n.col === m.col) : undefined;
        return post({ t: 'note', id: m.id, note: note ? { author: note.author, text: note.text } : null });
      }
      case 'choices': {
        const sheet = book.sheets[m.sheet];
        const rule = sheet && isWorksheet(sheet) ? validationAt(sheet.validations, m.row, m.col) : null;
        return post({ t: 'choices', id: m.id, items: rule?.type === 'list' && engine ? listChoices(rule, engine, m.sheet) : [] });
      }
      case 'columnTexts': {
        const sheet = book.sheets[m.sheet];
        return post({ t: 'columnTexts', id: m.id, texts: sheet && isWorksheet(sheet) ? columnTexts(book, sheet, m.col, { numbers: m.numbers, r0: m.r0, r1: m.r1 }) : [] });
      }
      case 'copy': {
        const sheet = book.sheets[m.sheet];
        const { text, html } = sheet && isWorksheet(sheet) ? copyRange(book, sheet, m.range) : { text: '', html: '' };
        return post({ t: 'copy', id: m.id, text, html });
      }
      case 'liveAddress':
        return post({ t: 'liveAddress', id: m.id, address: liveAddress(book, m.sheet, m.range) });
      case 'liveAt':
        return post({ t: 'liveAt', id: m.id, source: liveRangeIn(book, m.sheet, [{ r0: m.row, c0: m.col, r1: m.row, c1: m.col }])?.tag.source ?? null });
      case 'find':
        return post({ t: 'found', id: m.id, at: findNext(book, m) });
      case 'end': {
        const sheet = book.sheets[m.sheet];
        const at = sheet && isWorksheet(sheet) ? jump(sheet, m.from.row, m.from.col, m.dRow, m.dCol) : m.from;
        return post({ t: 'end', id: m.id, at });
      }
      case 'save': {
        await settled();
        if (delimited) {
          const written = writeDelimitedSheet(book, delimited);
          source = await fingerprint(written.bytes);
          for (const sheet of book.sheets) if (isWorksheet(sheet)) sheet.dirty = { cells: false, layout: false };
          book.dirty = false;
          // What the account keeps: the file, and beside it how the sheet looks, if that is not as a file opens by default.
          const layout = sheetLayout(book);
          const stored = layout ? await delimitedWdoc(written.bytes, delimited.kind, layout) : null;
          return post({ t: 'saved', id: m.id, file: written.bytes.buffer as ArrayBuffer, image: new ArrayBuffer(0), sha256: source.sha256, lossy: written.lossy, lossyFormat: delimited.kind.toUpperCase(), stored: stored?.buffer as ArrayBuffer | undefined }, stored ? [written.bytes.buffer as ArrayBuffer, stored.buffer as ArrayBuffer] : [written.bytes.buffer as ArrayBuffer]);
        }
        // Our values are Excel's unless some formula uses what the engine cannot calculate yet: then Excel recalculates on opening.
        const writing = writeWorkbook(book, { pause: yieldToEvents, recalculate: engine?.incomplete ?? true });
        saving = writing.catch(() => undefined);
        const xlsx = await writing.finally(() => (saving = null));
        // The image is made from the workbook just written, tied to the file it was written as.
        source = await fingerprint(xlsx);
        const image = workbookImage(book, source);
        for (const sheet of book.sheets) if (isWorksheet(sheet)) sheet.dirty = { cells: false, layout: false };
        book.dirty = false;
        book.styles.dirty = false;
        post({ t: 'saved', id: m.id, file: xlsx.buffer as ArrayBuffer, image: image.buffer as ArrayBuffer, sha256: source.sha256 }, [xlsx.buffer as ArrayBuffer, image.buffer as ArrayBuffer]);
        return;
      }
    }
  } catch (e) {
    const message = (e as Error).message ?? String(e);
    if (m.t === 'open') post({ t: 'failed', message });
    else post({ t: 'error', id: 'id' in m ? m.id : 0, message });
  }
};

