// The spreadsheet editor on the page (docs/spreadsheets.md, "The editor"): the workbook is in the sheet worker (worker.ts);
// this keeps the camera's sheet geometry, the selection, the cell being edited, the formula bar, the sheet tabs and the
// find bar, takes the keyboard and the mouse, and draws through SheetRenderer on the app's canvas and camera.

import { finishSaves } from './closing.ts';
import { t } from '../i18n/index.ts';
import { clipboardLiveLink } from '../live/liveMarks.ts';
import type { MessageKey } from '../i18n/index.ts';
import { h, iconButton, CLOSE_ICON } from '../ui/dom.ts';
import { attachTextInput, documentField, focusTextInput } from '../ui/textInput.ts';
import { showPopupMenu } from '../ui/popupMenu.ts';
import type { PopupItem } from '../ui/popupMenu.ts';
import { onContextMenu } from '../ui/contextMenu.ts';
import { IS_MAC, altGraph, formatShortcut, parseShortcut } from '../ui/shortcuts.ts';
import { announce } from '../ui/announce.ts';
import type { LinkDraft, LinkTarget } from '../ui/linkPopover.ts';
import type { LinkChoice } from '../ui/linkDialog.ts';
import { hyperlinkArgument, linkFromAddress } from './links.ts';
import { FormulaHint } from './formulaHint.ts';
import { FormulaSyntaxError, parseFormula } from './formula/parser.ts';
import { expandStructured, toFileFormula } from './formula/fileNames.ts';
import { parseInput } from './input.ts';
import { askFunction } from './functionDialog.ts';
import type { DrawingLayer } from './drawingLayer.ts';
import { IMAGE_REL } from './drawings.ts';
import type { XmlElement } from '@golemdocs/docx';
import { sniffImage } from '../formats/images.ts';
import { onScreenReaderChange, SCREEN_READER_SHORTCUT, screenReaderOn } from '../ui/screenReader.ts';
import type { Region } from '../ui/focusRegions.ts';
import { darkPageColor } from '../webgl/program.ts';
import type { ForcedColors } from '../webgl/program.ts';
import type { MapPiece } from '../ui/flowMapLayout.ts';
import { mapColors } from './mapColors.ts';
import type { PaneOrigin } from '../webgl/pageRenderer.ts';
import { cellMessage, chartMessage, rangeMessage, sheetMessage } from './a11y.ts';
import { NUMBER_FORMAT_GROUPS, type Action, type FormatState, type SheetOp } from '../ui/actions.ts';
import { CSS_PX_PER_POINT } from '../view/camera.ts';
import type { Camera } from '../view/camera.ts';
import type { AtlasLibrary } from '../webgl/text/gpuFace.ts';
import { MAX_COLUMNS, MAX_ROWS, columnName } from './model/column.ts';
import type { CellRange } from './model/worksheet.ts';
import { PAD as CELL_PAD } from './cellText.ts';
import { editorBox } from './editorBox.ts';
import { dateInput } from './input.ts';
import { CellFonts } from './fonts.ts';
import type { BorderChange, StyleChange } from './format/styleChange.ts';
import type { PasteWhat } from './pasteCells.ts';
import { HEADER_HEIGHT, SheetGeometry, revealScroll } from './geometry.ts';
import type { Hit } from './geometry.ts';
import { FILL_HANDLE, SheetRenderer, choicesButton, dropTarget, filterButton } from './renderer.ts';
import { FilterCard } from './filterCard.ts';
import { NoteCard, NoteEditor } from './noteCard.ts';
import { askSheetPassword } from './protectDialog.ts';
import { ChartTitleCard } from './chartTitleCard.ts';
import { askChartData } from './chartDataDialog.ts';
import { askPivotFields } from './pivotFieldsDialog.ts';
import { askDataTable, askGoalSeek, showGoalSeekStatus } from './whatIfDialogs.ts';
import { openScenarioManager } from './scenarioDialog.ts';
import { askSolver, showSolverResults } from './solverDialog.ts';
import { askSheetPageSetup } from './pageSetupDialog.ts';
import { askNumberFormat } from './formatCellsDialog.ts';
import { sheetThumbnail } from './thumbnail.ts';
import { parseCells } from './scenarios.ts';
import type { NewChartKind } from './charts/make.ts';
import type { AnchorPoint } from './charts/model.ts';
import { cellName, parseCell, parseRange, rangeName } from './refs.ts';
import { parseTabbed } from './clipboard.ts';
import type { BookInfo, CellContent, Changed, ChartChange, ChartScene, DrawnPicture, EditOp, FromWorker, SheetInfo, TileKey, ToWorker } from './protocol.ts';
import type { DelimitedKind } from './delimited.ts';
import type { SheetLayout } from '../formats/wdoc.ts';
import './view.css';

/** A row of filter buttons: the AutoFilter's, a table's (`table`), or a pivot field's button (one cell, `pivot`). */
interface SheetFilter {
  range: CellRange;
  filtered: number[];
  /** Header cells' styles (column, style): each button stands level with its header's text. */
  heads?: [number, number][];
  table?: string;
  pivot?: { index: number; fields: { field: number; name: string }[] };
}

export interface SheetEditorDeps {
  camera: Camera;
  gl: WebGL2RenderingContext;
  atlases: AtlasLibrary;
  fontBase: string;
  locale(): string;
  render(): void;
  /** The app's own view keys (zoom, fit); true if it took the key. */
  viewKey(e: KeyboardEvent): boolean;
  /** A message for the status line and a toast. */
  notify(message: string): void;
  /** The workbook couldn't be opened; `message` says why (empty when its worker gave no reason). */
  openFailed(message: string): void;
  /** The app's commands for a key it would run (Ctrl+S, Ctrl+F...); true if it ran one. */
  appKey(e: KeyboardEvent): boolean;
  /** The name a new note is signed with (the person signed in, or the guest's name). */
  author(): string;
  /** A live link was pasted, making a live range (docs/live-blocks.md §3): it is filled from its source. */
  liveAdded?(source: string): void;
  /** A `by` for a live block made now (live/owner.ts): whose it is. */
  blockBy?(): Promise<string>;
  /** Insert › Picture: a picture file the person picks, or null. */
  pickImage?(): Promise<File | null>;
  /**
   * Hyperlinks: the app's link form (ui/linkPopover.ts), opened by Insert › Hyperlink and over a linked cell, and following
   * a link out of the workbook.
   */
  links?: {
    edit(draft: LinkDraft, at: { clientX: number; clientY: number }): Promise<LinkChoice | null | undefined>;
    show(target: LinkTarget): void;
    leave(): void;
    open(url: string): void;
  };
}

/** Bars over the canvas, in CSS pixels: the formula bar at the top, the sheet tabs at the bottom. */
const FORMULA_BAR = 30;
const TABS_BAR = 30;
/** How far out a sheet zooms (0.1%): far enough to see most of a big sheet whole, drawn from the overview. */
const SHEET_MIN_ZOOM = 0.001;
/** Pictures added in this session, counted so each one's name until it is saved (`media:...`) is its own. */
let mediaCount = 0;

const single = (row: number, col: number): CellRange => ({ r0: row, c0: col, r1: row, c1: col });
/** A column's width for its widest text: the text, its padding on both sides, and a little room, as Excel leaves. */
const fitWidth = (text: number): number => Math.ceil(text + 2 * CELL_PAD + 3);
/** How many rows a column's width is fitted to at most: a file's first rows when it opens, the first of a range typed into. */
const FIT_ROWS = 4096;
/** The columns of a range edited, to fit to what was put in them (at most 32). */
const columnsOf = (r: CellRange): number[] => range(r.c0, Math.min(r.c1, r.c0 + 31));
const norm = (a: { row: number; col: number }, b: { row: number; col: number }): CellRange => ({ r0: Math.min(a.row, b.row), c0: Math.min(a.col, b.col), r1: Math.max(a.row, b.row), c1: Math.max(a.col, b.col) });

/** Format › Number Format's formats (and the cells' right-click menu's), as Excel's en-US codes. */
const NUMBER_FORMATS = {
  numberGeneral: 'General',
  numberNumber: '0.00',
  numberComma: '#,##0.00',
  numberCurrency: '"$"#,##0.00',
  numberAccounting: '_("$"* #,##0.00_);_("$"* \\(#,##0.00\\);_("$"* "-"??_);_(@_)',
  numberPercent: '0.00%',
  numberScientific: '0.00E+00',
  numberFraction: '# ?/?',
  numberDate: 'm/d/yyyy',
  numberLongDate: 'dddd, mmmm d, yyyy',
  numberTime: 'h:mm:ss AM/PM',
  numberText: '@',
} as const;

/** Format › Borders. */
const BORDER_OPS = {
  borderAll: 'all',
  borderOutside: 'outside',
  borderThickOutside: 'thickOutside',
  borderTop: 'top',
  borderBottom: 'bottom',
  borderLeft: 'left',
  borderRight: 'right',
  borderDoubleBottom: 'doubleBottom',
  borderNone: 'none',
} as const satisfies Record<string, BorderChange>;

/** Ctrl+; (⌘; on a Mac, where Excel's Control+; works too): today's date. By the character or the key, so any layout has it. */
const isDateKey = (e: KeyboardEvent): boolean => (e.ctrlKey || (IS_MAC && e.metaKey)) && !e.altKey && (e.key === ';' || (e.code === 'Semicolon' && !e.shiftKey));

/** The least of a sheet its map in the Overview pane shows, in columns and rows, however few cells it has. */
const MAP_MIN_COLS = 8;
const MAP_MIN_ROWS = 30;

export class SheetEditorView {
  readonly el = h('div', { class: 'wm-sheet', attrs: { hidden: '' } });
  private readonly formulaBar = h('div', { class: 'wm-sheet-formula' });
  private readonly nameBox = h('input', { class: 'wm-input wm-sheet-name', attrs: { type: 'text', 'aria-label': t('sheet.nameBox'), spellcheck: 'false', autocomplete: 'off' } });
  private readonly formulaInput = h('textarea', { class: 'wm-input wm-sheet-fx', attrs: { 'aria-label': t('sheet.formulaBar'), spellcheck: 'false', rows: '1', wrap: 'off' } });
  private readonly findBar = h('div', { class: 'wm-sheet-find', attrs: { hidden: '' } });
  private readonly replaceRow = h('div', { class: 'wm-sheet-replace', attrs: { hidden: '' } });
  private readonly replaceInput = h('input', { class: 'wm-input', attrs: { type: 'text', placeholder: t('textEditor.replacePlaceholder'), 'aria-label': t('textEditor.replacePlaceholder'), 'data-sheet-input': '' } });
  private readonly findInput = h('input', { class: 'wm-input', attrs: { type: 'text', placeholder: t('sheet.findPlaceholder'), 'aria-label': t('sheet.findPlaceholder'), spellcheck: 'false' } });
  private readonly findMessage = h('span', { class: 'wm-find-message', attrs: { 'aria-live': 'polite' } });
  private readonly findOptions: Record<'matchCase' | 'wholeCell' | 'formulas' | 'allSheets', HTMLInputElement>;
  private readonly tabs = h('div', { class: 'wm-sheet-tabs' });
  private readonly tabList = h('div', { class: 'wm-sheet-tablist', attrs: { role: 'tablist', 'aria-label': t('sheet.tabs') } });
  private readonly status = h('span', { class: 'wm-sheet-status', attrs: { 'aria-live': 'polite' } });
  private readonly cellEditor = h('textarea', { class: 'wm-sheet-editor', attrs: { 'aria-label': t('sheet.cellEditor'), spellcheck: 'false', autocomplete: 'off', hidden: '' } });
  /** Measures the cell editor's text: out of sight, with its font. */
  private readonly editorMeasure = h('div', { class: 'wm-sheet-measure', attrs: { 'aria-hidden': 'true' } });
  /** The last text measured (its width, then its height at a width), so a frame that changes nothing measures nothing. */
  private measured = { key: '', width: 0, at: -1, height: 0 };
  /** Takes the keyboard while no cell is being edited (typing starts editing the active cell). */
  private readonly input = h('textarea', { class: 'wm-sheet-input', attrs: { 'aria-label': t('sheet.editor'), autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', rows: '1', 'data-sheet-input': '' } });
  /** The cells' part of the window for F6 (the two textareas that take the keyboard there); it lays nothing out. */
  private readonly cells = h('div', { class: 'wm-sheet-cells', attrs: { role: 'group', 'aria-label': t('a11y.sheet.cells') } });
  /** What Screen Reader Mode last said of the selection: the sheet, the active cell and the range (see `speak`). */
  private said = { sheet: -1, cell: '', range: '' };

  private readonly renderer: SheetRenderer;
  private worker: Worker | null = null;
  private nextId = 1;
  private replies = new Map<number, (m: FromWorker) => void>();
  /** The asks among `replies` that are saves: closing lets these finish (see `close`). */
  private saves = new Set<number>();
  private book: BookInfo | null = null;
  private geometry: SheetGeometry | null = null;
  private sheetIndex = 0;
  private name = '';
  /** The active cell, the cell the selection is anchored at, and the selected ranges (the last is being extended). */
  private active = { row: 0, col: 0 };
  private anchor = { row: 0, col: 0 };
  private ranges: CellRange[] = [single(0, 0)];
  /** The cell's contents, for the formula bar (and editing). */
  private content: CellContent = { input: '', display: '', isFormula: false };
  /** The chart picked (by its place in the sheet's list), and one being dragged (its offset so far, in points). */
  private chart: number | null = null;
  private chartDrag: { index: number; x: number; y: number; dx: number; dy: number } | null = null;
  /** A chart being resized by a corner (0 top left, 1 top right, 2 bottom left, 3 bottom right): its box as it will be. */
  private chartResize: { index: number; corner: number; box: { x0: number; y0: number; x1: number; y1: number } } | null = null;
  private chartTitleCard: ChartTitleCard | null = null;
  /** Bumped whenever the workbook's info changes (an edit, a load): the charts are laid out again. */
  private bookVersion = 0;
  /** The charts last laid out: for which sheet and version of the workbook. */
  private charts: { key: string; sheet: number; scenes: ChartScene[]; sparklines: ChartScene | null } = { key: '', sheet: -1, scenes: [], sparklines: null };
  /** The cell `content` is of (sheet:row:col): it comes a moment after the active cell changes. */
  private contentOf = '';
  /** The cell being edited, how editing began (typing over it, or F2 / a double click to change it), and its text. */
  /** The cell being edited; `pending` while its contents (to edit) have not come from the worker yet. */
  /** A delimited file being opened with no column widths of its own: its numbers' columns are fitted once it is read. */
  private fitOnOpen = false;
  /** The column a run of Tabs began in, for the Enter that ends it (`move`); null once anything else moves the selection. */
  private tabStart: number | null = null;
  private editing: { row: number; col: number; mode: 'enter' | 'edit'; pending?: boolean } | null = null;
  private copied: CellRange | null = null;
  /** The sheet the copied range is on, and the text it put on the clipboard (to know a paste is of it). */
  private copiedFrom: { sheet: number; text: string } | null = null;
  /** The marked range was cut: pasting moves its cells, which stay where they are until then (as in Excel). */
  private isCut = false;
  /** Where cut cells were just pasted, and their text: pasting them there again does nothing. Gone after the next change. */
  private pastedCut: { sheet: number; row: number; col: number; text: string } | null = null;
  /** Counts the edits, undos and redos asked for: a Cut or Copy overtaken by one while it reached the clipboard marks nothing. */
  private changes = 0;
  private dragState: {
    kind: 'select' | 'columns' | 'rows' | 'resizeColumn' | 'resizeRow' | 'fill' | 'chart' | 'chartResize' | 'drawing';
    index?: number;
    start?: number;
    size?: number;
  } | null = null;
  /** While the fill handle is dragged: the range it would fill. */
  private filling: CellRange | null = null;
  private filterCard: FilterCard | null = null;
  private noteCard: NoteCard | null = null;
  private noteEditor: NoteEditor | null = null;
  private noteHover = '';
  /** The linked cells the pointer is on (sheet, range and address), or ''. */
  private linkHover = '';
  private noteTimer = 0;
  private resizeTo: number | null = null;
  private progress: string | null = null;
  /** The open workbook was mapped from its memory image rather than read from its file. */
  private fromImage = false;
  readOnly = false;
  onEdit: (() => void) | null = null;
  onState: (() => void) | null = null;
  /** The memory image of the file just read, to keep next to it. */
  onImage: ((bytes: Uint8Array, sha256: string) => void) | null = null;
  onSave: (() => void) | null = null;

  constructor(
    parent: HTMLElement,
    private readonly deps: SheetEditorDeps,
    private readonly fonts: CellFonts,
  ) {
    this.renderer = new SheetRenderer(deps.gl, fonts);
    this.renderer.want = (sheet, keys) => this.requestTiles(sheet, keys);
    const fx = h('span', { class: 'wm-sheet-fxlabel', text: 'fx', attrs: { 'aria-hidden': 'true' } });
    this.formulaBar.append(this.nameBox, fx, this.formulaInput);
    const add = iconButton('wm-sheet-icon', 'M6 2V10M2 6H10', t('sheet.op.addSheet'));
    add.addEventListener('click', () => this.sheetOp('addSheet'));
    this.tabs.append(add, this.tabList, this.status);
    this.findOptions = {
      matchCase: this.findCheck(t('dialogs.find.matchCase')),
      wholeCell: this.findCheck(t('sheet.wholeCell')),
      formulas: this.findCheck(t('sheet.lookInFormulas')),
      allSheets: this.findCheck(t('sheet.allSheets')),
    };
    const previous = h('button', { class: 'wm-button', text: t('textEditor.previous'), attrs: { type: 'button' } });
    const next = h('button', { class: 'wm-button', text: t('textEditor.next'), attrs: { type: 'button' } });
    const close = iconButton('wm-sheet-icon', CLOSE_ICON, t('textEditor.close'));
    const replace = h('button', { class: 'wm-button', text: t('textEditor.replace'), attrs: { type: 'button' } });
    const replaceAll = h('button', { class: 'wm-button', text: t('textEditor.replaceAll'), attrs: { type: 'button' } });
    this.replaceRow.append(this.replaceInput, replace, replaceAll);
    this.findBar.append(this.findInput, ...Object.values(this.findOptions).map((c) => c.parentElement!), previous, next, this.findMessage, close, this.replaceRow);
    replace.addEventListener('click', () => void this.replaceOne());
    replaceAll.addEventListener('click', () => void this.replaceAll());
    this.replaceInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') void this.replaceOne();
      else if (e.key === 'Escape') this.closeFind();
      else return;
      e.preventDefault();
    });
    previous.addEventListener('click', () => void this.findStep(true));
    next.addEventListener('click', () => void this.findStep(false));
    close.addEventListener('click', () => this.closeFind());
    this.findInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') void this.findStep(e.shiftKey);
      else if (e.key === 'Escape') this.closeFind();
      else return;
      e.preventDefault();
    });
    this.cells.append(this.cellEditor, this.editorMeasure, this.input);
    this.el.append(this.formulaBar, this.findBar, h('div', { class: 'wm-sheet-fill' }), this.tabs, this.cells);
    parent.append(this.el);
    this.listen();
    this.hint();
    onScreenReaderChange(() => {
      this.hint();
      // Turned on with a workbook open: where the selection is, as if it had just moved there.
      this.said = { sheet: -1, cell: '', range: '' };
      void this.speak();
    });
  }

  /** While Screen Reader Mode is off, the cells' textarea says how to turn it on (as the document's does). */
  private hint(): void {
    if (screenReaderOn()) this.input.removeAttribute('aria-description');
    else this.input.setAttribute('aria-description', t('a11y.hint', { shortcut: formatShortcut(parseShortcut(SCREEN_READER_SHORTCUT)!) }));
  }

  private findCheck(label: string): HTMLInputElement {
    const box = h('input', { attrs: { type: 'checkbox' } });
    h('label', { class: 'wm-sheet-check' }, box, h('span', { text: label }));
    return box;
  }

  // --- The worker ---

  private send(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker?.postMessage(message, transfer);
  }

  private ask<T extends FromWorker>(message: ToWorker & { id: number }): Promise<T> {
    return new Promise((resolve, reject) => {
      this.replies.set(message.id, (m) => (m.t === 'error' ? reject(new Error(m.message)) : resolve(m as T)));
      this.send(message);
    });
  }

  private id(): number {
    return this.nextId++;
  }

  private receive(m: FromWorker): void {
    switch (m.t) {
      case 'opened':
        this.book = m.info;
        this.bookVersion++;
        this.fromImage = m.fromImage;
        this.sheetIndex = m.info.activeSheet;
        this.useSheet(true);
        this.progress = m.fromImage ? null : t('sheet.opening');
        this.showStatus();
        this.showTabs();
        this.onState?.();
        break;
      case 'progress':
        this.progress = t('sheet.reading', { rows: m.rows.toLocaleString() });
        this.showStatus();
        if (m.sheet === this.sheetIndex && this.book) {
          // Only the rows just read are new: the tiles above them stay as they are (asking for them again made them blink).
          const before = this.book.sheets[m.sheet].rows;
          this.book.sheets[m.sheet].rows = m.rows;
          this.renderer.invalidate(m.sheet, [{ r0: Math.min(before, m.rows), c0: 0, r1: Math.max(before, m.rows), c1: MAX_COLUMNS - 1 }]);
          this.deps.render();
        }
        break;
      case 'loaded':
        this.book = m.info;
        this.bookVersion++;
        this.progress = null;
        this.showStatus();
        this.useSheet(false);
        this.renderer.invalidate(this.sheetIndex);
        this.showTabs();
        this.deps.render();
        if (this.fitOnOpen) {
          this.fitOnOpen = false;
          const cols = this.info?.cols ?? 0;
          if (cols) void this.fitNumbers(range(0, Math.min(cols, 64) - 1), { rows: [0, FIT_ROWS - 1], join: 0 });
        }
        break;
      case 'image':
        this.onImage?.(new Uint8Array(m.bytes), m.sha256);
        break;
      case 'failed':
        this.deps.openFailed(m.message);
        break;
      case 'tiles':
        for (const tile of m.cells) this.renderer.putCells(tile);
        for (const tile of m.overview) this.renderer.putOverview(tile);
        this.deps.render();
        break;
      default:
        if ('id' in m) {
          const reply = this.replies.get(m.id);
          this.replies.delete(m.id);
          this.saves.delete(m.id);
          reply?.(m);
        }
    }
  }

  private requestTiles(sheet: number, keys: TileKey[]): void {
    this.send({ t: 'tiles', id: this.id(), sheet, keys });
  }

  // --- Opening and closing ---

  /** Opens a workbook: the file's bytes, and its memory image if one was kept. */
  open(name: string, bytes: Uint8Array, image: Uint8Array | null, format?: DelimitedKind, layout?: SheetLayout): void {
    this.close();
    this.name = name;
    this.lossNoted = false;
    this.said = { sheet: -1, cell: '', range: '' };
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    this.worker.onerror = (e) => this.deps.openFailed(e.message ?? '');
    const buffer = bytes.slice().buffer;
    const imageBuffer = image ? image.slice().buffer : null;
    this.send({ t: 'open', name, bytes: buffer, image: imageBuffer, format, layout }, imageBuffer ? [buffer, imageBuffer] : [buffer]);
    // A CSV or TSV file has no column widths until they are set here: its dates and long numbers are fitted once it is read.
    this.fitOnOpen = !!format && !layout?.columns?.length;
    this.savedMinZoom = this.deps.camera.minZoom;
    this.deps.camera.minZoom = SHEET_MIN_ZOOM;
    this.el.hidden = false;
    this.progress = t('sheet.opening');
    this.showStatus();
    this.focus();
  }

  close(): void {
    // A save asked for just before another document opens (the one that keeps a workbook just imported, say) is still written:
    // the worker is let go of once it has answered, rather than at once, which would lose that workbook.
    const saves = new Map([...this.replies].filter(([id]) => this.saves.has(id)));
    for (const [id, reply] of this.replies) if (!saves.has(id)) reply({ t: 'error', id: 0, message: 'closed' });
    this.replies.clear();
    this.saves.clear();
    if (this.worker) finishSaves(this.worker, saves);
    this.worker = null;
    this.renderer.reset();
    if (this.savedMinZoom !== null) {
      this.deps.camera.minZoom = this.savedMinZoom;
      this.savedMinZoom = null;
    }
    this.book = null;
    this.geometry = null;
    this.editing = null;
    this.formulaHint?.hide();
    // A Cut or Copy still on its way to the clipboard marks nothing in the next workbook.
    this.endCut();
    this.copied = null;
    this.cellEditor.hidden = true;
    this.el.hidden = true;
    this.closeFind();
  }

  get fileName(): string {
    return this.name;
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  private get info(): SheetInfo | null {
    return this.book?.sheets[this.sheetIndex] ?? null;
  }

  /** Takes the active sheet's geometry (after opening, an edit that moved rows or columns, a switch of sheet). */
  private useSheet(first: boolean): void {
    const info = this.info;
    if (!info) return;
    this.geometry = new SheetGeometry(info);
    if (first) {
      this.active = { ...info.active };
      this.anchor = { ...info.active };
      this.ranges = [single(info.active.row, info.active.col)];
      const { camera } = this.deps;
      camera.x = 0;
      camera.y = 0;
      camera.zoom = Math.max(0.1, Math.min(4, (info.zoom || 100) / 100));
      this.reveal();
    }
    void this.loadContent();
    this.deps.render();
  }

  // --- Saving ---

  /** The active sheet's top left as a thumbnail picture (a file card's), or null. */
  async thumbnail(): Promise<Blob | null> {
    const reply = await this.ask<Extract<FromWorker, { t: 'thumbnail' }>>({ t: 'thumbnail', id: this.id(), sheet: this.sheetIndex }).catch(() => null);
    if (!reply?.tile) return null;
    return sheetThumbnail(reply.tile, reply.cols, reply.rows, await this.drawnPictures(1));
  }

  /** The active sheet's pictures and shapes drawn for a thumbnail or a printout (`perPoint` pixels a point), if it has any. */
  private async drawnPictures(perPoint: number): Promise<DrawnPicture[]> {
    if (!this.info?.drawings) return [];
    const layer = await this.loadLayer().catch(() => null);
    return (await layer?.drawn(this.sheetIndex, perPoint).catch(() => null)) ?? [];
  }

  /** The active sheet as a PDF, as it prints: its pages from the worker, drawn in the app's fonts (sheetPdf.ts, loaded
   * and the fonts' files loaded now). */
  async printPdf(): Promise<Uint8Array> {
    const reply = await this.ask<Extract<FromWorker, { t: 'print' }>>({ t: 'print', id: this.id(), sheet: this.sheetIndex });
    const { printSheet } = await import('./sheetPdf.ts');
    const pictures = await this.drawnPictures(3);
    return printSheet(pictures.length ? { ...reply.data, pictures } : reply.data, this.fileName);
  }

  /** A cell of the active sheet, as typed and as shown. */
  async cellContent(row: number, col: number): Promise<Pick<CellContent, 'input' | 'display' | 'look'> | null> {
    const reply = await this.ask<Extract<FromWorker, { t: 'cell' }>>({ t: 'cell', id: this.id(), sheet: this.sheetIndex, row, col }).catch(() => null);
    return reply ? { input: reply.content.input, display: reply.content.display, look: reply.content.look } : null;
  }

  /** The workbook written as another of the grid's formats, as it is to be stored (File › Convert To). */
  async saveAs(format: 'xlsx' | DelimitedKind): Promise<Uint8Array> {
    const reply = await this.ask<Extract<FromWorker, { t: 'savedAs' }>>({ t: 'saveAs', id: this.id(), format });
    return new Uint8Array(reply.file);
  }

  /** A CSV or TSV file was told it keeps only the active sheet's values (said once, the first save that leaves something out). */
  private lossNoted = false;
  /** The camera's own floor, put back when the workbook closes. */
  private savedMinZoom: number | null = null;

  /**
   * The file as it is now (.xlsx, or the CSV or TSV it was), and its new memory image (empty for CSV and TSV). `stored` is
   * what to keep of it: the file, or a CSV or TSV file in its container with its layout (a download is `file`, never this).
   */
  async save(): Promise<{ file: Uint8Array; stored: Uint8Array; image: Uint8Array; sha256: string }> {
    // A cell being typed into is left alone: what is saved is what was entered (an autosave must never end someone's typing).
    const id = this.id();
    this.saves.add(id);
    const reply = await this.ask<Extract<FromWorker, { t: 'saved' }>>({ t: 'save', id });
    if (reply.lossy && !this.lossNoted) {
      this.lossNoted = true;
      this.deps.notify(t('sheet.csvLossy', { format: reply.lossyFormat ?? 'CSV' }));
    }
    const file = new Uint8Array(reply.file);
    return { file, stored: reply.stored ? new Uint8Array(reply.stored) : file, image: new Uint8Array(reply.image), sha256: reply.sha256 };
  }

  // --- Drawing ---

  /** What the cells fill, in points, for the camera to be kept within (the data and some room past it, and wherever the selection is). */
  bounds(): { x: number; y: number; width: number; height: number } {
    const g = this.geometry;
    const info = this.info;
    if (!g || !info) return { x: 0, y: 0, width: 0, height: 0 };
    const rows = Math.min(MAX_ROWS, Math.max(info.rows, this.active.row + 1) + 100);
    const cols = Math.min(MAX_COLUMNS, Math.max(info.cols, this.active.col + 1) + 26);
    // Less the frozen part (the camera scrolls the rest) and the header and bars, which cover the canvas's edges.
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const extraX = (this.renderer.headerWidth || 40) / scale;
    const extraY = ((this.geometry?.headerHeight ?? HEADER_HEIGHT) + FORMULA_BAR + TABS_BAR) / scale;
    return { x: 0, y: 0, width: g.x(cols) - g.frozenWidth + extraX, height: g.y(rows) - g.frozenHeight + extraY };
  }

  draw(darkPages: boolean, forced: ForcedColors | null = null, at?: PaneOrigin): void {
    const g = this.geometry;
    const info = this.info;
    if (!g || !info) return;
    const { camera } = this.deps;
    // The canvas less the bars over its top and bottom: the renderer draws between them.
    const top = FORMULA_BAR + (this.findBar.hidden ? 0 : this.findBar.offsetHeight);
    this.offsetTop = top;
    // The charts are laid out again whenever the workbook changed (their data may have), or another sheet shows.
    const chartsKey = `${this.sheetIndex}:${this.bookVersion}`;
    if ((info.charts || info.sparklines) && this.charts.key !== chartsKey) void this.loadCharts(chartsKey);
    const pending = this.renderer.draw({
      ...(at && { at }),
      charts: this.chartScenes(),
      sparklines: this.charts.sheet === this.sheetIndex && info.sparklines ? this.charts.sparklines : null,
      chart: this.chart,
      chartGhost: this.chartResize?.box ?? null,
      camera,
      top,
      bottom: TABS_BAR,
      sheet: this.sheetIndex,
      geometry: g,
      gridlines: info.gridlines,
      extent: { rows: info.rows, cols: info.cols },
      selection: this.ranges,
      filling: this.filling,
      filters: this.filters(),
      choices: this.content.list && !this.editing ? { ...this.active } : null,
      active: this.active,
      editing: this.editing,
      copied: this.shownCopy(),
      darkPages,
      forced,
    });
    if (pending) requestAnimationFrame(() => this.deps.render());
    // Pictures and shapes, over the cells.
    const layer = this.drawingLayer;
    if (info.drawings && !layer) void this.loadLayer().then(() => this.deps.render());
    if (layer) {
      layer.sync(this.sheetIndex, info.drawings);
      layer.paint(this.renderer.regions, top, camera.zoom * CSS_PX_PER_POINT, camera.width / camera.dpr, camera.height / camera.dpr - TABS_BAR, darkPages, forced);
    }
    this.darkPages = darkPages;
    this.placeEditor();
  }

  private darkPages = false;

  /** Where the cells' area starts below the canvas's top (the formula bar, and the find bar when it shows). */
  private offsetTop = FORMULA_BAR;

  // --- The selection ---

  private select(row: number, col: number, extend = false, keepRanges = false): void {
    this.tabStart = null;
    row = Math.max(0, Math.min(MAX_ROWS - 1, row));
    col = Math.max(0, Math.min(MAX_COLUMNS - 1, col));
    if (extend) {
      const range = this.geometry ? this.geometry.expand(norm(this.anchor, { row, col })) : norm(this.anchor, { row, col });
      this.ranges = keepRanges ? [...this.ranges.slice(0, -1), range] : [range];
      this.focusCell = { row, col };
    } else {
      this.active = { row, col };
      this.anchor = { row, col };
      this.focusCell = { row, col };
      const merged = this.geometry?.mergeAt(row, col);
      const range = merged ? { ...merged } : single(row, col);
      this.ranges = keepRanges ? [...this.ranges, range] : [range];
    }
    this.reveal(extend ? this.focusCell : this.active);
    void this.loadContent();
    this.onState?.();
    this.deps.render();
  }

  /** The cell a Shift+arrow moves (the far corner of the range being extended). */
  private focusCell = { row: 0, col: 0 };

  private get selection(): CellRange {
    return this.ranges[this.ranges.length - 1];
  }

  get hasSelection(): boolean {
    return !!this.book;
  }

  // --- The map in the Overview pane (ui/flowMap.ts) ---

  /** The map's pieces, kept while nothing about them changes, and the pictures drawn or asked for (by piece, version and size). */
  private mapCache: { key: string; pieces: MapPiece[]; width: number } | null = null;
  private readonly mapPictures = new Map<string, Uint8ClampedArray<ArrayBuffer> | null | undefined>();

  /** The part of the sheet in view, in points: its top and left as the sheet has them (the frozen rows and columns included). */
  mapView(): { top: number; left: number; width: number; height: number } | null {
    const g = this.geometry;
    if (!g) return null;
    const { camera } = this.deps;
    const scale = camera.zoom * CSS_PX_PER_POINT;
    const width = Math.max(0, camera.width / camera.dpr - (this.renderer.headerWidth || 40)) / scale;
    const height = Math.max(0, camera.height / camera.dpr - g.headerHeight - this.offsetTop - TABS_BAR) / scale;
    return { top: camera.y + g.frozenHeight, left: camera.x + g.frozenWidth, width, height };
  }

  /**
   * The sheet in square bands down it: its cells, and at least the first MAP_MIN_COLS columns and MAP_MIN_ROWS rows, so a nearly
   * empty sheet has a map of some size. Never the view's size: a map of the sheet doesn't change as it is zoomed (a view wider
   * than the map has its box cut at the map's edge). The same list while the workbook and the sheet are the same.
   */
  mapPieces(): { pieces: MapPiece[]; width: number } {
    const g = this.geometry;
    const info = this.info;
    if (!g || !info) return { pieces: [], width: 0 };
    const width = Math.max(g.x(Math.max(MAP_MIN_COLS, info.cols)), 1);
    const height = Math.max(g.y(Math.max(MAP_MIN_ROWS, info.rows)), 1);
    const band = Math.max(width, 200);
    const key = `${this.sheetIndex}:${this.bookVersion}:${Math.round(width)}:${Math.ceil(height / band)}`;
    if (this.mapCache?.key === key) return this.mapCache;
    const pieces: MapPiece[] = [];
    for (let y = 0, id = 0; y < height; y += band, id++) pieces.push({ id, y, width, height: Math.min(band, height - y) });
    this.mapCache = { key, pieces, width };
    if (this.mapPictures.size > 200) this.mapPictures.clear();
    return this.mapCache;
  }

  /** A piece's picture, `w` by `h`: undefined while the worker draws it (asked for here, the first time), null if it can't be. */
  mapPixels(piece: MapPiece, w: number, h: number, dark: boolean, forced: ForcedColors | null = null): Uint8ClampedArray<ArrayBuffer> | null | undefined {
    if (!this.worker || !this.book) return null;
    const key = `${this.sheetIndex}:${this.bookVersion}:${piece.id}:${piece.width}:${w}x${h}:${dark}:${forced ? `${forced.page}/${forced.text}` : ''}`;
    if (this.mapPictures.has(key)) return this.mapPictures.get(key);
    this.mapPictures.set(key, undefined);
    const texel = piece.width / w;
    this.ask<Extract<FromWorker, { t: 'mapPicture' }>>({ t: 'mapPicture', id: this.id(), sheet: this.sheetIndex, x: 0, y: piece.y, texel, w, h })
      .then((reply) => this.mapPictures.set(key, reply.rgba.length ? mapColors(reply.rgba, dark, forced) : null))
      .catch(() => this.mapPictures.set(key, null));
    return undefined;
  }

  /** Scrolls so the view's top left is at (top, left) in the sheet's points (the frozen part stays put). */
  scrollMapTo(top: number, left?: number): void {
    const g = this.geometry;
    if (!g) return;
    const { camera } = this.deps;
    camera.y = Math.max(0, top - g.frozenHeight);
    if (left !== undefined) camera.x = Math.max(0, left - g.frozenWidth);
    this.deps.render();
  }

  /** Scrolls by CSS pixels, as the wheel would. */
  scrollMapBy(cssDy: number, cssDx = 0): void {
    const { camera } = this.deps;
    const scale = camera.zoom * CSS_PX_PER_POINT;
    camera.y = Math.max(0, camera.y + cssDy / scale);
    camera.x = Math.max(0, camera.x + cssDx / scale);
    this.deps.render();
  }

  /** Scrolls so a cell is in view (with the frozen panes accounted for). */
  private reveal(cell = this.active): void {
    const g = this.geometry;
    if (!g) return;
    const { camera } = this.deps;
    const scale = camera.zoom * CSS_PX_PER_POINT;
    const viewWidth = camera.width / camera.dpr - (this.renderer.headerWidth || 40) - g.frozenWidth * scale;
    const viewHeight = camera.height / camera.dpr - g.headerHeight - this.offsetTop - TABS_BAR - g.frozenHeight * scale;
    // A view not sized yet keeps where it is (revealScroll).
    if (cell.col >= g.frozenCols) camera.x = revealScroll(g.x(cell.col) - g.frozenWidth, g.x(cell.col + 1) - g.frozenWidth, camera.x, viewWidth / scale);
    if (cell.row >= g.frozenRows) camera.y = revealScroll(g.y(cell.row) - g.frozenHeight, g.y(cell.row + 1) - g.frozenHeight, camera.y, viewHeight / scale);
  }

  private async loadContent(): Promise<void> {
    if (!this.worker || !this.book) return;
    const at = { ...this.active };
    const reply = await this.ask<Extract<FromWorker, { t: 'cell' }>>({ t: 'cell', id: this.id(), sheet: this.sheetIndex, row: at.row, col: at.col }).catch(() => null);
    if (!reply || at.row !== this.active.row || at.col !== this.active.col) return;
    this.content = reply.content;
    this.contentOf = `${this.sheetIndex}:${at.row}:${at.col}`;
    if (!this.editing) this.formulaInput.value = reply.content.input;
    else if (this.editing.pending && this.editing.row === at.row && this.editing.col === at.col) this.contentCame(reply.content);
    // A locked cell of a protected sheet can't be typed into from the formula bar either.
    this.placeEditor();
    this.formulaInput.readOnly = !!reply.content.locked;
    const sel = this.selection;
    // Not while a name is being typed into it (a late edit reloads the active cell).
    if (document.activeElement !== this.nameBox) this.nameBox.value = sel.r0 === sel.r1 && sel.c0 === sel.c1 ? `${columnName(at.col)}${at.row + 1}` : rangeName(sel);
    void this.speak();
  }

  /**
   * Screen Reader Mode: says where the selection is now, if it moved since it was last said: the sheet when it is another,
   * then a range selected ("B2 to D5 selected"), or else the active cell (its address, value, formula and what is on it).
   * Called once the active cell's contents have come; does nothing while the mode is off.
   */
  private async speak(): Promise<void> {
    const info = this.info;
    if (!screenReaderOn() || !this.book || !info) return;
    const sheet = this.sheetIndex;
    const at = { ...this.active };
    const sel = this.selection;
    const merged = this.geometry?.mergeAt(at.row, at.col) ?? null;
    const oneCell = this.ranges.length === 1 && ((sel.r0 === sel.r1 && sel.c0 === sel.c1) || (!!merged && merged.r0 === sel.r0 && merged.c0 === sel.c0 && merged.r1 === sel.r1 && merged.c1 === sel.c1));
    const now = { sheet, cell: `${at.row}:${at.col}`, range: oneCell ? '' : `${this.ranges.length}:${rangeName(sel)}` };
    const before = this.said;
    if (before.sheet === now.sheet && before.cell === now.cell && before.range === now.range) return;
    const parts: string[] = [];
    if (now.range && now.range !== before.range) {
      this.said = now;
      parts.push(rangeMessage(sel, this.ranges.length));
    } else {
      // The cell's contents come a moment after it is moved to: said then.
      if (this.contentOf !== `${sheet}:${at.row}:${at.col}`) return;
      this.said = now;
      const content = this.content;
      const hasNote = info.notes?.some(([r, c]) => r === at.row && c === at.col);
      const note = hasNote ? await this.ask<Extract<FromWorker, { t: 'note' }>>({ t: 'note', id: this.id(), sheet, row: at.row, col: at.col }).catch(() => null) : null;
      if (sheet !== this.sheetIndex || at.row !== this.active.row || at.col !== this.active.col) return;
      parts.push(
        cellMessage({
          ...at,
          display: content.display,
          formula: content.isFormula ? content.input : null,
          merged,
          note: note?.note?.text ?? null,
          link: this.linkOn(at.row, at.col)?.address ?? (await this.formulaLink(at.row, at.col, content.input)),
          list: content.list,
          filter: !!this.filterOf(at.row, at.col),
          pivot: this.pivotAt(at.row, at.col) !== null,
          locked: content.locked,
        }),
      );
    }
    if (before.sheet !== sheet && this.book) parts.unshift(sheetMessage(info.name, this.book.sheets.indexOf(info), this.book.sheets.length));
    announce(parts.join('. '));
  }

  // --- Editing ---

  private startEdit(mode: 'enter' | 'edit', text: string | null): void {
    if (this.readOnly || !this.book) return;
    // A locked cell of a protected sheet is not typed into (the worker refuses the edit too, if the content was late).
    if (this.content.locked && this.contentOf === `${this.sheetIndex}:${this.active.row}:${this.active.col}`) return this.deps.notify(t('sheet.sheetProtected'));
    // Until the cell's contents come (a double-click right after the click that picked it), `content` is the last cell's.
    const known = this.freshInput();
    this.editing = { ...this.active, mode, pending: text === null && known === null };
    this.cellEditor.setAttribute('aria-label', t('a11y.sheet.editing', { cell: cellName(this.active.row, this.active.col) }));
    const value = text ?? known ?? '';
    this.cellEditor.value = value;
    this.formulaInput.value = value;
    this.cellEditor.hidden = false;
    this.placeEditor();
    this.cellEditor.focus({ preventScroll: true });
    this.cellEditor.setSelectionRange(value.length, value.length);
    this.renderer.rebuild(this.sheetIndex, single(this.active.row, this.active.col));
    this.deps.render();
  }

  /** The active cell's contents as typed, or null while they have not come from the worker yet. */
  private freshInput(): string | null {
    return this.contentOf === `${this.sheetIndex}:${this.active.row}:${this.active.col}` ? this.content.input : null;
  }

  /** The contents of a cell opened for editing before they came: put before whatever was typed meanwhile. */
  private contentCame(content: CellContent): void {
    const e = this.editing!;
    e.pending = false;
    if (content.locked) {
      this.commitEdit(false);
      this.deps.notify(t('sheet.sheetProtected'));
      return;
    }
    const value = content.input + this.cellEditor.value;
    const caret = content.input.length + (this.cellEditor.selectionStart ?? this.cellEditor.value.length);
    this.cellEditor.value = value;
    this.formulaInput.value = value;
    this.cellEditor.setSelectionRange(caret, caret);
    this.placeEditor();
  }

  /**
   * Puts the cell editor over the cell being edited, looking as the cell does: its size while the text fits, then growing to
   * the width of the view and then down (editorBox.ts).
   */
  private placeEditor(): void {
    const e = this.editing;
    const g = this.geometry;
    if (!e || !g || this.cellEditor.hidden) return;
    const { camera } = this.deps;
    const scale = camera.zoom * CSS_PX_PER_POINT;
    const region = this.renderer.regions.find((r) => (e.col < g.frozenCols) === !r.scrollX && (e.row < g.frozenRows) === !r.scrollY) ?? this.renderer.regions[this.renderer.regions.length - 1];
    if (!region) return;
    const range = g.mergeAt(e.row, e.col) ?? single(e.row, e.col);
    const x0 = region.x + (g.x(range.c0) - region.originX) * scale;
    const y0 = this.offsetTop + region.y + (g.y(range.r0) - region.originY) * scale;
    const cell = { x0, y0, x1: x0 + (g.x(range.c1 + 1) - g.x(range.c0)) * scale, y1: y0 + (g.y(range.r1 + 1) - g.y(range.r0)) * scale };
    const view = { x0: this.renderer.headerWidth, y0: this.offsetTop + g.headerHeight, x1: camera.width / camera.dpr, y1: camera.height / camera.dpr - TABS_BAR };

    // The cell's own look (the last cell's, for the moment until this one's has come).
    const look = this.content.look;
    const name = look?.font ?? 'Calibri';
    const bold = !!look?.bold;
    const italic = !!look?.italic;
    const size = (look?.size ?? 11) * scale;
    const font = this.fonts.font(name, bold, italic);
    const metrics = font && this.fonts.metrics(font);
    const line = (metrics?.lineHeight ?? 1.22) * size;
    const pad = CELL_PAD * scale;
    const text = { ...this.fonts.css(name, bold, italic), fontSize: `${size}px`, lineHeight: `${line}px`, padding: `0 ${pad}px` };
    const value = this.cellEditor.value;
    const key = `${text.fontFamily}|${text.fontWeight}|${text.fontStyle}|${size}|${line}|${value}`;
    const probe = this.editorMeasure;
    if (this.measured.key !== key) {
      Object.assign(probe.style, text, { width: 'max-content', whiteSpace: 'pre' });
      // Something after the last line break, so that its empty line counts.
      probe.textContent = `${value}\u200b`;
      // Room for the caret after the last character.
      this.measured = { key, width: Math.ceil(probe.getBoundingClientRect().width) + 2, at: -1, height: 0 };
    }
    const height = (width: number): number => {
      if (this.measured.at !== width) {
        Object.assign(probe.style, { width: `${width}px`, whiteSpace: 'pre-wrap' });
        this.measured.at = width;
        this.measured.height = probe.getBoundingClientRect().height;
      }
      return this.measured.height;
    };
    const align = look?.horizontal === 'right' ? 'right' : look?.horizontal === 'center' || look?.horizontal === 'centerContinuous' ? 'center' : 'left';
    const box = editorBox(cell, view, { width: this.measured.width, height }, align === 'right' ? 'end' : align === 'center' ? 'middle' : 'start', !!look?.wrap);
    const width = box.x1 - box.x0;
    const tall = height(width);
    const room = Math.max(0, box.y1 - box.y0 - tall);
    // Where the cell's text stands in it: a point off the top or bottom edge (cellText.ts), or in the middle.
    const vertical = look?.vertical ?? 'bottom';
    const top = vertical === 'top' ? Math.min(room, scale) : vertical === 'bottom' ? Math.max(0, room - scale) : room / 2;
    const color = (rgb: number) => `#${(this.darkPages ? darkPageColor(rgb) : rgb).toString(16).padStart(6, '0')}`;
    Object.assign(this.cellEditor.style, text, {
      left: `${box.x0}px`,
      top: `${box.y0}px`,
      width: `${width}px`,
      height: `${box.y1 - box.y0}px`,
      paddingTop: `${top}px`,
      textAlign: align,
      textDecoration: [look?.underline && 'underline', look?.strike && 'line-through'].filter(Boolean).join(' ') || 'none',
      color: color(look?.color ?? 0),
      background: color(look?.fill ?? 0xffffff),
      // Wrapped only when it must be: a rounding of the width never breaks a line that fits.
      whiteSpace: look?.wrap || this.measured.width > width ? 'pre-wrap' : 'pre',
      overflowY: tall > box.y1 - box.y0 + 0.5 && box.y1 - box.y0 >= view.y1 - view.y0 - 0.5 ? 'auto' : 'hidden',
    });
  }

  /**
   * Whether what is being entered is a formula that does not read (`=SUM(`, `=1+`): then it says so and editing goes on,
   * as Excel refuses one, rather than entering text that shows #NAME?.
   */
  private refusesFormula(): boolean {
    if (!this.editing) return false;
    const parsed = parseInput(this.cellEditor.value);
    if (parsed.kind !== 'formula') return false;
    for (const text of [parsed.text, toFileFormula(expandStructured(parsed.text, null))]) {
      try {
        parseFormula(text);
        return false;
      } catch (e) {
        if (!(e instanceof FormulaSyntaxError)) return false;
      }
    }
    this.deps.notify(t('sheet.formulaProblem'));
    if (document.activeElement !== this.formulaInput) this.cellEditor.focus({ preventScroll: true });
    return true;
  }

  /** Ends editing, keeping what was typed (`commit`) or not; then moves as Enter or Tab would. */
  private commitEdit(commit = true, move?: { dRow: number; dCol: number; key?: 'tab' | 'enter' }, fillSelection = false): void {
    const e = this.editing;
    if (!e) return;
    this.editing = null;
    this.formulaHint?.hide();
    const text = this.cellEditor.value;
    this.cellEditor.hidden = true;
    this.renderer.rebuild(this.sheetIndex, single(e.row, e.col));
    const range = fillSelection ? this.selection : single(e.row, e.col);
    // What the cell holds now, if it has come (`content` may still be another cell's).
    const before = !e.pending && this.contentOf === `${this.sheetIndex}:${e.row}:${e.col}` ? this.content.input : null;
    if (commit && e.pending) {
      // Ended before the cell's contents came: what was typed goes after them, as if they had been there.
      const sheet = this.sheetIndex;
      void this.ask<Extract<FromWorker, { t: 'cell' }>>({ t: 'cell', id: this.id(), sheet, row: e.row, col: e.col })
        .then((reply) => {
          if (text && sheet === this.sheetIndex) void this.edit({ kind: 'input', range, text: reply.content.input + text });
        })
        .catch(() => {});
    } else if (commit && text !== before) {
      void this.edit({ kind: 'input', range, text }).then((changed) => {
        // Only the cells just written are measured, as Excel widens for the value typed (not the whole column).
        const w = changed?.ranges[0];
        if (w && changed.step) void this.fitNumbers(columnsOf(w), { rows: [w.r0, Math.min(w.r1, w.r0 + FIT_ROWS - 1)], join: changed.step });
      });
    } else if (!commit) {
      this.formulaInput.value = this.content.input;
    }
    if (move) this.move(move.dRow, move.dCol, false, move.key);
    this.focus();
    this.deps.render();
  }

  /** Edits sent and not answered yet: they can be undone already (the worker answers in order). */
  private inFlight = 0;

  /** The copied range drawn with a dashed edge: only on the sheet it was copied from. */
  private shownCopy(): CellRange | null {
    return this.copied && this.copiedFrom?.sheet === this.sheetIndex ? this.copied : null;
  }

  /**
   * The workbook is about to change: cut cells are not cut any more (they never left), as they may be elsewhere after it or
   * hold something else. At once, not when the worker answers: a Paste may come before that.
   */
  private endCut(): void {
    this.changes++;
    this.pastedCut = null;
    if (this.isCut) this.copied = null;
  }

  /** Asks the worker for an edit, then draws what it changed. `quiet`: not a change to the file (fitting a CSV just read). */
  private async edit(op: EditOp, quiet = false): Promise<Changed | null> {
    if (this.readOnly || !this.worker) return null;
    this.inFlight++;
    // A column widened to fit what an edit put in it is no change of the person's: it may come after they cut.
    const fitting = op.kind === 'columnWidth' && op.join !== undefined;
    if (op.kind !== 'activeSheet' && op.kind !== 'moveCells' && op.kind !== 'pasteCells' && !fitting) this.endCut();
    if (op.kind !== 'activeSheet') this.onState?.();
    try {
      const reply = await this.ask<Extract<FromWorker, { t: 'changed' }>>({ t: 'edit', id: this.id(), sheet: this.sheetIndex, op });
      // An edit of the cells ends the copy (Excel's marching ants go away), unless it is the paste of it.
      if (reply.changed.ranges.length && op.kind !== 'pasteCells' && !fitting) this.copied = null;
      this.applyChanged(reply.changed, quiet);
      if (quiet) return reply.changed;
      // An edit that changed no cells (frozen panes, protection) still changed the workbook: it is saved.
      if (!reply.changed.ranges.length && !reply.changed.message && op.kind !== 'activeSheet') this.onEdit?.();
      return reply.changed;
    } catch (err) {
      this.deps.notify((err as Error).message);
      return null;
    } finally {
      this.inFlight--;
    }
  }

  /** The sheet's charts as drawn: the one being dragged where the pointer has it. */
  private chartScenes(): ChartScene[] {
    const scenes = this.charts.sheet === this.sheetIndex && this.info?.charts ? this.charts.scenes : [];
    const d = this.chartDrag;
    return d ? scenes.map((s, i) => (i === d.index ? { ...s, x: s.x + d.dx, y: s.y + d.dy } : s)) : scenes;
  }

  /** The sheet point under a canvas point (CSS pixels), through the pane it is in. */
  private sheetPoint(x: number, y: number): { x: number; y: number } | null {
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const py = y - this.offsetTop;
    const region = this.renderer.regions.find((r) => x >= r.x && x < r.x + r.width && py >= r.y && py < r.y + r.height);
    return region ? { x: region.originX + (x - region.x) / scale, y: region.originY + (py - region.y) / scale } : null;
  }

  /** The chart under a canvas point (the one drawn last, on top), by its place in the list. */
  private chartAt(x: number, y: number): number | null {
    const p = this.sheetPoint(x, y);
    if (!p) return null;
    const scenes = this.chartScenes();
    for (let i = scenes.length - 1; i >= 0; i--) {
      const s = scenes[i];
      if (p.x >= s.x && p.x <= s.x + s.width && p.y >= s.y && p.y <= s.y + s.height) return i;
    }
    return null;
  }

  /** The picked chart's handle under a canvas point (0 to 3, as `chartResize`), or null. */
  private chartHandleAt(x: number, y: number): number | null {
    const scene = this.chart === null ? undefined : this.chartScenes()[this.chart];
    const p = this.sheetPoint(x, y);
    if (!scene || !p) return null;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const corners = [[scene.x, scene.y], [scene.x + scene.width, scene.y], [scene.x, scene.y + scene.height], [scene.x + scene.width, scene.y + scene.height]];
    const near = corners.findIndex(([cx, cy]) => Math.abs(p.x - cx) * scale <= 6 && Math.abs(p.y - cy) * scale <= 6);
    return near < 0 ? null : near;
  }

  /** A sheet point as a chart's corner: the cell it is in, and how far into it. */
  private anchorPoint(x: number, y: number): AnchorPoint {
    const g = this.geometry!;
    const col = g.cols.indexAt(Math.max(0, x));
    const row = g.rows.indexAt(Math.max(0, y));
    return { col, row, dx: Math.max(0, x) - g.x(col), dy: Math.max(0, y) - g.y(row) };
  }

  /** Picks a chart (null: none), and draws it framed. */
  private pickChart(index: number | null): void {
    if (this.chart === index) return;
    this.chart = index;
    this.deps.render();
    const scenes = this.chartScenes();
    const scene = index === null ? undefined : scenes[index];
    if (scene && screenReaderOn()) announce(chartMessage(scene.kind, scene.title, index!, scenes.length));
  }

  /** Picks the next chart over the cells (or the one before), from the keyboard, and scrolls it into view. */
  private stepChart(step: 1 | -1): void {
    const scenes = this.chartScenes();
    // The charts, then the pictures and shapes, one after another.
    const layer = this.drawingLayer;
    const shapes = layer?.page ? layer.page.tree.children.filter((e): e is XmlElement => typeof e !== 'string') : [];
    if (!scenes.length && !shapes.length) return void (screenReaderOn() && announce(t('a11y.sheet.noCharts')));
    const n = scenes.length + shapes.length;
    const picked = layer?.editor.selected.length ? shapes.indexOf(layer.editor.selected[0]) : -1;
    const current = this.chart !== null ? this.chart : picked >= 0 ? scenes.length + picked : null;
    const next = current === null ? (step > 0 ? 0 : n - 1) : (current + step + n) % n;
    if (next >= scenes.length && layer?.page) {
      this.pickChart(null);
      if (layer.editor.text) layer.editor.leaveText();
      layer.editor.selected = [shapes[next - scenes.length]];
      announce(this.drawingKit!.describeShape(this.drawingKit!.readShape(shapes[next - scenes.length])));
      this.onState?.();
      this.deps.render();
      return;
    }
    this.leaveDrawings();
    const s = scenes[next];
    const corner = this.anchorPoint(s.x, s.y);
    this.reveal({ row: corner.row, col: corner.col });
    this.pickChart(next);
    this.deps.render();
  }

  /** The menu key: the picked chart's menu beside it, or the active cell's (a pivot's commands first, as a right click). */
  private keyboardMenu(): void {
    const box = this.el.getBoundingClientRect();
    // The picked picture's or shape's menu, at its top left corner.
    const layer = this.drawingLayer;
    if (layer?.page && layer.editor.selected.length && !layer.editor.text) {
      const f = this.drawingKit!.readShape(layer.editor.selected[0]).frame;
      const [x, y] = layer.toScreen(f.x / 9525, f.y / 9525);
      return this.menu(box.left + x, box.top + y, this.drawingItems());
    }
    if (this.chart !== null) {
      const s = this.chartScenes()[this.chart];
      const p = s ? this.screenOf(s.x, s.y) : null;
      return this.menu(box.left + (p?.x ?? 0), box.top + (p?.y ?? this.offsetTop), this.chartItems(this.chart));
    }
    const { row, col } = this.active;
    const p = this.pointOf(row, col) ?? { x: 0, y: this.offsetTop };
    const pivot = this.readOnly ? null : this.pivotAt(row, col);
    this.menu(box.left + p.x, box.top + p.y, pivot === null ? this.cellItems('cell') : [...this.pivotItems(pivot), 'separator', ...this.cellItems('cell')]);
  }

  /** A pivot's own commands, first in its cells' menu. */
  private pivotItems(pivot: number): PopupItem[] {
    return [
      { label: t('sheet.op.pivotFields'), run: () => void this.editPivotFields(pivot) },
      { label: t('sheet.op.refreshPivots'), run: () => void this.pivotEdit({ kind: 'refreshPivots' }) },
    ];
  }

  /** The picked chart's menu: its kind, legend, title, or taking it away. */
  private chartItems(index: number): PopupItem[] {
    const change = (c: ChartChange) => () => void this.edit({ kind: 'chart', index, change: c });
    const kinds = (['column', 'bar', 'line', 'area', 'pie', 'doughnut', 'scatter'] as const).map((k): PopupItem => ({ label: t(`sheet.op.chart${k[0].toUpperCase()}${k.slice(1)}` as MessageKey), run: change({ kind: k }) }));
    const legends = ([['r', 'Right'], ['b', 'Bottom'], ['t', 'Top'], ['l', 'Left'], [null, 'None']] as const).map(([pos, name]): PopupItem => ({ label: t(`sheet.chart.legend${name}` as MessageKey), run: change({ legend: pos }) }));
    return [
      { label: t('sheet.chart.type'), items: kinds },
      { label: t('sheet.chart.legend'), items: legends },
      { label: t('sheet.chart.editTitle'), run: () => void this.editChartTitle(index) },
      { label: t('sheet.chart.data'), run: () => void this.editChartData(index) },
      { label: t('sheet.chart.delete'), run: change({ remove: true }) },
    ];
  }

  /** The pivot a cell is in (its filters above it count), by its place in the sheet's list. */
  private pivotAt(row: number, col: number): number | null {
    const at = this.info?.pivots?.findIndex((p) => row >= p.range.r0 && row <= p.range.r1 && col >= p.range.c0 && col <= p.range.c1) ?? -1;
    return at < 0 ? null : at;
  }

  /** Insert › PivotTable: the field list for the selection's block; the pivot goes on a new sheet. */
  private async insertPivot(range: CellRange): Promise<void> {
    if (this.readOnly) return;
    const facts = await this.ask<Extract<FromWorker, { t: 'pivotFields' }>>({ t: 'pivotFields', id: this.id(), sheet: this.sheetIndex, range }).catch(() => null);
    if (!facts?.names.length) return this.deps.notify(t('sheet.pivot.noData'));
    const choice = await askPivotFields(facts.names, facts.values, null);
    this.afterCard();
    if (!choice) return;
    const changed = await this.edit({ kind: 'insertPivot', range, choice });
    if (changed?.info && !changed.message) {
      this.sheetIndex = changed.info.activeSheet;
      this.useSheet(true);
      this.showTabs();
    }
  }

  /** The field list for a pivot of this sheet. */
  private async editPivotFields(index: number): Promise<void> {
    if (this.readOnly) return;
    const facts = await this.ask<Extract<FromWorker, { t: 'pivotFields' }>>({ t: 'pivotFields', id: this.id(), sheet: this.sheetIndex, index }).catch(() => null);
    if (!facts?.names.length) return;
    const choice = await askPivotFields(facts.names, facts.values, facts.choice);
    this.afterCard();
    if (!choice || JSON.stringify(choice) === JSON.stringify(facts.choice)) return;
    void this.pivotEdit({ kind: 'pivotFields', index, choice });
  }

  /** An edit that lays a pivot table out again; its columns then fit what it shows. */
  private async pivotEdit(op: EditOp): Promise<void> {
    const changed = await this.edit(op);
    if (!changed?.step || changed.message) return;
    // Each pivot's own rows: a long title above it, or other data in its columns, does not widen them.
    for (const r of changed.pivots ?? []) await this.fitNumbers(columnsOf(r), { rows: [r.r0, r.r1], join: changed.step, pivot: true });
  }

  /** Select Data: the chart's series and categories in a dialog. */
  private async editChartData(index: number): Promise<void> {
    const scene = this.chartScenes()[index];
    if (!scene || this.readOnly) return;
    const data = await askChartData(scene.data);
    this.afterCard();
    if (!data || JSON.stringify(data) === JSON.stringify(scene.data)) return;
    void this.edit({ kind: 'chart', index, change: { data } });
  }

  /** The title card, beside the chart's top. */
  private async editChartTitle(index: number): Promise<void> {
    const scene = this.chartScenes()[index];
    if (!scene || this.readOnly) return;
    const canvas = this.el.getBoundingClientRect();
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const region = this.renderer.regions.find((r) => r.scrollX && r.scrollY) ?? this.renderer.regions[0];
    const x = region ? canvas.left + region.x + (scene.x - region.originX) * scale : canvas.left;
    const y = region ? canvas.top + this.offsetTop + region.y + (scene.y - region.originY) * scale : canvas.top;
    this.chartTitleCard ??= new ChartTitleCard();
    const title = await this.chartTitleCard.edit(scene.title ?? '', x, y);
    this.afterCard();
    if (title === undefined || title === (scene.title ?? '')) return;
    void this.edit({ kind: 'chart', index, change: { title: title.trim() ? title : null } });
  }

  /** Asks the worker for the sheet's charts, laid out now; they show from the next frame. */
  private async loadCharts(key: string): Promise<void> {
    const sheet = this.sheetIndex;
    this.charts.key = key;
    const reply = await this.ask<Extract<FromWorker, { t: 'charts' }>>({ t: 'charts', id: this.id(), sheet }).catch(() => null);
    if (!reply || this.charts.key !== key) return;
    this.charts = { key, sheet, scenes: reply.scenes, sparklines: reply.sparklines };
    this.deps.render();
  }

  private applyChanged(changed: Changed, quiet = false): void {
    if (changed.message) this.deps.notify(messageFor(changed.message));
    if (changed.info) {
      this.book = changed.info;
      this.bookVersion++;
      this.sheetIndex = Math.min(this.sheetIndex, changed.info.sheets.length - 1);
      this.geometry = this.info ? new SheetGeometry(this.info) : null;
      this.showTabs();
    }
    if (changed.ranges.length) {
      this.renderer.invalidate(this.sheetIndex, changed.ranges);
      if (!quiet) this.onEdit?.();
    }
    for (const sheet of changed.elsewhere ?? []) this.renderer.invalidate(sheet);
    if (changed.select) {
      const s = changed.select;
      this.ranges = [s];
      // The active cell stays where it is when the new selection holds it (a sorted block), else goes to its corner.
      const inside = this.active.row >= s.r0 && this.active.row <= s.r1 && this.active.col >= s.c0 && this.active.col <= s.c1;
      if (!inside) this.active = { row: s.r0, col: s.c0 };
      this.anchor = { row: s.r0, col: s.c0 };
    }
    void this.loadContent();
    this.onState?.();
    this.deps.render();
  }

  /** The workbook is read, so its cells can be typed in. */
  get takesTyping(): boolean {
    return !!this.book && this.progress === null;
  }

  get canUndo(): boolean {
    return (this.book?.canUndo ?? false) || this.inFlight > 0;
  }

  get canRedo(): boolean {
    return this.book?.canRedo ?? false;
  }

  async undo(): Promise<void> {
    if (this.editing) return this.commitEdit(false);
    this.endCut();
    const reply = await this.ask<Extract<FromWorker, { t: 'changed' }>>({ t: 'undo', id: this.id() }).catch(() => null);
    if (reply) this.afterHistory(reply.changed);
  }

  async redo(): Promise<void> {
    this.endCut();
    const reply = await this.ask<Extract<FromWorker, { t: 'changed' }>>({ t: 'redo', id: this.id() }).catch(() => null);
    if (reply) this.afterHistory(reply.changed);
  }

  private afterHistory(changed: Changed): void {
    if (changed.info) {
      this.book = changed.info;
      this.bookVersion++;
      this.sheetIndex = Math.min(this.sheetIndex, this.book.sheets.length - 1);
      this.geometry = this.info ? new SheetGeometry(this.info) : null;
      this.showTabs();
    }
    this.renderer.invalidate(this.sheetIndex);
    for (const sheet of changed.elsewhere ?? []) this.renderer.invalidate(sheet);
    if (changed.select) {
      this.ranges = [changed.select];
      this.active = { row: changed.select.r0, col: changed.select.c0 };
      this.anchor = { ...this.active };
      this.reveal();
    }
    this.onEdit?.();
    void this.loadContent();
    this.onState?.();
    this.deps.render();
  }

  // --- Keys ---

  private listen(): void {
    const input = this.input;
    input.addEventListener('keydown', (e) => this.key(e));
    attachTextInput(input, {
      insert: (text) => this.typed(text),
      // In a shape's text: Backspace, Delete and Enter (the cells take theirs as keys).
      key: (k) => {
        const shapes = this.drawingLayer?.editor;
        if (!shapes?.text || this.readOnly) return;
        if (k.kind === 'delete') shapes.deleteKey(k.direction === 'backward', k.unit === 'word');
        else if (k.kind === 'enter') shapes.enter(k.shift);
      },
      copy: () => null,
      cut: () => {},
      paste: (clip) => void this.pasteClip(clip.text ?? '', clip.html ?? ''),
    });
    for (const name of ['copy', 'cut'] as const) {
      input.addEventListener(name, (e) => {
        e.preventDefault();
        // A shape's text: its selected text.
        const shapes = this.drawingLayer?.editor;
        if (shapes?.text) {
          const text = shapes.copyText();
          if (text !== null) e.clipboardData?.setData('text/plain', text);
          if (name === 'cut' && !this.readOnly) shapes.cutText();
          return;
        }
        void this.copy(name === 'cut');
      });
    }
    documentField(this.cellEditor);
    documentField(this.formulaInput);
    this.cellEditor.addEventListener('keydown', (e) => this.editorKey(e));
    this.cellEditor.addEventListener('input', () => {
      this.formulaInput.value = this.cellEditor.value;
      this.placeEditor();
    });
    // The hint under a formula follows the caret, in the cell or the formula bar.
    for (const editor of [this.cellEditor, this.formulaInput]) for (const type of ['input', 'keyup', 'click', 'focus']) editor.addEventListener(type, () => this.updateHint());
    this.formulaInput.addEventListener('focus', () => {
      if (!this.editing) {
        const known = this.freshInput();
        this.editing = { ...this.active, mode: 'edit', pending: known === null };
        if (known === null) this.formulaInput.value = '';
        this.cellEditor.value = this.formulaInput.value;
      }
    });
    this.formulaInput.addEventListener('input', () => {
      this.cellEditor.value = this.formulaInput.value;
    });
    this.formulaInput.addEventListener('keydown', (e) => this.editorKey(e));
    this.nameBox.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        this.goTo(this.nameBox.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.focus();
      }
    });
    // Left without going anywhere: it names the selection again.
    this.nameBox.addEventListener('blur', () => {
      const sel = this.selection;
      this.nameBox.value = sel.r0 === sel.r1 && sel.c0 === sel.c1 ? `${columnName(this.active.col)}${this.active.row + 1}` : rangeName(sel);
    });
    this.tabList.addEventListener('keydown', (e) => this.tabKey(e));
    onContextMenu(this.tabList, (e) => {
      const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-sheet]');
      if (!tab) return false;
      this.switchSheet(Number(tab.dataset.sheet));
      this.menu(e.clientX, e.clientY, this.tabItems());
    });
  }

  /** Text typed while a cell is selected: it replaces the cell's contents, and editing begins. */
  private typed(text: string): void {
    // Typing into a shape's text, or with one shape picked: into its text (as Excel does).
    const layer = this.drawingLayer;
    if (layer?.page && !this.readOnly) {
      if (layer.editor.text) return layer.editor.typed(text);
      if (layer.editor.selected.length === 1 && /:sp$/.test(layer.editor.selected[0].name)) {
        layer.editor.editText(layer.page, layer.editor.selected[0], layer.editor.selected[0], 'end');
        return layer.editor.typed(text);
      }
    }
    if (this.editing || this.readOnly) return;
    this.startEdit('enter', text);
  }

  private key(e: KeyboardEvent): void {
    if (this.deps.viewKey(e)) return;
    // With a shape's text being edited, or shapes picked, keys are theirs (Escape leaves them for the cells).
    const layer = this.drawingLayer;
    if (layer?.page && (layer.editor.text || layer.editor.selected.length)) {
      if (e.key === 'Escape' && !layer.editor.text) {
        e.preventDefault();
        this.leaveDrawings();
        return;
      }
      if (layer.editor.text ? layer.editor.textKey(e) : layer.editor.shapeKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        this.onState?.();
        this.deps.render();
        return;
      }
    }
    const mod0 = IS_MAC ? e.metaKey : e.ctrlKey;
    // Mod+Alt+5 picks a chart from the keyboard (Excel's Ctrl+Alt+5 goes to the objects over the cells): the next one.
    if (mod0 && e.altKey && !altGraph(e) && e.code === 'Digit5') {
      e.preventDefault();
      e.stopPropagation();
      this.stepChart(1);
      return;
    }
    // The menu key or Shift+F10: the menu a right click on the active cell (or the picked chart) opens.
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !mod0 && !e.altKey)) {
      e.preventDefault();
      e.stopPropagation();
      this.keyboardMenu();
      return;
    }
    // A picked chart: Delete takes it away, Escape lets it go, Tab and Shift+Tab go to the next or previous one; any other
    // key is the cells'.
    if (this.chart !== null) {
      const index = this.chart;
      // A modifier on its own (the Shift of Shift+Tab or Shift+F10) leaves it picked.
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
      if (e.key === 'Tab' && !mod0 && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        this.stepChart(e.shiftKey ? -1 : 1);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !this.readOnly) {
        e.preventDefault();
        this.pickChart(null);
        void this.edit({ kind: 'chart', index, change: { remove: true } });
        return;
      }
      this.pickChart(null);
      if (e.key === 'Escape') {
        e.preventDefault();
        // Back on the cells: the active cell is said again.
        this.said = { ...this.said, cell: '' };
        void this.speak();
        return;
      }
    }
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    const g = this.geometry;
    if (!g) return;
    const handled = (() => {
      if (isDateKey(e)) {
        this.insert(dateInput(new Date()));
        return true;
      }
      const extend = e.shiftKey;
      const target = extend ? this.focusCell : this.active;
      switch (e.key) {
        case 'ArrowUp':
        case 'ArrowDown':
        case 'ArrowLeft':
        case 'ArrowRight': {
          // Alt+Down opens a list validation's choices, or the filter of a filter's header cell, as in Excel.
          if (e.key === 'ArrowDown' && e.altKey && this.content.list) {
            void this.showChoices();
            return true;
          }
          if (e.key === 'ArrowDown' && e.altKey && this.filterOf(this.active.row, this.active.col)) {
            const { row, col } = this.active;
            const p = this.pointOf(row, col);
            const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
            if (p) void this.openFilter(row, col, p.x + ((g.x(col + 1) - g.x(col)) / 2) * scale, p.y + ((g.y(row + 1) - g.y(row)) / 2) * scale);
            return true;
          }
          const dRow = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
          const dCol = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
          if (mod) void this.jump(target, dRow, dCol, extend);
          else this.select(dRow ? g.step(g.rows, target.row, dRow) : target.row, dCol ? g.step(g.cols, target.col, dCol) : target.col, extend);
          return true;
        }
        case 'PageUp':
        case 'PageDown': {
          const page = Math.max(1, Math.floor((this.deps.camera.height / this.deps.camera.dpr - 80) / (g.rows.default * this.deps.camera.zoom * CSS_PX_PER_POINT)));
          const sign = e.key === 'PageUp' ? -1 : 1;
          if (e.altKey) this.select(target.row, Math.max(0, target.col + sign * 10), extend);
          else {
            this.deps.camera.y = Math.max(0, this.deps.camera.y + sign * page * g.rows.default);
            this.select(Math.max(0, target.row + sign * page), target.col, extend);
          }
          return true;
        }
        case 'Home':
          if (mod) this.select(g.frozenRows, g.frozenCols, extend);
          else this.select(target.row, 0, extend);
          return true;
        case 'End':
          if (mod && this.info) this.select(Math.max(0, this.info.rows - 1), Math.max(0, this.info.cols - 1), extend);
          else return false;
          return true;
        case 'Tab':
          this.move(0, e.shiftKey ? -1 : 1, true, 'tab');
          return true;
        case 'Enter':
          if (mod || e.altKey) return false;
          this.move(e.shiftKey ? -1 : 1, 0, true, 'enter');
          return true;
        case 'F2':
          // Shift+F2: the cell's note, to read or change (Excel's).
          if (e.shiftKey) void this.editNote();
          else this.startEdit('edit', null);
          return true;
        case 'Delete':
          void this.edit({ kind: 'clear', ranges: this.ranges, what: 'contents' });
          return true;
        case 'Backspace':
          this.startEdit('enter', '');
          return true;
        case 'Escape':
          if (this.copied) {
            this.copied = null;
            this.deps.render();
            return true;
          }
          return false;
        case ' ':
          if (mod) {
            this.ranges = [{ r0: 0, c0: this.selection.c0, r1: MAX_ROWS - 1, c1: this.selection.c1 }];
            this.deps.render();
            void this.speak();
            return true;
          }
          if (e.shiftKey) {
            this.ranges = [{ r0: this.selection.r0, c0: 0, r1: this.selection.r1, c1: MAX_COLUMNS - 1 }];
            this.deps.render();
            void this.speak();
            return true;
          }
          return false;
      }
      if (mod) {
        switch (e.key.toLowerCase()) {
          case 'a':
            this.selectAll();
            return true;
          case 'z':
            void (e.shiftKey ? this.redo() : this.undo());
            return true;
          case 'y':
            if (IS_MAC) return false;
            void this.redo();
            return true;
          case 'f':
            this.find();
            return true;
        }
      }
      return false;
    })();
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (this.deps.appKey(e)) e.preventDefault();
  }

  private editorKey(e: KeyboardEvent): void {
    e.stopPropagation();
    if (isDateKey(e)) {
      e.preventDefault();
      this.insert(dateInput(new Date()));
      return;
    }
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    switch (e.key) {
      case 'Enter':
        if (e.altKey || (IS_MAC && e.ctrlKey && !e.metaKey)) return; // a line break in the cell
        e.preventDefault();
        if (this.refusesFormula()) return;
        this.commitEdit(true, mod ? undefined : { dRow: e.shiftKey ? -1 : 1, dCol: 0, key: 'enter' }, mod);
        return;
      case 'Tab':
        e.preventDefault();
        if (this.refusesFormula()) return;
        this.commitEdit(true, { dRow: 0, dCol: e.shiftKey ? -1 : 1, key: 'tab' });
        return;
      case 'Escape':
        e.preventDefault();
        this.commitEdit(false);
        return;
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight':
        // Typing over a cell, arrows move to the next one (as in Excel); changing a cell's text, they move the caret.
        if (this.editing?.mode === 'enter' && e.target === this.cellEditor) {
          e.preventDefault();
          const dRow = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
          const dCol = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
          if (this.refusesFormula()) return;
          this.commitEdit(true, { dRow, dCol });
        }
        return;
      case 'F2':
        e.preventDefault();
        if (this.editing) this.editing.mode = this.editing.mode === 'enter' ? 'edit' : 'enter';
        return;
    }
  }

  /** Enter and Tab move within the selection when it is more than one cell, else to the next cell. */
  /**
   * Moves the active cell, within the selection or (one cell selected) out of it. `key` says Tab or Enter moved it:
   * Enter after a run of Tabs goes down to the column the run began in (Excel's way of typing a table row by row).
   */
  private move(dRow: number, dCol: number, withinSelection: boolean, key?: 'tab' | 'enter'): void {
    const g = this.geometry;
    if (!g) return;
    const sel = this.selection;
    const many = withinSelection && (sel.r0 !== sel.r1 || sel.c0 !== sel.c1);
    if (!many) {
      const start = key === 'tab' ? (this.tabStart ?? this.active.col) : null;
      const col = key === 'enter' && dRow > 0 && this.tabStart !== null ? this.tabStart : dCol ? g.step(g.cols, this.active.col, dCol) : this.active.col;
      this.select(dRow ? g.step(g.rows, this.active.row, dRow) : this.active.row, col);
      this.tabStart = start;
      return;
    }
    let { row, col } = this.active;
    if (dRow) {
      row += dRow;
      if (row > sel.r1) [row, col] = [sel.r0, col + 1 > sel.c1 ? sel.c0 : col + 1];
      else if (row < sel.r0) [row, col] = [sel.r1, col - 1 < sel.c0 ? sel.c1 : col - 1];
    } else {
      col += dCol;
      if (col > sel.c1) [row, col] = [row + 1 > sel.r1 ? sel.r0 : row + 1, sel.c0];
      else if (col < sel.c0) [row, col] = [row - 1 < sel.r0 ? sel.r1 : row - 1, sel.c1];
    }
    this.active = { row, col };
    this.reveal();
    void this.loadContent();
    this.deps.render();
  }

  /** Ctrl+arrow: to the edge of the data (the worker knows where the cells are). */
  private async jump(from: { row: number; col: number }, dRow: number, dCol: number, extend: boolean): Promise<void> {
    const reply = await this.ask<Extract<FromWorker, { t: 'end' }>>({ t: 'end', id: this.id(), sheet: this.sheetIndex, from, dRow, dCol }).catch(() => null);
    if (reply) this.select(reply.at.row, reply.at.col, extend);
  }

  selectAll(): void {
    this.ranges = [{ r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLUMNS - 1 }];
    this.deps.render();
    this.onState?.();
    void this.speak();
  }

  /** Types text into the active cell (Insert › Symbol and the like): it is edited with the text added. */
  insert(text: string): void {
    if (this.editing) {
      const bar = document.activeElement === this.formulaInput;
      if (bar && this.formulaInput.readOnly) return;
      const editor = bar ? this.formulaInput : this.cellEditor;
      editor.setRangeText(text, editor.selectionStart, editor.selectionEnd, 'end');
      (bar ? this.cellEditor : this.formulaInput).value = editor.value;
      this.placeEditor();
    } else this.startEdit('enter', text);
  }

  /** The name box: a cell or range ("B5", "A1:C10"), or a sheet's cell ("Data!B2"). */
  private goTo(text: string): void {
    const trimmed = text.trim();
    const bang = trimmed.lastIndexOf('!');
    const sheetName = bang > 0 ? trimmed.slice(0, bang).replace(/^'|'$/g, '').replace(/''/g, "'") : null;
    const range = parseRange(bang > 0 ? trimmed.slice(bang + 1) : trimmed);
    if (!range) {
      this.deps.notify(t('sheet.badReference', { text: trimmed }));
      return;
    }
    if (sheetName !== null) {
      const index = this.book?.sheets.findIndex((s) => s.name.toLowerCase() === sheetName.toLowerCase()) ?? -1;
      if (index < 0) return this.deps.notify(t('sheet.badReference', { text: trimmed }));
      this.switchSheet(index);
    }
    this.active = { row: range.r0, col: range.c0 };
    this.anchor = { ...this.active };
    this.ranges = [range];
    this.reveal();
    void this.loadContent();
    this.focus();
    this.deps.render();
  }

  // --- The mouse (canvas CSS pixels) ---

  private hit(x: number, y: number): Hit | null {
    const g = this.geometry;
    if (!g) return null;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    return g.hit(x, y - this.offsetTop, this.renderer.regions, scale, this.renderer.headerWidth);
  }

  press(x: number, y: number, shift: boolean, clicks: number, additive = false): void {
    const hit = this.hit(x, y);
    if (!hit || !this.geometry) return;
    if (this.onChoicesButton(x, y)) {
      void this.showChoices();
      return;
    }
    // Ctrl+click (⌘ on a Mac) on a linked cell follows the link, as in a document; elsewhere it adds a range.
    const link = additive && hit.kind === 'cell' && !shift ? this.linkOn(hit.row, hit.col) : undefined;
    if (link) {
      this.followCellLink(link.address);
      return;
    }
    // A `=HYPERLINK()` cell is followed too, once its formula has come (the range the click added is taken back).
    if (additive && hit.kind === 'cell' && !shift) {
      // Ctrl/⌘-click adds a range or follows a link: never a double click that edits the cell.
      clicks = 1;
      const { row, col } = hit;
      const known = row === this.active.row && col === this.active.col ? (this.freshInput() ?? undefined) : undefined;
      void this.formulaLink(row, col, known).then((url) => {
        if (!url) return;
        if (this.ranges.length > 1) this.ranges.pop();
        this.followCellLink(url);
        this.deps.render();
      });
    }
    // A click elsewhere enters what was typed, unless it is a formula that does not read (it stays to be put right).
    if (this.editing && this.refusesFormula()) return;
    if (this.editing) this.commitEdit(true);
    this.focus();
    const g = this.geometry;
    // Pictures and shapes lie over the cells (and the charts): a press on one, or on the picked one's handles, is theirs.
    const layer = this.drawingLayer;
    if (layer?.page && hit.kind === 'cell') {
      const on = layer.hit(x, y);
      if (on) {
        if (this.editing) this.commitEdit(true);
        this.pickChart(null);
        this.focus();
        if (on === 'shape') layer.editor.press(layer.page, layer.toPage(x, y), shift, clicks, additive);
        this.dragState = { kind: 'drawing' };
        this.onState?.();
        this.deps.render();
        return;
      }
      this.leaveDrawings();
    }
    // A picked chart's corner handle: dragging it resizes the chart.
    const handle = hit.kind === 'cell' && !this.readOnly ? this.chartHandleAt(x, y) : null;
    if (handle !== null && this.chart !== null) {
      const s = this.chartScenes()[this.chart];
      this.chartResize = { index: this.chart, corner: handle, box: { x0: s.x, y0: s.y, x1: s.x + s.width, y1: s.y + s.height } };
      this.dragState = { kind: 'chartResize' };
      return;
    }
    // A chart lies over the cells: a press on one picks it, and dragging moves it.
    const chart = hit.kind === 'cell' ? this.chartAt(x, y) : null;
    this.pickChart(chart);
    if (chart !== null) {
      if (!this.readOnly) this.chartDrag = { index: chart, x, y, dx: 0, dy: 0 };
      this.dragState = { kind: 'chart' };
      return;
    }
    switch (hit.kind) {
      case 'outline':
        this.outlinePress(hit);
        return;
      case 'corner':
        this.selectAll();
        return;
      case 'columnHeader':
        if (hit.edge?.col !== undefined) {
          if (clicks >= 2) return void this.autofitColumns(hit.edge.col);
          this.dragState = { kind: 'resizeColumn', index: hit.edge.col, start: x, size: g.cols.size(hit.edge.col) };
          return;
        }
        this.anchor = shift ? this.anchor : { row: 0, col: hit.col };
        if (!shift) this.active = { row: g.frozenRows ? 0 : Math.round(this.deps.camera.y / g.rows.default), col: hit.col };
        this.ranges = [{ r0: 0, c0: Math.min(this.anchor.col, hit.col), r1: MAX_ROWS - 1, c1: Math.max(this.anchor.col, hit.col) }];
        this.dragState = { kind: 'columns' };
        break;
      case 'rowHeader':
        if (hit.edge?.row !== undefined) {
          if (clicks >= 2) return;
          this.dragState = { kind: 'resizeRow', index: hit.edge.row, start: y, size: g.rows.size(hit.edge.row) };
          return;
        }
        this.anchor = shift ? this.anchor : { row: hit.row, col: 0 };
        if (!shift) this.active = { row: hit.row, col: 0 };
        this.ranges = [{ r0: Math.min(this.anchor.row, hit.row), c0: 0, r1: Math.max(this.anchor.row, hit.row), c1: MAX_COLUMNS - 1 }];
        this.dragState = { kind: 'rows' };
        break;
      case 'cell':
        if (!shift && this.filterButtonAt(hit.row, hit.col, x, y)) {
          this.select(hit.row, hit.col);
          void this.openFilter(hit.row, hit.col, x, y);
          return;
        }
        if (!shift && !this.readOnly && this.onFillHandle(x, y)) {
          this.dragState = { kind: 'fill' };
          this.filling = { ...this.selection };
          return;
        }
        if (clicks >= 2 && !shift) {
          this.select(hit.row, hit.col);
          this.startEdit('edit', null);
          return;
        }
        this.select(hit.row, hit.col, shift, additive);
        this.dragState = { kind: 'select' };
        break;
      default:
        return;
    }
    void this.loadContent();
    this.onState?.();
    this.deps.render();
  }

  drag(x: number, y: number): void {
    const d = this.dragState;
    const g = this.geometry;
    if (!d || !g) return;
    if (d.kind === 'drawing') {
      const layer = this.drawingLayer;
      if (layer?.page) layer.editor.drag(layer.page, layer.toPage(x, y), false);
      return;
    }
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    if (d.kind === 'chartResize') {
      const r = this.chartResize;
      const p = this.sheetPoint(x, y);
      if (!r || !p) return;
      // The corner follows the pointer; the chart keeps at least a little size.
      const MIN = 24;
      const s = this.chartScenes()[r.index];
      const box = { x0: s.x, y0: s.y, x1: s.x + s.width, y1: s.y + s.height };
      if (r.corner === 0 || r.corner === 2) box.x0 = Math.min(p.x, box.x1 - MIN);
      else box.x1 = Math.max(p.x, box.x0 + MIN);
      if (r.corner < 2) box.y0 = Math.min(p.y, box.y1 - MIN);
      else box.y1 = Math.max(p.y, box.y0 + MIN);
      r.box = box;
      this.deps.render();
      return;
    }
    if (d.kind === 'chart') {
      const c = this.chartDrag;
      if (!c) return;
      c.dx = (x - c.x) / scale;
      c.dy = (y - c.y) / scale;
      this.deps.render();
      return;
    }
    if (d.kind === 'resizeColumn' || d.kind === 'resizeRow') {
      const delta = ((d.kind === 'resizeColumn' ? x : y) - d.start!) / scale;
      this.resizeTo = Math.max(0, d.size! + delta);
      (d.kind === 'resizeColumn' ? g.cols : g.rows).set(d.index!, this.resizeTo);
      this.renderer.invalidate(this.sheetIndex);
      this.deps.render();
      return;
    }
    const hit = this.hit(Math.max(this.renderer.headerWidth + 1, x), Math.max(g.headerHeight + this.offsetTop + 1, y));
    if (!hit) return;
    if (d.kind === 'fill' && hit.kind === 'cell') {
      // Down, up, right or left of the selection, whichever the pointer is further out along.
      const s = this.selection;
      const below = hit.row - s.r1;
      const above = s.r0 - hit.row;
      const right = hit.col - s.c1;
      const left = s.c0 - hit.col;
      const most = Math.max(below, above, right, left, 0);
      this.filling = most === 0 ? { ...s } : most === below ? { ...s, r1: hit.row } : most === above ? { ...s, r0: hit.row } : most === right ? { ...s, c1: hit.col } : { ...s, c0: hit.col };
      this.deps.render();
      return;
    }
    if (d.kind === 'select' && hit.kind === 'cell') this.select(hit.row, hit.col, true, true);
    else if (d.kind === 'columns') {
      this.ranges = [{ r0: 0, c0: Math.min(this.anchor.col, hit.col), r1: MAX_ROWS - 1, c1: Math.max(this.anchor.col, hit.col) }];
      this.deps.render();
    } else if (d.kind === 'rows') {
      this.ranges = [{ r0: Math.min(this.anchor.row, hit.row), c0: 0, r1: Math.max(this.anchor.row, hit.row), c1: MAX_COLUMNS - 1 }];
      this.deps.render();
    }
  }

  release(): void {
    const d = this.dragState;
    this.dragState = null;
    if (d?.kind === 'drawing') {
      this.drawingLayer?.editor.release();
      this.onState?.();
      return;
    }
    if (d?.kind === 'chartResize') {
      const r = this.chartResize;
      this.chartResize = null;
      if (r) {
        const anchor = { from: this.anchorPoint(r.box.x0, r.box.y0), to: this.anchorPoint(r.box.x1, r.box.y1) };
        void this.edit({ kind: 'chart', index: r.index, change: { anchor } });
      }
      this.deps.render();
      return;
    }
    if (d?.kind === 'chart') {
      const c = this.chartDrag;
      const scene = c && this.charts.scenes[c.index];
      this.chartDrag = null;
      // Moved by more than a nudge: the chart's corners go where it was dropped, keeping its size.
      if (c && scene && Math.hypot(c.dx, c.dy) > 2) {
        const anchor = { from: this.anchorPoint(scene.x + c.dx, scene.y + c.dy), to: this.anchorPoint(scene.x + c.dx + scene.width, scene.y + c.dy + scene.height) };
        void this.edit({ kind: 'chart', index: c.index, change: { anchor } });
      }
      this.deps.render();
      return;
    }
    if (d?.kind === 'fill') {
      const target = this.filling;
      const source = this.selection;
      this.filling = null;
      if (target && (target.r0 !== source.r0 || target.r1 !== source.r1 || target.c0 !== source.c0 || target.c1 !== source.c1)) void this.edit({ kind: 'fill', source, target });
      this.deps.render();
      return;
    }
    if (!d || this.resizeTo === null) return;
    const size = this.resizeTo;
    this.resizeTo = null;
    // Resizing one of several selected rows or columns resizes them all, as in Excel.
    if (d.kind === 'resizeColumn') {
      const sel = this.selection;
      const whole = sel.r0 === 0 && sel.r1 === MAX_ROWS - 1 && d.index! >= sel.c0 && d.index! <= sel.c1;
      const cols = whole ? range(sel.c0, sel.c1) : [d.index!];
      void this.edit(size > 0 ? { kind: 'columnWidth', cols, size } : { kind: 'hideColumns', cols, hidden: true });
    } else if (d.kind === 'resizeRow') {
      const sel = this.selection;
      const whole = sel.c0 === 0 && sel.c1 === MAX_COLUMNS - 1 && d.index! >= sel.r0 && d.index! <= sel.r1;
      const rows = whole ? range(sel.r0, sel.r1) : [d.index!];
      void this.edit(size > 0 ? { kind: 'rowHeight', rows, size } : { kind: 'hideRows', rows, hidden: true });
    }
  }

  get isDragging(): boolean {
    return this.dragState !== null;
  }

  /** A drag is selecting cells, columns or rows (not resizing, filling or moving a chart): it scrolls at the view's edges. */
  get isSelecting(): boolean {
    const kind = this.dragState?.kind;
    return kind === 'select' || kind === 'columns' || kind === 'rows';
  }

  /** Double-click on a column header's edge: the column (and the other selected whole columns with it) fits its widest text. */
  private async autofitColumns(col: number): Promise<void> {
    if (this.readOnly) return;
    const whole = this.ranges.find((r) => r.r0 === 0 && r.r1 >= MAX_ROWS - 1 && r.c0 <= col && r.c1 >= col);
    const cols = whole ? range(whole.c0, Math.min(whole.c1, whole.c0 + 256)) : [col];
    const widths: number[] = [];
    for (const c of cols) {
      const widest = await this.widestText(c, false);
      if (widest === null) return;
      widths.push(widest);
    }
    // An empty column goes back to the default width.
    const sizes = widths.map((w) => (w ? fitWidth(w) : null));
    for (let i = 0; i < cols.length; i++) void this.edit({ kind: 'columnWidth', cols: [cols[i]], size: sizes[i] });
  }

  /**
   * The width of a column's widest shown text (only its numbers' and dates': `numbers`; only rows `rows[0]` to `rows[1]`
   * if given), or null if the worker is gone.
   */
  private async widestText(col: number, numbers: boolean, rows?: [number, number]): Promise<number | null> {
    const reply = await this.ask<Extract<FromWorker, { t: 'columnTexts' }>>({ t: 'columnTexts', id: this.id(), sheet: this.sheetIndex, col, numbers, r0: rows?.[0], r1: rows?.[1] }).catch(() => null);
    if (!reply) return null;
    const missing = [...new Set(reply.texts.map(([, s]) => s))].filter((s) => !this.renderer.styleOf(s));
    if (missing.length) {
      const styles = await this.ask<Extract<FromWorker, { t: 'styles' }>>({ t: 'styles', id: this.id(), ids: missing }).catch(() => null);
      for (const [i, style] of styles?.styles ?? []) this.renderer.rememberStyle(i, style);
    }
    let widest = 0;
    for (const [text, s] of reply.texts) {
      const style = this.renderer.styleOf(s);
      const w = style ? this.renderer.textWidth(text, style) : null;
      if (w !== null) widest = Math.max(widest, w);
    }
    return widest;
  }

  /**
   * Widens columns of the default width whose numbers or dates in `rows` would show as ####, as Excel does when one is
   * typed: the widening is part of that edit (`join`, the undo step it made), undone with it, and dropped if another edit
   * came first. `join` 0: a CSV file just read, whose columns are fitted without counting as a change to it. `pivot`: the
   * columns a pivot table was laid out in, widened for all the text in its rows, whatever their width (Excel's "autofit
   * column widths on update").
   */
  private async fitNumbers(cols: number[], how: { rows: [number, number]; join: number; pivot?: boolean }): Promise<void> {
    const sheet = this.sheetIndex;
    for (const c of cols) {
      const g = this.geometry;
      if (!g || this.readOnly || sheet !== this.sheetIndex) return;
      // A width a person chose stays (a pivot's columns fit it whatever their width); one the app gave widens again, as in Excel.
      if ((g.cols.custom(c) && !g.cols.fitted(c) && !how.pivot) || g.cols.hidden(c)) continue;
      const widest = await this.widestText(c, !how.pivot, how.rows);
      if (widest === null || sheet !== this.sheetIndex) return;
      const need = widest ? fitWidth(widest) : 0;
      if (need > (this.geometry ?? g).cols.size(c)) await this.edit({ kind: 'columnWidth', cols: [c], size: need, join: how.join, fit: true }, !how.join);
    }
  }

  /** The sheet's AutoFilter, its tables' (`table` names a table's) and its pivots' field buttons (a cell each). */
  private filters(): SheetFilter[] {
    const info = this.info;
    if (!info) return [];
    const pivots = (info.pivotButtons ?? []).map((b): SheetFilter => ({ range: { r0: b.row, c0: b.col, r1: b.row, c1: b.col }, filtered: b.filtered ? [b.col] : [], heads: [[b.col, b.style]], pivot: { index: b.pivot, fields: b.fields } }));
    return [...(info.filter ? [info.filter] : []), ...(info.tableFilters ?? []), ...pivots];
  }

  /** The filter whose header row a cell is on. */
  private filterOf(row: number, col: number): SheetFilter | undefined {
    return this.filters().find((f) => row === f.range.r0 && col >= f.range.c0 && col <= f.range.c1);
  }

  /** Whether a point (CSS pixels on the canvas) is on a filter's button in a cell. */
  private filterButtonAt(row: number, col: number, x: number, y: number): boolean {
    const filter = this.filterOf(row, col);
    const g = this.geometry;
    if (!filter || !g) return false;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const head = filter.heads?.find(([c]) => c === col);
    const drawn = filterButton(g, row, col, 1 / scale, head ? this.renderer.textBand(head[1]) : undefined);
    const center = this.pointOf(row, col);
    if (!drawn || !center) return false;
    const box = dropTarget(drawn, 1 / scale);
    // The cell's middle on screen, and the button's offset from it.
    const mx = (g.x(col) + g.x(col + 1)) / 2;
    const my = (g.y(row) + g.y(row + 1)) / 2;
    const x0 = center.x + (box.x0 - mx) * scale;
    const x1 = center.x + (box.x1 - mx) * scale;
    const y0 = center.y + (box.y0 - my) * scale;
    const y1 = center.y + (box.y1 - my) * scale;
    return x >= x0 && x <= x1 && y >= y0 && y <= y1;
  }

  /** Opens a filter's card for a column, under its button. */
  private async openFilter(row: number, col: number, x: number, y: number): Promise<void> {
    const filter = this.filterOf(row, col);
    if (!filter) return;
    if (filter.pivot) return this.openPivotFilter(filter.pivot, x, y);
    const table = filter.table;
    const reply = await this.ask<Extract<FromWorker, { t: 'filterValues' }>>({ t: 'filterValues', id: this.id(), sheet: this.sheetIndex, col, table }).catch(() => null);
    if (!reply) return;
    const canvas = this.el.getBoundingClientRect();
    this.filterCard ??= new FilterCard();
    this.filterCard.show({
      values: reply.values,
      blanks: reply.blanks,
      shown: reply.shown,
      shownBlanks: reply.shownBlanks,
      clientX: canvas.left + x,
      clientY: canvas.top + y + 8,
      sort: (descending) => void this.edit({ kind: 'sort', range: filter.range, keys: [{ col, descending }], header: true }),
      apply: (choice) => void this.edit({ kind: 'filter', col, values: choice.values, blanks: choice.blanks, table }),
      closed: () => this.focus(),
    });
  }

  /** Opens a pivot field button's card: sort its field, tick the items it shows; with several fields, choose one first. */
  private async openPivotFilter(pivot: NonNullable<SheetFilter['pivot']>, x: number, y: number, which = 0): Promise<void> {
    const field = pivot.fields[which]?.field;
    if (field === undefined) return;
    const reply = await this.ask<Extract<FromWorker, { t: 'filterValues' }>>({ t: 'filterValues', id: this.id(), sheet: this.sheetIndex, col: 0, pivot: { index: pivot.index, field } }).catch(() => null);
    if (!reply) return;
    const canvas = this.el.getBoundingClientRect();
    this.filterCard ??= new FilterCard();
    this.filterCard.show({
      values: reply.values,
      blanks: false,
      shown: reply.shown,
      shownBlanks: true,
      clientX: canvas.left + x,
      clientY: canvas.top + y + 8,
      fields: pivot.fields.length > 1 ? { names: pivot.fields.map((f) => f.name), current: which, choose: (i) => void this.openPivotFilter(pivot, x, y, i) } : undefined,
      sort: (descending) => void this.pivotEdit({ kind: 'pivotField', index: pivot.index, field, sort: descending ? 'descending' : 'ascending' }),
      apply: (choice) => void this.pivotEdit({ kind: 'pivotField', index: pivot.index, field, shown: choice.values }),
      closed: () => this.focus(),
    });
  }

  /** A press in an outline gutter: a level button shows that level; a group's box collapses or expands it. */
  private outlinePress(hit: Hit): void {
    const g = this.geometry;
    const o = hit.outline;
    if (!g || !o || this.readOnly) return;
    const groups = o.axis === 'row' ? g.rowOutline : g.colOutline;
    if (o.button) {
      if (o.level <= groups.depth + 1) void this.edit({ kind: 'outlineLevel', axis: o.axis, level: o.level });
      return;
    }
    // The box is at a group's summary: the index right after a run at this level.
    const i = o.axis === 'row' ? hit.row : hit.col;
    if ((groups.levels.get(i - 1) ?? 0) >= o.level && (groups.levels.get(i) ?? 0) < o.level) {
      void this.edit({ kind: 'collapse', axis: o.axis, summary: i, level: o.level, collapse: !groups.collapsed.has(i) });
    }
  }

  /**
   * Back to the sheet after a card or dialog over it. Closing a modal dialog hands the focus back to what had it before,
   * which can be the formula bar, whose focus starts an edit: an edit nothing was typed into is dropped. And Chrome can
   * give the focus back without the caret (keys then type nothing), so the focus is taken away and given again.
   */
  private afterCard(): void {
    if (this.editing && this.formulaInput.value === (this.editing.pending ? '' : this.content.input)) this.commitEdit(false);
    (document.activeElement as HTMLElement | null)?.blur();
    this.focus();
  }

  /** Sheet › What-If Analysis › Goal Seek: the cells and goal asked for, the answer found in the worker, kept (as an
   * ordinary edit of the changing cell) if the person says OK. */
  private async goalSeek(): Promise<void> {
    if (this.readOnly || !this.info) return;
    const sheet = this.sheetIndex;
    const cell = (text: string) => {
      const r = parseRange(text.replace(/\$/g, ''));
      return r && r.r0 === r.r1 && r.c0 === r.c1 ? { row: r.r0, col: r.c0 } : null;
    };
    const ask = await askGoalSeek(`${columnName(this.active.col)}${this.active.row + 1}`, (a) => (!cell(a.target) ? t('sheet.goalSeek.badSet') : !cell(a.changing) ? t('sheet.goalSeek.badBy') : null));
    this.afterCard();
    if (!ask || sheet !== this.sheetIndex) return;
    const target = cell(ask.target)!;
    const changing = cell(ask.changing)!;
    const reply = await this.ask<Extract<FromWorker, { t: 'goalSeek' }>>({ t: 'goalSeek', id: this.id(), sheet, target, goal: ask.goal, changing }).catch(() => null);
    if (!reply) return;
    if (reply.message) return this.deps.notify(messageFor(reply.message));
    const keep = await showGoalSeekStatus(ask.target.toUpperCase(), reply.found, String(ask.goal), reply.result === null ? '#N/A' : String(Number(reply.result.toPrecision(10))));
    this.afterCard();
    if (!keep || sheet !== this.sheetIndex) return;
    void this.edit({ kind: 'input', range: { r0: changing.row, c0: changing.col, r1: changing.row, c1: changing.col }, text: String(reply.value) });
  }

  /** Sheet › What-If Analysis › Data Table: the selected block (headers included) made a data table of the input cells
   * asked for. */
  private async dataTable(): Promise<void> {
    if (this.readOnly || !this.info) return;
    const sheet = this.sheetIndex;
    const range = this.selection;
    if (this.ranges.length !== 1 || range.r1 <= range.r0 || range.c1 <= range.c0) return this.deps.notify(t('sheet.dataTable.shape'));
    const cell = (text: string) => {
      if (!text) return null;
      const r = parseRange(text.replace(/\$/g, ''));
      return r && r.r0 === r.r1 && r.c0 === r.c1 ? { row: r.r0, col: r.c0 } : undefined;
    };
    const ask = await askDataTable((row, col) => (!row && !col ? t('sheet.dataTable.none') : cell(row) === undefined || cell(col) === undefined ? t('sheet.dataTable.badCell') : null));
    this.afterCard();
    if (!ask || sheet !== this.sheetIndex) return;
    void this.edit({ kind: 'dataTable', range, rowInput: cell(ask.row) ?? null, colInput: cell(ask.col) ?? null });
  }

  /** File › Page Setup for the active sheet: its page setup, print area and titles in a dialog; OK is one edit. */
  async pageSetup(): Promise<void> {
    if (this.readOnly || !this.info) return;
    const sheet = this.sheetIndex;
    const reply = await this.ask<Extract<FromWorker, { t: 'pageSetup' }>>({ t: 'pageSetup', id: this.id(), sheet }).catch(() => null);
    if (!reply) return;
    const choice = await askSheetPageSetup(reply);
    this.afterCard();
    if (choice && sheet === this.sheetIndex) void this.edit({ kind: 'pageSetup', ...choice });
  }

  /** Sheet › What-If Analysis › Solver: the model asked for (and kept in the sheet), solved in the worker, and the
   * solution kept (as an edit of the changing cells) if the person says so. */
  private async solver(): Promise<void> {
    if (this.readOnly || !this.info) return;
    const sheet = this.sheetIndex;
    const reply = await this.ask<Extract<FromWorker, { t: 'solverModel' }>>({ t: 'solverModel', id: this.id(), sheet }).catch(() => null);
    if (!reply) return;
    const asked = await askSolver(reply.model, `${columnName(this.active.col)}${this.active.row + 1}`);
    this.afterCard();
    if (!asked || sheet !== this.sheetIndex) return;
    if (JSON.stringify(asked.model) !== JSON.stringify(reply.model)) await this.edit({ kind: 'solverModel', model: asked.model });
    if (!asked.solve) return;
    const solved = await this.ask<Extract<FromWorker, { t: 'solve' }>>({ t: 'solve', id: this.id(), sheet, model: asked.model }).catch(() => null);
    if (!solved) return;
    if (solved.message) return this.deps.notify(messageFor(solved.message));
    const keep = await showSolverResults(solved.status);
    this.afterCard();
    if (keep && sheet === this.sheetIndex) void this.edit({ kind: 'setCells', cells: solved.values });
  }

  /** Sheet › What-If Analysis › Scenario Manager: the sheet's scenarios in a dialog; each change is an edit. */
  private async scenarioManager(): Promise<void> {
    if (this.readOnly || !this.info) return;
    const sheet = this.sheetIndex;
    const reply = await this.ask<Extract<FromWorker, { t: 'scenarios' }>>({ t: 'scenarios', id: this.id(), sheet }).catch(() => null);
    if (!reply) return;
    let summary: string | null = null;
    await openScenarioManager({
      scenarios: reply.scenarios,
      valuesOf: async (cells) =>
        Promise.all(cells.map(async (c) => (await this.ask<Extract<FromWorker, { t: 'cell' }>>({ t: 'cell', id: this.id(), sheet, row: c.row, col: c.col }).catch(() => null))?.content.input ?? '')),
      change: (scenarios) => void this.edit({ kind: 'scenarios', scenarios }),
      show: (index) => void this.edit({ kind: 'showScenario', index }),
      summary: (results) => (summary = results),
    });
    this.afterCard();
    if (summary === null || sheet !== this.sheetIndex) return;
    const results = parseCells(summary) ?? [];
    const labels = { title: t('sheet.scenario.summaryTitle'), current: t('sheet.scenario.current'), changing: t('sheet.scenario.changingCells'), results: t('sheet.scenario.resultCells'), notes: [t('sheet.scenario.note')] };
    const rows = await this.ask<Extract<FromWorker, { t: 'scenarioSummary' }>>({ t: 'scenarioSummary', id: this.id(), sheet, results, labels }).catch(() => null);
    if (!rows?.rows) return;
    void this.edit({ kind: 'scenarioSummary', rows: rows.rows, results: summary, name: labels.title });
  }

  /** Sheet › Protect Sheet or Unprotect Sheet: the password asked for (protecting, or a sheet that has one). */
  private async protectSheet(on: boolean): Promise<void> {
    if (this.readOnly || !this.info) return;
    const sheet = this.sheetIndex;
    const isOn = !!this.info.protection;
    if (on === isOn) return this.deps.notify(t(on ? 'sheet.alreadyProtected' : 'sheet.notProtected'));
    const password = on || this.info.protection?.password ? await askSheetPassword(on ? 'protect' : 'unprotect') : '';
    this.afterCard();
    if (password === null || sheet !== this.sheetIndex) return;
    void this.edit({ kind: 'protect', on, password });
  }

  /** Sheet › New Note: a card beside the active cell to type its note in (the note it has, to change). */
  private async editNote(): Promise<void> {
    if (this.readOnly || !this.info) return;
    const { row, col } = this.active;
    const sheet = this.sheetIndex;
    this.hoverNote(null);
    const reply = this.info.notes?.some(([r, c]) => r === row && c === col)
      ? await this.ask<Extract<FromWorker, { t: 'note' }>>({ t: 'note', id: this.id(), sheet, row, col }).catch(() => null)
      : null;
    const at = this.noteCorner(row, col);
    if (!at) return;
    this.noteEditor ??= new NoteEditor();
    const author = reply?.note?.author ?? this.deps.author();
    const text = await this.noteEditor.edit(author, reply?.note?.text ?? '', at.x, at.y);
    this.afterCard();
    if (text === undefined || sheet !== this.sheetIndex || (!reply?.note && !text.trim()) || text === reply?.note?.text) return;
    void this.edit({ kind: 'note', row, col, text, author });
  }

  /** A cell's top right corner, in window pixels (where a note's card goes). */
  private noteCorner(row: number, col: number): { x: number; y: number } | null {
    const g = this.geometry;
    const center = this.pointOf(row, col);
    if (!g || !center) return null;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const canvas = this.el.getBoundingClientRect();
    return { x: canvas.left + center.x + ((g.x(col + 1) - g.x(col)) / 2) * scale, y: canvas.top + center.y - ((g.y(row + 1) - g.y(row)) / 2) * scale };
  }

  // --- Pictures and shapes (drawings.ts, drawingLayer.ts) ---

  /** Draws and edits the sheet's pictures and shapes; made when a sheet first has some, or one is added. */
  private drawingLayer: DrawingLayer | null = null;

  /** The drawing code (drawingLayer.ts and the shared DrawingML it uses), loaded with the layer. */
  private drawingKit: typeof import('./drawingLayer.ts') | null = null;
  private layerLoading: Promise<DrawingLayer> | null = null;

  /** The layer, its code fetched the first time a sheet has drawings or one is added. */
  private loadLayer(): Promise<DrawingLayer> {
    return (this.layerLoading ??= import('./drawingLayer.ts').then((kit) => {
      this.drawingKit = kit;
      return this.makeLayer(kit);
    }));
  }

  private makeLayer(kit: typeof import('./drawingLayer.ts')): DrawingLayer {
    this.drawingLayer ??= new kit.DrawingLayer({
      host: this.el,
      fontBase: this.deps.fontBase,
      ask: <T>(m: { t: 'drawings'; sheet: number } | { t: 'media'; part: string }) =>
        this.ask({ ...m, id: this.id() } as ToWorker & {
          id: number;
        }) as Promise<T & FromWorker>,
      edit: async (op) => {
        const changed = await this.edit(op);
        return !!changed && !changed.message;
      },
      version: (sheet) => this.book?.sheets[sheet]?.drawings?.version ?? 0,
      render: () => this.deps.render(),
      readOnly: () => this.readOnly,
      input: this.input,
      undo: () => void this.undo(),
      redo: () => void this.redo(),
      state: () => this.onState?.(),
    });
    return this.drawingLayer;
  }

  /** The active cell's top left corner on the canvas (CSS px): where a new shape goes, and where a menu for it opens. */
  private activeCorner(): { x: number; y: number } {
    const g = this.geometry;
    const center = this.pointOf(this.active.row, this.active.col);
    const box = this.el.getBoundingClientRect();
    if (!g || !center) return { x: box.left + 60, y: box.top + 80 };
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const { row, col } = this.active;
    return {
      x: box.left + center.x - ((g.x(col + 1) - g.x(col)) / 2) * scale,
      y: box.top + center.y - ((g.y(row + 1) - g.y(row)) / 2) * scale,
    };
  }

  /** Insert › Shapes or Text Box: a new shape at the active cell, picked; a text box takes the typing at once. */
  private async insertShape(preset: string, name = ''): Promise<void> {
    if (this.readOnly) return;
    if (this.editing) this.commitEdit(true);
    const layer = await this.loadLayer();
    const kit = this.drawingKit!;
    await layer.ready();
    layer.place(this.sheetIndex, this.renderer.regions, this.offsetTop, this.deps.camera.zoom * CSS_PX_PER_POINT);
    const textBox = preset === 'textBox';
    // Page pixels (96 an inch): a text box one line tall, a line flat, a shape square.
    const w = textBox ? 192 : 120;
    const h = textBox ? 28 : kit.isLinePreset(preset) ? 0 : 120;
    const box = this.el.getBoundingClientRect();
    const at = this.activeCorner();
    const frame = layer.frameAt(at.x - box.left + w / 2 + 4, at.y - box.top + h / 2 + 4, w, h);
    const element = kit.newShape(layer.tree, textBox ? 'rect' : preset, frame, textBox ? t('slides.textBoxName') : name, textBox, 'xdr');
    // A sheet's text is 11 points, as Excel's shapes and text boxes start.
    for (const p of element.children.flatMap((c) => (typeof c !== 'string' && /:txBody$/.test(c.name) ? c.children : []))) {
      if (typeof p === 'string' || p.name !== 'a:p') continue;
      for (const r of p.children) if (typeof r !== 'string' && r.name === 'a:endParaRPr') r.attrs.sz = '1100';
    }
    layer.add(element, {});
    // The keyboard comes back to the sheet, whose typing goes into the text box.
    this.focus();
    if (textBox && layer.page) layer.editor.editText(layer.page, element, element, 'end');
    announce(t('slides.inserted'));
    this.onState?.();
  }

  /** Insert › Picture: a picture file picked, put at the active cell at its own size (at most a little smaller than the view). */
  private async insertPicture(): Promise<void> {
    if (this.readOnly || !this.deps.pickImage) return;
    const file = await this.deps.pickImage();
    if (!file) return this.focus();
    let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
    const layer = await this.loadLayer();
    const kit = this.drawingKit!;
    let bitmap: ImageBitmap;
    let ext: string;
    try {
      // Kept as a kind Excel shows: another (HEIC, BMP) is made a PNG.
      const kind = sniffImage(bytes)?.type;
      if (kind !== 'png' && kind !== 'jpeg' && kind !== 'gif' && kind !== 'webp') bytes = (await kit.toPng(file.name, bytes)).bytes;
      ext = sniffImage(bytes)?.type === 'jpeg' ? 'jpeg' : (sniffImage(bytes)?.type ?? 'png');
      bitmap = await kit.decodeImage(bytes);
    } catch {
      this.deps.notify(t('slides.pictureUnreadable'));
      return;
    }
    if (this.editing) this.commitEdit(true);
    await layer.ready();
    layer.place(this.sheetIndex, this.renderer.regions, this.offsetTop, this.deps.camera.zoom * CSS_PX_PER_POINT);
    const { camera } = this.deps;
    const fit = Math.min(1, ((camera.width / camera.dpr) * 0.6) / bitmap.width, ((camera.height / camera.dpr) * 0.6) / bitmap.height);
    const w = bitmap.width * fit;
    const h = bitmap.height * fit;
    const box = this.el.getBoundingClientRect();
    const at = this.activeCorner();
    const frame = layer.frameAt(at.x - box.left + w / 2 + 4, at.y - box.top + h / 2 + 4, w, h);
    // Named for the picture until it is saved, when it becomes the workbook's own image part.
    // The time and a count: two pictures added in the same millisecond still get names of their own.
    const name = `media:${Date.now().toString(36)}-${++mediaCount}.${ext}`;
    const element = kit.newPicture(kit.nextShapeId(layer.tree), 'rId1', frame, file.name.replace(/\.[^.]*$/, ''), '', 'xdr');
    layer.addImage(name, bitmap);
    layer.add(element, { rId1: { type: IMAGE_REL, target: name, external: false } }, [{ name, bytes: bytes.slice().buffer }]);
    this.focus();
    announce(t('slides.inserted'));
    this.onState?.();
  }

  /** The menu of the picked pictures and shapes: delete, their fill and outline, and their order. */
  private drawingItems(): PopupItem[] {
    const layer = this.drawingLayer;
    if (!layer || this.readOnly) return [];
    return [{ label: t('slides.op.deleteShape'), run: () => layer.deleteSelection() }, 'separator', ...layer.editor.colorMenus(), 'separator', { label: t('slides.op.bringToFront'), run: () => layer.reorder(true) }, { label: t('slides.op.sendToBack'), run: () => layer.reorder(false) }];
  }

  /** Back to the cells: the shape's text left, no shape picked. */
  private leaveDrawings(): void {
    const layer = this.drawingLayer;
    if (!layer) return;
    if (layer.editor.text) layer.editor.leaveText();
    if (layer.editor.selected.length) layer.editor.selected = [];
    layer.flush();
    this.onState?.();
    this.deps.render();
  }

  // --- Functions (functionDialog.ts, formulaHint.ts) ---

  /** The hint under a formula being typed (made when first needed). */
  private formulaHint: FormulaHint | null = null;

  /** Shows the hint for the function the caret is in, under the cell editor or the formula bar; hides it otherwise. */
  private updateHint(): void {
    const editor = document.activeElement === this.formulaInput ? this.formulaInput : this.cellEditor;
    if (!this.editing || !editor.value.startsWith('=') || (editor === this.cellEditor && editor.hidden)) {
      this.formulaHint?.hide();
      return;
    }
    // Under the cell being edited, or under the formula bar when that cell is out of view (or the caret is there).
    const cell = editor.getBoundingClientRect();
    const canvas = this.el.getBoundingClientRect();
    const box = editor === this.cellEditor && cell.bottom > canvas.top + this.offsetTop && cell.top < canvas.bottom ? cell : this.formulaInput.getBoundingClientRect();
    this.formulaHint ??= new FormulaHint(() => this.deps.locale());
    this.formulaHint.update(editor.value, editor.selectionStart ?? editor.value.length, { left: box.left, top: box.bottom });
  }

  /**
   * Insert › Function (⇧F3): the chosen function is typed where the caret is in a formula being edited, or starts a new
   * formula in the active cell.
   */
  private async insertFunction(): Promise<void> {
    if (this.readOnly) return;
    const editor = document.activeElement === this.formulaInput ? this.formulaInput : this.cellEditor;
    const inFormula = !!this.editing && editor.value.startsWith('=');
    const at = {
      start: editor.selectionStart ?? editor.value.length,
      end: editor.selectionEnd ?? editor.value.length,
    };
    const cell = { ...this.active };
    const sheet = this.sheetIndex;
    this.formulaHint?.hide();
    const name = await askFunction(this.deps.locale());
    if (!name || sheet !== this.sheetIndex || cell.row !== this.active.row || cell.col !== this.active.col) {
      this.focus();
      return;
    }
    if (inFormula && this.editing) {
      editor.focus();
      editor.setRangeText(`${name}(`, at.start, at.end, 'end');
      (editor === this.cellEditor ? this.formulaInput : this.cellEditor).value = editor.value;
      this.placeEditor();
      this.updateHint();
      return;
    }
    this.insert(`=${name}(`);
    this.updateHint();
  }

  // --- Hyperlinks (links.ts) ---

  /** The link on a cell (the last one over it wins, as in Excel). */
  private linkOn(row: number, col: number): { ref: CellRange; address: string; tooltip?: string } | undefined {
    const links = this.info?.links;
    if (!links) return undefined;
    for (let i = links.length - 1; i >= 0; i--) {
      const r = links[i].ref;
      if (row >= r.r0 && row <= r.r1 && col >= r.c0 && col <= r.c1) return links[i];
    }
    return undefined;
  }

  /** Where a cell's `=HYPERLINK()` formula goes (its address, or the text of the cell it names), or null. */
  private async formulaLink(row: number, col: number, input?: string): Promise<string | null> {
    const sheet = this.sheetIndex;
    const text =
      input ??
      (
        await this.ask<Extract<FromWorker, { t: 'cell' }>>({
          t: 'cell',
          id: this.id(),
          sheet,
          row,
          col,
        }).catch(() => null)
      )?.content.input;
    const arg = text ? hyperlinkArgument(text) : null;
    if (!arg) return null;
    if ('address' in arg) return arg.address;
    const at = parseCell(arg.cell);
    if (!at) return null;
    const held = await this.ask<Extract<FromWorker, { t: 'cell' }>>({
      t: 'cell',
      id: this.id(),
      sheet,
      row: at.row,
      col: at.col,
    }).catch(() => null);
    return held?.content.display.trim() || null;
  }

  /** A cell's bottom left corner, in window pixels (where the link form goes). */
  private cellBottomLeft(row: number, col: number): { clientX: number; clientY: number } | null {
    const g = this.geometry;
    const center = this.pointOf(row, col);
    if (!g || !center) return null;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const canvas = this.el.getBoundingClientRect();
    return {
      clientX: canvas.left + center.x - ((g.x(col + 1) - g.x(col)) / 2) * scale,
      clientY: canvas.top + center.y + ((g.y(row + 1) - g.y(row)) / 2) * scale,
    };
  }

  /** Insert › Hyperlink (Ctrl+K): the link form under the active cell, for its link, or a new one on the selected cells. */
  editLink(): void {
    const links = this.deps.links;
    if (this.readOnly || !this.info || !links) return;
    if (this.editing) this.commitEdit(true);
    const { row, col } = this.active;
    const existing = this.linkOn(row, col);
    const range = existing?.ref ?? { ...this.selection };
    const at = this.cellBottomLeft(range.r1, range.c0) ?? this.cellBottomLeft(row, col);
    if (!at) return;
    const display = this.content.display;
    const sheet = this.sheetIndex;
    void (existing ? Promise.resolve(existing.address) : this.formulaLink(row, col, this.content.input))
      .then((url) => links.edit({ url: url ?? '', text: display, existing: !!url }, at))
      .then((choice) => {
        this.afterCard();
        if (choice !== undefined && sheet === this.sheetIndex) this.applyLink(range, choice, display, existing?.tooltip);
      });
  }

  /** The link form's answer for `range`: a link (its first cell showing `choice.text` if that changed), or none. */
  private applyLink(range: CellRange, choice: LinkChoice | null, display: string, tooltip?: string): void {
    if (!choice) {
      void this.edit({ kind: 'link', range, link: null });
      return;
    }
    // The cell keeps what it shows unless other text was typed; an empty cell shows the address, as in Excel.
    const text = choice.text.trim() ? (choice.text === display ? undefined : choice.text) : display ? undefined : choice.url;
    void this.edit({
      kind: 'link',
      range,
      link: { ...linkFromAddress(choice.url), ...(tooltip && { tooltip }) },
      ...(text !== undefined && { text }),
    });
  }

  /** Opens a link: a place in the workbook (`#Sheet2!A1`) is gone to here; anything else the app opens. */
  followCellLink(address: string): void {
    if (address.startsWith('#')) this.goTo(address.slice(1));
    else this.deps.links?.open(address);
  }

  /** The pointer rests on a linked cell: the link form shows under it after a moment; leaving it hides the form. */
  private hoverLink(cell: { row: number; col: number } | null): void {
    const link = cell ? this.linkOn(cell.row, cell.col) : undefined;
    const key = link ? `${this.sheetIndex}:${rangeName(link.ref)}:${link.address}` : cell ? `${this.sheetIndex}:${cell.row}:${cell.col}:formula` : '';
    if (key === this.linkHover) return;
    this.linkHover = key;
    const links = this.deps.links;
    if (!links) return;
    if (!link) {
      links.leave();
      // A `=HYPERLINK()` cell: its card once its formula has come.
      return this.hoverFormulaLink(cell, key);
    }
    const at = this.cellBottomLeft(link.ref.r1, link.ref.c0);
    if (!at) return;
    const { ref } = link;
    void this.ask<Extract<FromWorker, { t: 'cell' }>>({
      t: 'cell',
      id: this.id(),
      sheet: this.sheetIndex,
      row: ref.r0,
      col: ref.c0,
    })
      .catch(() => null)
      .then((reply) => {
        if (this.linkHover !== key) return;
        const display = reply?.content.display ?? '';
        links.show({
          url: link.address,
          text: display,
          ...at,
          apply: (choice) => this.applyLink(ref, choice, display, link.tooltip),
        });
      });
  }

  /** The pointer rests on a cell with no link of its own: if its formula is `=HYPERLINK()`, the link form shows its address. */
  private hoverFormulaLink(cell: { row: number; col: number } | null, key: string): void {
    if (!cell) return;
    // After a moment on the cell, as a note's card: not a question to the worker for every cell the pointer crosses.
    window.setTimeout(() => {
      if (this.linkHover === key)
        void this.formulaLink(cell.row, cell.col).then((url) => {
          if (!url || this.linkHover !== key) return;
          const at = this.cellBottomLeft(cell.row, cell.col);
          if (!at) return;
          const range = {
            r0: cell.row,
            c0: cell.col,
            r1: cell.row,
            c1: cell.col,
          };
          void this.ask<Extract<FromWorker, { t: 'cell' }>>({
            t: 'cell',
            id: this.id(),
            sheet: this.sheetIndex,
            row: cell.row,
            col: cell.col,
          }).then((reply) => {
            if (this.linkHover !== key) return;
            this.deps.links?.show({
              url,
              text: reply.content.display,
              ...at,
              apply: (choice) => this.applyLink(range, choice, reply.content.display),
            });
          });
        });
    }, 300);
  }

  /** The pointer rests on a cell: its note, if it has one, shows after a moment; leaving the cell hides it. */
  private hoverNote(cell: { row: number; col: number } | null): void {
    const key = cell ? `${this.sheetIndex}:${cell.row}:${cell.col}` : '';
    if (key === this.noteHover) return;
    this.noteHover = key;
    window.clearTimeout(this.noteTimer);
    this.noteCard?.hide();
    if (!cell || !this.info?.notes?.some(([r, c]) => r === cell.row && c === cell.col)) return;
    this.noteTimer = window.setTimeout(async () => {
      const reply = await this.ask<Extract<FromWorker, { t: 'note' }>>({ t: 'note', id: this.id(), sheet: this.sheetIndex, row: cell.row, col: cell.col }).catch(() => null);
      const at = this.noteCorner(cell.row, cell.col);
      if (!reply?.note || this.noteHover !== key || !at || this.noteEditor?.shown) return;
      this.noteCard ??= new NoteCard();
      this.noteCard.show(reply.note.author, reply.note.text, at.x, at.y);
    }, 300);
  }

  /** Whether a point (CSS pixels on the canvas) is on the active cell's list arrow. */
  private onChoicesButton(x: number, y: number): boolean {
    const g = this.geometry;
    if (!g || !this.content.list || this.editing) return false;
    const { row, col } = this.active;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const drawn = choicesButton(g, row, col, 1 / scale);
    const center = this.pointOf(row, col);
    if (!drawn || !center) return false;
    const box = dropTarget(drawn, 1 / scale);
    const mx = (g.x(col) + g.x(col + 1)) / 2;
    const my = (g.y(row) + g.y(row + 1)) / 2;
    return x >= center.x + (box.x0 - mx) * scale && x <= center.x + (box.x1 - mx) * scale && y >= center.y + (box.y0 - my) * scale && y <= center.y + (box.y1 - my) * scale;
  }

  /** The active cell's list validation: its choices in a menu under the cell; picking one types it. */
  private async showChoices(): Promise<void> {
    if (this.readOnly) return;
    const at = { ...this.active };
    const reply = await this.ask<Extract<FromWorker, { t: 'choices' }>>({ t: 'choices', id: this.id(), sheet: this.sheetIndex, row: at.row, col: at.col }).catch(() => null);
    if (!reply?.items.length) return;
    const point = this.pointOf(at.row, at.col);
    const g = this.geometry;
    if (!point || !g) return;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const canvas = this.el.getBoundingClientRect();
    const x = canvas.left + point.x - ((g.x(at.col + 1) - g.x(at.col)) / 2) * scale;
    const y = canvas.top + point.y + ((g.y(at.row + 1) - g.y(at.row)) / 2) * scale;
    showPopupMenu(
      reply.items.map((item) => ({ label: item, run: () => void this.edit({ kind: 'input', range: { r0: at.row, c0: at.col, r1: at.row, c1: at.col }, text: item }) })),
      x,
      y,
      t('sheet.choices'),
      () => this.focus(),
    );
  }

  /** Whether a point (CSS pixels) is on the fill handle at the selection's corner. */
  private onFillHandle(x: number, y: number): boolean {
    const g = this.geometry;
    if (!g || this.ranges.length !== 1) return false;
    const s = this.selection;
    const corner = this.pointOf(s.r1, s.c1);
    if (!corner) return false;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const cx = corner.x + ((g.x(s.c1 + 1) - g.x(s.c1)) / 2) * scale;
    const cy = corner.y + ((g.y(s.r1 + 1) - g.y(s.r1)) / 2) * scale;
    return Math.abs(x - cx) <= FILL_HANDLE && Math.abs(y - cy) <= FILL_HANDLE;
  }

  /** The pointer's shape over a point: a resize arrow over a header's edge. */
  cursorAt(x: number, y: number): string {
    const layer = this.drawingLayer;
    if (layer?.page && layer.onDrawing(x, y)) return layer.editor.cursorAt(layer.page, layer.toPage(x, y));
    const hit = this.hit(x, y);
    this.hoverNote(hit?.kind === 'cell' ? hit : null);
    this.hoverLink(hit?.kind === 'cell' && !this.dragState ? hit : null);
    if (hit?.edge?.col !== undefined) return 'col-resize';
    if (hit?.edge?.row !== undefined) return 'row-resize';
    if (hit?.kind === 'cell' && this.onFillHandle(x, y)) return 'crosshair';
    // Over a picked chart's corner, the way it resizes; over a chart, a move.
    const handle = hit?.kind === 'cell' && !this.readOnly ? this.chartHandleAt(x, y) : null;
    if (handle !== null) return handle === 0 || handle === 3 ? 'nwse-resize' : 'nesw-resize';
    if (hit?.kind === 'cell' && this.chartAt(x, y) !== null) return this.readOnly ? 'default' : 'move';
    if (hit?.kind === 'cell') return 'cell';
    return 'default';
  }

  /** A right click: the cells' menu. */
  contextMenu(clientX: number, clientY: number, x: number, y: number): void {
    const hit = this.hit(x, y);
    if (!hit) return;
    // A picture or shape: its own menu (it is picked first).
    const layer = this.drawingLayer;
    if (layer?.page && hit.kind === 'cell' && !layer.editor.text && layer.onDrawing(x, y)) {
      const view = layer.editor.shapeAt(layer.page, layer.toPage(x, y));
      if (view && !layer.editor.selected.includes(view.top.element)) layer.editor.selected = [view.top.element];
      this.pickChart(null);
      this.deps.render();
      return this.menu(clientX, clientY, this.drawingItems());
    }
    const chart = hit.kind === 'cell' && !this.readOnly ? this.chartAt(x, y) : null;
    this.pickChart(chart);
    if (chart !== null) return this.menu(clientX, clientY, this.chartItems(chart));
    // In a pivot: its own commands first.
    const pivot = hit.kind === 'cell' && !this.readOnly ? this.pivotAt(hit.row, hit.col) : null;
    if (pivot !== null) {
      this.select(hit.row, hit.col);
      return this.menu(clientX, clientY, [...this.pivotItems(pivot), 'separator', ...this.cellItems(hit.kind)]);
    }
    const sel = this.selection;
    const inside = hit.row >= sel.r0 && hit.row <= sel.r1 && hit.col >= sel.c0 && hit.col <= sel.c1;
    if (!inside && hit.kind === 'cell') this.select(hit.row, hit.col);
    // A column's or row's header picks that whole column or row first, unless it is already among those picked, so what
    // its menu does (a number format, Insert, Hide) is done to it.
    const g = this.geometry;
    if (hit.kind === 'columnHeader' && hit.edge?.col === undefined && !(sel.r0 === 0 && sel.r1 === MAX_ROWS - 1 && hit.col >= sel.c0 && hit.col <= sel.c1)) {
      this.anchor = { row: 0, col: hit.col };
      this.active = { row: g?.frozenRows ? 0 : Math.round(this.deps.camera.y / (g?.rows.default ?? 1)), col: hit.col };
      this.ranges = [{ r0: 0, c0: hit.col, r1: MAX_ROWS - 1, c1: hit.col }];
    } else if (hit.kind === 'rowHeader' && hit.edge?.row === undefined && !(sel.c0 === 0 && sel.c1 === MAX_COLUMNS - 1 && hit.row >= sel.r0 && hit.row <= sel.r1)) {
      this.anchor = { row: hit.row, col: 0 };
      this.active = { row: hit.row, col: 0 };
      this.ranges = [{ r0: hit.row, c0: 0, r1: hit.row, c1: MAX_COLUMNS - 1 }];
    }
    if (hit.kind !== 'cell' && this.selection !== sel) {
      void this.loadContent();
      this.onState?.();
      this.deps.render();
    }
    if (hit.kind !== 'cell' || this.readOnly || !this.worker) return this.menu(clientX, clientY, this.cellItems(hit.kind));
    // On a live range: Stop Updating too (docs/live-blocks.md §9), asked of the worker, which knows the ranges.
    const at = { row: hit.row, col: hit.col };
    void this.ask<Extract<FromWorker, { t: 'liveAt' }>>({ t: 'liveAt', id: this.id(), sheet: this.sheetIndex, ...at }).then(
      ({ source }) => {
        const items = this.cellItems(hit.kind);
        if (source) items.push({ label: t('live.field.unlink'), run: () => void this.edit({ kind: 'stopLive', ...at }) });
        this.menu(clientX, clientY, items);
      },
      () => this.menu(clientX, clientY, this.cellItems(hit.kind)),
    );
  }

  private menu(x: number, y: number, items: PopupItem[]): void {
    showPopupMenu(items, x, y, t('sheet.tabs'), () => this.focus());
  }

  private cellItems(kind: Hit['kind']): PopupItem[] {
    const op = (o: SheetOp): PopupItem => ({ label: t(`sheet.op.${o}` as MessageKey), run: () => this.sheetOp(o) });
    const clipboard: PopupItem[] = [
      { label: t('sheet.cut'), run: () => void this.copy(true) },
      { label: t('sheet.copy'), run: () => void this.copy(false) },
      { label: t('sheet.paste'), run: () => void this.paste() },
    ];
    // How the cells look: Format Cells, and the number formats (Format › Number Format's, in its order).
    const numbers: PopupItem = { label: t('sheet.numberFormat'), items: NUMBER_FORMAT_GROUPS.flatMap((group, i): PopupItem[] => [...(i ? ['separator' as const] : []), ...group.map(op)]) };
    const looks: PopupItem[] = this.readOnly ? [] : ['separator', op('formatCells'), numbers];
    if (kind === 'columnHeader') return [...clipboard, 'separator', op('insertColumnsLeft'), op('deleteColumns'), op('clearContents'), ...looks, 'separator', op('hideColumns'), op('unhideColumns')];
    if (kind === 'rowHeader') return [...clipboard, 'separator', op('insertRowsAbove'), op('deleteRows'), op('clearContents'), ...looks, 'separator', op('hideRows'), op('unhideRows')];
    return [...clipboard, 'separator', op('insertRowsAbove'), op('insertColumnsLeft'), op('deleteRows'), op('deleteColumns'), 'separator', op('clearContents'), op('clearFormats'), ...looks, 'separator', op('merge'), op('unmerge')];
  }

  private tabItems(): PopupItem[] {
    const op = (o: SheetOp): PopupItem => ({ label: t(`sheet.op.${o}` as MessageKey), run: () => this.sheetOp(o) });
    return [op('addSheet'), op('renameSheet'), op('deleteSheet')];
  }

  // --- Clipboard ---

  async copy(cut = false): Promise<void> {
    if (!this.worker) return;
    const range = this.selection;
    const sheet = this.sheetIndex;
    const { changes } = this;
    try {
      const reply = await this.ask<Extract<FromWorker, { t: 'copy' }>>({ t: 'copy', id: this.id(), sheet, range });
      await writeClipboard(reply.text, reply.html);
      this.pastedCut = null;
      this.copied = changes === this.changes ? range : null;
      this.copiedFrom = { sheet, text: reply.text };
      this.isCut = cut && !this.readOnly;
      // On screen the dashed edge says so; the cells' contents, as they are read, have not changed.
      if (this.isCut && this.copied && screenReaderOn()) announce(t('a11y.sheet.cut'));
      this.deps.render();
    } catch (e) {
      this.deps.notify(messageFor((e as Error).message));
    }
  }

  /**
   * Edit › Copy as Live Link (docs/live-blocks.md): the selection as a block that stays up to date. `name` is the workbook's (its
   * title in links). The clipboard holds the cells as copied, inside an element naming their source, so a document pastes a live
   * block, and `![[name#address]]` as text, which Markdown reads as one too.
   */
  async copyLiveLink(name: string): Promise<void> {
    if (!this.worker) return;
    if (this.chart !== null) return this.copyChartLiveLink(name, this.chart);
    const range = this.selection;
    try {
      const [copied, where] = await Promise.all([
        this.ask<Extract<FromWorker, { t: 'copy' }>>({ t: 'copy', id: this.id(), sheet: this.sheetIndex, range }),
        this.ask<Extract<FromWorker, { t: 'liveAddress' }>>({ t: 'liveAddress', id: this.id(), sheet: this.sheetIndex, range }),
      ]);
      const source = `${name}#${where.address}`;
      const attr = source.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      const single = range.r0 === range.r1 && range.c0 === range.c1;
      const shown = copied.text.replace(/\r?\n$/, '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const html = single ? `<span data-golem-live="${attr}">${shown}</span>` : `<div data-golem-live="${attr}">${copied.html}</div>`;
      await writeClipboard(`![[${source}]]`, html);
    } catch (e) {
      this.deps.notify(messageFor((e as Error).message));
    }
  }

  /** The selected chart as a live block's source: by its title, or by its number on its sheet (live/chartSource.ts). */
  private async copyChartLiveLink(name: string, index: number): Promise<void> {
    const scene = this.chartScenes()[index];
    if (!scene) return;
    const sheet = this.book?.sheets[this.sheetIndex]?.name ?? '';
    const quoted = /^[A-Za-z_][A-Za-z0-9_.]*$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`;
    const source = `${name}#chart:${scene.title?.trim() || `${quoted}!Chart ${index + 1}`}`;
    const attr = source.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    // Filled in where it is pasted: the document draws the chart when it updates the block.
    await writeClipboard(`![[${source}]]`, `<div data-golem-live="${attr}"><p></p></div>`);
  }

  async paste(): Promise<void> {
    try {
      const items = await navigator.clipboard.read();
      let text = '';
      let html = '';
      for (const item of items) {
        if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
        if (item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
      }
      await this.pasteClip(text, html);
    } catch {
      try {
        await this.pasteClip(await navigator.clipboard.readText(), '');
      } catch (e) {
        this.deps.notify((e as Error).message);
      }
    }
  }

  private async pasteClip(text: string, html: string): Promise<void> {
    if (this.readOnly) return;
    // Cells copied here (the clipboard still holds their text): pasted with their formulas and looks.
    if (this.copied && this.copiedFrom && text === this.copiedFrom.text) return this.isCut ? this.pasteCut() : this.pasteSpecial('all', false);
    const pasted = this.pastedCut;
    if (pasted && text === pasted.text && pasted.sheet === this.sheetIndex && pasted.row === this.active.row && pasted.col === this.active.col) return;
    // A live link (Copy as Live Link, or a plain embed only a live block can show): a live range at the active cell.
    const source = clipboardLiveLink(text, html);
    if (source) {
      const by = await this.deps.blockBy?.();
      const changed = await this.edit({ kind: 'addLive', row: this.active.row, col: this.active.col, source, ...(by && { by }) });
      // Refused (the cell is in another live range, which says why): nothing to fill.
      if (changed?.ranges.length) this.deps.liveAdded?.(source);
      return;
    }
    let rows: string[][] = [];
    if (html.includes('<table')) {
      const table = new DOMParser().parseFromString(html, 'text/html').querySelector('table');
      if (table) rows = [...table.rows].map((r) => [...r.cells].flatMap((c) => [(c.textContent ?? '').trim(), ...Array<string>(Math.max(0, c.colSpan - 1)).fill('')]));
    }
    if (!rows.length) rows = parseTabbed(text);
    if (!rows.length) return;
    await this.edit({ kind: 'paste', at: { ...this.active }, rows });
    this.copied = null;
  }

  /** Pastes the cells cut in this workbook: they move here. */
  private async pasteCut(): Promise<void> {
    const source = this.copied!;
    const { sheet: from, text } = this.copiedFrom!;
    const at = { ...this.active };
    // Used up at once, not when the worker answers: a second Paste right behind would move the emptied cells over these.
    this.copied = null;
    this.deps.render();
    // Back where they were cut: nothing moves.
    if (from === this.sheetIndex && at.row === source.r0 && at.col === source.c0) return;
    this.pastedCut = { sheet: this.sheetIndex, ...at, text };
    const { changes } = this;
    const changed = await this.edit({ kind: 'moveCells', from, source, at });
    if (changed?.ranges.length) return;
    // Refused (a protected sheet, a table in the way): still cut, to be pasted elsewhere.
    this.pastedCut = null;
    if (this.changes === changes && !this.copied) this.copied = source;
    this.deps.render();
  }

  /**
   * Pastes the cells copied in this workbook, or only some of what they hold. Cut cells are pasted as copied ones and stay
   * where they are: only a plain Paste moves them.
   */
  private async pasteSpecial(what: PasteWhat, transpose: boolean): Promise<void> {
    if (this.readOnly) return;
    if (!this.copied || !this.copiedFrom) {
      // Nothing copied here: values from the clipboard, as typed.
      if (what === 'values' || what === 'all') await this.paste();
      return;
    }
    await this.edit({ kind: 'pasteCells', from: this.copiedFrom.sheet, source: this.copied, at: { ...this.active }, what, transpose });
  }

  // --- Sheets ---

  private showTabs(): void {
    const book = this.book;
    if (!book) return;
    // The keyboard stays on the tabs when it was there (the arrow keys switch sheets): on the new sheet's tab.
    const hadFocus = this.tabList.contains(document.activeElement);
    this.tabList.replaceChildren(
      ...book.sheets.map((sheet, i) => {
        if (sheet.state !== 'visible') return '';
        const tab = h('button', { class: 'wm-sheet-tab', text: sheet.name, attrs: { type: 'button', role: 'tab', 'aria-selected': String(i === this.sheetIndex), tabindex: i === this.sheetIndex ? '0' : '-1', 'data-sheet': String(i) } });
        tab.addEventListener('click', () => {
          this.switchSheet(i);
          this.focus();
        });
        tab.addEventListener('dblclick', () => this.renameInPlace(i, tab));
        return tab;
      }),
    );
    if (hadFocus) this.selectedTab()?.focus();
  }

  private selectedTab(): HTMLElement | null {
    return this.tabList.querySelector<HTMLElement>(`[data-sheet="${this.sheetIndex}"]`);
  }

  /** Keys on the sheet tabs (a tab list): Left and Right (Home, End) switch sheets, F2 renames, Escape goes back to the cells. */
  private tabKey(e: KeyboardEvent): void {
    const tab = (e.target as HTMLElement).closest<HTMLElement>('[data-sheet]');
    if (!tab || e.ctrlKey || e.metaKey || e.altKey) return;
    const tabs = [...this.tabList.querySelectorAll<HTMLElement>('[data-sheet]')];
    const at = tabs.indexOf(tab);
    const go = (i: number) => this.switchSheet(Number(tabs[(i + tabs.length) % tabs.length].dataset.sheet));
    switch (e.key) {
      case 'ArrowRight':
        go(at + 1);
        break;
      case 'ArrowLeft':
        go(at - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(tabs.length - 1);
        break;
      case 'F2':
        this.renameInPlace(Number(tab.dataset.sheet), tab);
        break;
      case 'Escape':
        this.focus();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  private showStatus(): void {
    this.status.textContent = this.progress ?? '';
  }

  switchSheet(index: number): void {
    if (!this.book || index === this.sheetIndex || !this.book.sheets[index]) return;
    this.commitEdit(true);
    this.chart = null;
    this.sheetIndex = index;
    void this.edit({ kind: 'activeSheet', sheet: index });
    this.useSheet(true);
    this.showTabs();
  }

  private renameInPlace(index: number, tab: HTMLElement): void {
    if (this.readOnly) return;
    const field = h('input', { class: 'wm-input wm-sheet-rename', attrs: { type: 'text', value: this.book!.sheets[index].name, 'aria-label': t('sheet.op.renameSheet') } });
    tab.replaceWith(field);
    field.focus();
    field.select();
    let finished = false;
    const done = (keep: boolean) => {
      // Taking the field away blurs it, which would end it a second time.
      if (finished) return;
      finished = true;
      field.remove();
      if (keep && field.value !== this.book?.sheets[index]?.name) void this.edit({ kind: 'renameSheet', sheet: index, name: field.value });
      this.showTabs();
      this.focus();
    };
    field.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') done(true);
      else if (e.key === 'Escape') done(false);
    });
    field.addEventListener('blur', () => done(true), { once: true });
  }

  /** Changes how the selected cells look. */
  private format(change: StyleChange): void {
    if (this.readOnly) return;
    void this.edit({ kind: 'format', ranges: this.ranges, change });
  }

  /** Turns on formats of the selected cells, or off when the active cell has them: the worker looks, in turn with the other
   * edits, as `content` may be the last cell's still, or from before the last press. */
  private toggleFormat(change: StyleChange): void {
    if (this.readOnly) return;
    void this.edit({ kind: 'format', ranges: this.ranges, change, toggle: { ...this.active } });
  }

  /** Format › Format Cells (⌘1): the selected cells' number format, picked in a dialog. */
  private async formatCells(): Promise<void> {
    if (this.readOnly || this.chart !== null) return;
    if (this.freshInput() === null) await this.loadContent();
    const content = this.content;
    const sample = content.number !== undefined ? { number: content.number } : content.display ? { text: content.display } : null;
    const code = await askNumberFormat(content.look?.numFmt ?? 'General', sample);
    this.focus();
    if (code !== null) this.format({ numFmt: code });
  }

  /** How the active cell looks, as the toolbar shows a selection's formatting. */
  formatState(): FormatState {
    const layer = this.drawingLayer;
    if (layer?.page && (layer.editor.text || layer.editor.selected.length)) return layer.editor.formatState();
    const look = this.content.look;
    if (!look) return {};
    const hex = (n: number | null) => (n === null ? null : '#' + n.toString(16).padStart(6, '0').toUpperCase());
    const align = look.horizontal === 'left' || look.horizontal === 'center' || look.horizontal === 'right' || look.horizontal === 'justify' ? look.horizontal : undefined;
    return { marks: { bold: look.bold, italic: look.italic, underline: look.underline, strikethrough: look.strike }, font: look.font, size: look.size, align, color: hex(look.color), highlight: hex(look.fill) };
  }

  /** The app's formatting commands (Format menu, Formatting toolbar), applied to the selected cells. False for one cells don't have. */
  formatAction(action: Action): boolean {
    // Formatting the text of a shape, or the picked shapes' text.
    const layer = this.drawingLayer;
    if (layer?.page && (layer.editor.text || layer.editor.selected.length)) return layer.editor.formatAction(action);
    const color = (c: string | null) => (c === null ? null : parseInt(c.replace('#', ''), 16));
    switch (action.kind) {
      case 'toggleMark': {
        const key = action.mark === 'strikethrough' ? 'strike' : action.mark;
        if (key !== 'bold' && key !== 'italic' && key !== 'underline' && key !== 'strike') return false;
        this.toggleFormat({ [key]: true });
        return true;
      }
      case 'setFont':
        this.format({ font: action.family });
        return true;
      case 'setFontSize':
        this.format({ size: action.points });
        return true;
      case 'growFont':
      case 'shrinkFont':
        this.format({ grow: action.kind === 'growFont' ? 1 : -1 });
        return true;
      case 'setColor':
        this.format({ color: color(action.color) });
        return true;
      case 'setHighlight':
        this.format({ fill: color(action.color) });
        return true;
      case 'setAlignment':
        this.toggleFormat({ horizontal: action.align });
        return true;
      case 'clearFormatting':
        this.format({ clear: true });
        return true;
      default:
        return false;
    }
  }

  /** The Sheet menu's commands, and the context menus'. */
  sheetOp(op: SheetOp): void {
    const sel = this.selection;
    const rows = sel.r1 - sel.r0 + 1;
    const cols = sel.c1 - sel.c0 + 1;
    const book = this.book;
    if (!book) return;
    if (op in NUMBER_FORMATS) return this.format({ numFmt: NUMBER_FORMATS[op as keyof typeof NUMBER_FORMATS] });
    if (op in BORDER_OPS) return this.format({ border: BORDER_OPS[op as keyof typeof BORDER_OPS] });
    switch (op) {
      case 'pasteValues':
      case 'pasteFormulas':
      case 'pasteFormats':
      case 'pasteTranspose':
        void this.pasteSpecial(op === 'pasteValues' ? 'values' : op === 'pasteFormulas' ? 'formulas' : op === 'pasteFormats' ? 'formats' : 'all', op === 'pasteTranspose');
        return;
      case 'sortAscending':
      case 'sortDescending': {
        // One cell: the block around it; a selection: just it.
        const range = this.ranges.length === 1 ? sel : { r0: this.active.row, c0: this.active.col, r1: this.active.row, c1: this.active.col };
        void this.edit({ kind: 'sort', range, keys: [{ col: this.active.col, descending: op === 'sortDescending' }], header: null });
        return;
      }
      case 'groupRows':
      case 'ungroupRows':
        void this.edit({ kind: 'group', axis: 'row', from: sel.r0, to: Math.min(sel.r1, sel.r0 + 200000), by: op === 'groupRows' ? 1 : -1 });
        return;
      case 'groupColumns':
      case 'ungroupColumns':
        void this.edit({ kind: 'group', axis: 'col', from: sel.c0, to: sel.c1, by: op === 'groupColumns' ? 1 : -1 });
        return;
      case 'goalSeek':
        void this.goalSeek();
        break;
      case 'dataTable':
        void this.dataTable();
        break;
      case 'scenarioManager':
        void this.scenarioManager();
        break;
      case 'solver':
        void this.solver();
        break;
      case 'setPrintArea':
        void this.edit({ kind: 'printArea', range: this.selection });
        break;
      case 'clearPrintArea':
        void this.edit({ kind: 'printArea', range: null });
        break;
      case 'insertPageBreak':
      case 'removePageBreak':
      case 'resetPageBreaks':
        void this.edit({ kind: 'pageBreak', action: op === 'insertPageBreak' ? 'insert' : op === 'removePageBreak' ? 'remove' : 'reset', row: this.active.row, col: this.active.col });
        break;
      case 'protectSheet':
      case 'unprotectSheet':
        void this.protectSheet(op === 'protectSheet');
        return;
      case 'lockCells':
      case 'unlockCells':
        void this.edit({ kind: 'format', ranges: this.ranges, change: { locked: op === 'lockCells' } });
        return;
      case 'newNote':
        void this.editNote();
        return;
      case 'refreshPivots':
        void this.pivotEdit({ kind: 'refreshPivots' });
        return;
      case 'insertPivot':
        void this.insertPivot(this.ranges.length === 1 ? sel : { r0: this.active.row, c0: this.active.col, r1: this.active.row, c1: this.active.col });
        return;
      case 'pivotFields': {
        const index = this.pivotAt(this.active.row, this.active.col);
        if (index === null) return this.deps.notify(t('sheet.pivot.notIn'));
        void this.editPivotFields(index);
        return;
      }
      case 'sparklineLine':
      case 'sparklineColumn':
      case 'sparklineWinLoss':
        void this.edit({ kind: 'insertSparklines', sparkline: op === 'sparklineLine' ? 'line' : op === 'sparklineColumn' ? 'column' : 'stacked', range: sel });
        return;
      case 'clearSparklines':
        void this.edit({ kind: 'clearSparklines', range: sel });
        return;
      case 'chartColumn':
      case 'chartBar':
      case 'chartLine':
      case 'chartArea':
      case 'chartPie':
      case 'chartDoughnut':
      case 'chartScatter': {
        const chart = op.slice(5).toLowerCase() as NewChartKind;
        void this.edit({ kind: 'insertChart', chart, range: this.ranges.length === 1 ? sel : { r0: this.active.row, c0: this.active.col, r1: this.active.row, c1: this.active.col } }).then((changed) => {
          // The new chart is picked, as Excel picks it.
          if (changed && !changed.message && this.info?.charts) this.pickChart(this.info.charts - 1);
        });
        return;
      }
      case 'deleteNote':
        void this.edit({ kind: 'note', row: this.active.row, col: this.active.col, text: null, author: '' });
        return;
      case 'insertPicture':
        void this.insertPicture();
        return;
      case 'insertShape': {
        const at = this.activeCorner();
        void import('./drawingLayer.ts').then((kit) => showPopupMenu(kit.shapeMenuItems(kit.SHAPE_GROUPS, (c) => void this.insertShape(c.preset, kit.shapeName(c.id))), at.x, at.y, t('sheet.op.insertShape'), () => this.focus()));
        return;
      }
      case 'insertTextBox':
        void this.insertShape('textBox');
        return;
      case 'insertFunction':
        void this.insertFunction();
        return;
      case 'insertTable':
        void this.edit({ kind: 'createTable', range: this.ranges.length === 1 ? sel : { r0: this.active.row, c0: this.active.col, r1: this.active.row, c1: this.active.col } });
        return;
      case 'filter':
        void this.edit({ kind: 'autoFilter', range: this.info?.filter ? null : this.ranges.length === 1 ? sel : { r0: this.active.row, c0: this.active.col, r1: this.active.row, c1: this.active.col } });
        return;
      case 'formatCells':
        void this.formatCells();
        return;
      case 'increaseDecimals':
      case 'decreaseDecimals':
        this.format({ decimals: op === 'increaseDecimals' ? 1 : -1 });
        return;
      case 'wrapText':
        this.toggleFormat({ wrap: true });
        return;
      case 'alignTop':
      case 'alignMiddle':
      case 'alignBottom':
        this.format({ vertical: op === 'alignTop' ? 'top' : op === 'alignMiddle' ? 'center' : 'bottom' });
        return;
      case 'mergeCenter':
        void this.edit({ kind: 'merge', range: sel });
        // At once, for the cells selected now; the worker does it after the merge.
        this.format({ horizontal: 'center' });
        return;
      case 'insertRowsAbove':
        void this.edit({ kind: 'insertRows', at: sel.r0, count: Math.min(rows, 10000) });
        return;
      case 'insertRowsBelow':
        void this.edit({ kind: 'insertRows', at: sel.r1 + 1, count: Math.min(rows, 10000) });
        return;
      case 'insertColumnsLeft':
        void this.edit({ kind: 'insertColumns', at: sel.c0, count: Math.min(cols, 1000) });
        return;
      case 'insertColumnsRight':
        void this.edit({ kind: 'insertColumns', at: sel.c1 + 1, count: Math.min(cols, 1000) });
        return;
      case 'deleteRows':
        void this.edit({ kind: 'deleteRows', at: sel.r0, count: rows });
        return;
      case 'deleteColumns':
        void this.edit({ kind: 'deleteColumns', at: sel.c0, count: cols });
        return;
      case 'clearContents':
      case 'clearFormats':
      case 'clearAll':
        void this.edit({ kind: 'clear', ranges: this.ranges, what: op === 'clearContents' ? 'contents' : op === 'clearFormats' ? 'formats' : 'all' });
        return;
      case 'hideRows':
      case 'unhideRows':
        void this.edit({ kind: 'hideRows', rows: range(sel.r0, Math.min(sel.r1, sel.r0 + 100000)), hidden: op === 'hideRows' });
        return;
      case 'hideColumns':
      case 'unhideColumns':
        void this.edit({ kind: 'hideColumns', cols: range(sel.c0, sel.c1), hidden: op === 'hideColumns' });
        return;
      case 'freezePanes':
        void this.edit({ kind: 'freeze', pane: { rows: this.active.row, cols: this.active.col } });
        return;
      case 'freezeTopRow':
        void this.edit({ kind: 'freeze', pane: { rows: 1, cols: 0 } });
        return;
      case 'freezeFirstColumn':
        void this.edit({ kind: 'freeze', pane: { rows: 0, cols: 1 } });
        return;
      case 'unfreezePanes':
        void this.edit({ kind: 'freeze', pane: null });
        return;
      case 'merge':
        void this.edit({ kind: 'merge', range: sel });
        return;
      case 'unmerge':
        void this.edit({ kind: 'unmerge', range: sel });
        return;
      case 'addSheet': {
        let n = book.sheets.length + 1;
        while (book.sheets.some((s) => s.name.toLowerCase() === `sheet${n}`)) n++;
        void this.edit({ kind: 'addSheet', at: this.sheetIndex + 1, name: `Sheet${n}` }).then((changed) => {
          if (changed?.info) {
            this.sheetIndex = changed.info.activeSheet;
            this.useSheet(true);
            this.showTabs();
          }
        });
        return;
      }
      case 'deleteSheet':
        void this.edit({ kind: 'deleteSheet', sheet: this.sheetIndex }).then((changed) => {
          if (changed?.info) {
            this.sheetIndex = changed.info.activeSheet;
            this.useSheet(true);
            this.showTabs();
          }
        });
        return;
      case 'renameSheet': {
        const tab = this.tabList.querySelector<HTMLElement>(`[data-sheet="${this.sheetIndex}"]`);
        if (tab) this.renameInPlace(this.sheetIndex, tab);
        return;
      }
      case 'nextSheet':
      case 'previousSheet': {
        const visible = book.sheets.map((s, i) => (s.state === 'visible' ? i : -1)).filter((i) => i >= 0);
        const at = visible.indexOf(this.sheetIndex);
        const next = visible[(at + (op === 'nextSheet' ? 1 : -1) + visible.length) % visible.length];
        this.switchSheet(next);
        return;
      }
    }
  }

  // --- Find ---

  find(replace = false): void {
    this.replaceRow.hidden = !replace;
    this.findBar.hidden = false;
    this.findInput.focus();
    this.findInput.select();
    this.deps.render();
  }

  private closeFind(): void {
    if (this.findBar.hidden) return;
    this.findBar.hidden = true;
    this.findMessage.textContent = '';
    this.focus();
    this.deps.render();
  }

  private async findStep(backwards: boolean): Promise<void> {
    const o = this.findOptions;
    const reply = await this.ask<Extract<FromWorker, { t: 'found' }>>({
      t: 'find',
      id: this.id(),
      sheet: this.sheetIndex,
      text: this.findInput.value,
      from: this.active,
      backwards,
      matchCase: o.matchCase.checked,
      wholeCell: o.wholeCell.checked,
      formulas: o.formulas.checked,
      allSheets: o.allSheets.checked,
    }).catch(() => null);
    if (!reply?.at) {
      this.findMessage.textContent = t('sheet.notFound');
      return;
    }
    this.findMessage.textContent = '';
    if (reply.at.sheet !== this.sheetIndex) this.switchSheet(reply.at.sheet);
    this.select(reply.at.row, reply.at.col);
    this.findInput.focus();
  }

  /** Replaces the match in the active cell, if it is one, then finds the next. */
  private async replaceOne(): Promise<void> {
    const o = this.findOptions;
    const changed = await this.edit({ kind: 'replace', text: this.findInput.value, with: this.replaceInput.value, matchCase: o.matchCase.checked, wholeCell: o.wholeCell.checked, cells: [{ ...this.active }] });
    if (changed !== null) await this.findStep(false);
    this.replaceInput.focus();
  }

  private async replaceAll(): Promise<void> {
    const o = this.findOptions;
    const changed = await this.edit({ kind: 'replace', text: this.findInput.value, with: this.replaceInput.value, matchCase: o.matchCase.checked, wholeCell: o.wholeCell.checked });
    const count = changed?.count ?? 0;
    this.findMessage.textContent = count ? t('textEditor.replaced', { count }) : t('textEditor.replaceNone');
    this.replaceInput.focus();
  }

  // --- Focus and state ---

  focus(): void {
    focusTextInput(this.editing ? this.cellEditor : this.input);
  }

  get hasFocus(): boolean {
    return this.el.contains(document.activeElement);
  }

  /** The workbook's parts of the window for F6 (ui/focusRegions.ts), in place of the document's: the formula bar (its
   * name box), the find bar while it shows, the cells, and the sheet tabs (the active sheet's). */
  regions(): Region[] {
    const into = (el: HTMLElement, target: () => HTMLElement | null): Region => ({
      el,
      focus: () => {
        const to = target();
        if (!to || el.hidden) return false;
        to.focus({ preventScroll: true });
        return document.activeElement === to;
      },
    });
    return [
      into(this.formulaBar, () => this.nameBox),
      into(this.findBar, () => this.findInput),
      {
        el: this.cells,
        focus: () => {
          this.focus();
          return this.cells.contains(document.activeElement);
        },
      },
      into(this.tabs, () => this.selectedTab() ?? this.tabs.querySelector('button')),
    ];
  }

  /** What the status bar shows: the active cell, and the selection's count. */
  footerInfo(): { cell: string; sheets: number } | null {
    if (!this.book) return null;
    return { cell: rangeName(this.selection), sheets: this.book.sheets.length };
  }

  debugState(): unknown {
    return {
      fromImage: this.fromImage,
      loaded: !this.progress,
      sheet: this.sheetIndex,
      active: this.active,
      ranges: this.ranges,
      editing: this.editing,
      content: this.content,
      copied: this.shownCopy(),
      info: this.info && {
        name: this.info.name,
        rows: this.info.rows,
        cols: this.info.cols,
      },
      sheets: this.book?.sheets.map((s) => s.name) ?? [],
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      filter: this.info?.filter ?? null,
      tableFilters: this.info?.tableFilters ?? null,
      links: this.info?.links ?? null,
      drawingBoxes: this.drawingLayer?.boxes() ?? [],
      drawingsPicked: this.drawingLayer?.editor.selected.length ?? 0,
      charts: this.charts.scenes.map((s) => s.texts.map((t) => t.text)),
      chart: this.chart,
      sparklines: Math.round(this.charts.sparklines?.points.reduce((a, b) => a + b, 0) ?? 0),
      chartBoxes: this.charts.scenes.map((s) => [Math.round(s.x), Math.round(s.y), Math.round(s.width), Math.round(s.height)]),
      outline: this.info?.outline ?? null,
      protection: this.info?.protection ?? null,
      locked: !!this.content.locked,
      hiddenRows: this.info?.rowSizes.hidden?.reduce((n, h) => n + (h ? 1 : 0), 0) ?? 0,
      emoji: this.renderer.emojiDrawn(),
      glyphs: this.renderer.glyphsDrawn(),
    };
  }

  /** The active sheet's size (rows and columns in use), for the status bar; null until it is known. */
  get size(): { rows: number; columns: number } | null {
    return this.info && !this.progress ? { rows: this.info.rows, columns: this.info.cols } : null;
  }

  /** The point (CSS pixels on the canvas) at the middle of a cell, for tests. */
  pointOf(row: number, col: number): { x: number; y: number } | null {
    const g = this.geometry;
    if (!g) return null;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const region = this.renderer.regions.find((r) => (col < g.frozenCols) === !r.scrollX && (row < g.frozenRows) === !r.scrollY);
    if (!region) return null;
    return { x: region.x + ((g.x(col) + g.x(col + 1)) / 2 - region.originX) * scale, y: this.offsetTop + region.y + ((g.y(row) + g.y(row + 1)) / 2 - region.originY) * scale };
  }

  /** Where a sheet point (points, in the scrolling pane) is on the canvas, in CSS pixels, for tests. */
  screenOf(x: number, y: number): { x: number; y: number } | null {
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const region = this.renderer.regions.find((r) => r.scrollX && r.scrollY);
    return region ? { x: region.x + (x - region.originX) * scale, y: this.offsetTop + region.y + (y - region.originY) * scale } : null;
  }

  /** The point on the column header at a column's right edge, and the column's width in points, for tests. */
  columnEdge(col: number): { x: number; y: number; width: number } | null {
    const g = this.geometry;
    const cell = this.pointOf(0, col);
    if (!g || !cell) return null;
    const scale = this.deps.camera.zoom * CSS_PX_PER_POINT;
    const top = this.pointOf(0, col)!.y - ((g.y(1) - g.y(0)) / 2) * scale;
    return { x: cell.x + ((g.x(col + 1) - g.x(col)) / 2) * scale, y: top - HEADER_HEIGHT / 2, width: g.cols.size(col) };
  }
}

const range = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Puts text and HTML on the clipboard (the HTML makes a table when pasted into a document). */
async function writeClipboard(text: string, html: string): Promise<void> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}

/** A worker's message code as words. */
/** The source of a live link on the clipboard: an element with `data-golem-live`, or text that is only `![[…]]` of an address only a live block can show. */
function messageFor(code: string): string {
  if (code.startsWith('live:')) return t('live.readOnly', { source: code.slice(5) });
  if (code.startsWith('circular:')) return t('sheet.circular', { cell: code.slice(9) });
  switch (code) {
    case 'empty':
    case 'tooLong':
    case 'characters':
    case 'taken':
    case 'lastSheet':
      return t(`sheet.problem.${code}` as MessageKey);
    case 'too many cells':
      return t('sheet.tooManyCells');
    case 'tooManyToCopy':
      return t('sheet.tooManyToCopy');
    case 'invalidValue':
      return t('sheet.invalidValue');
    case 'doesNotFit':
      return t('sheet.doesNotFit');
    case 'tableOverlap':
      return t('sheet.tableOverlap');
    case 'sheetProtected':
      return t('sheet.sheetProtected');
    case 'liveInside':
      return t('live.insideLive');
    case 'noChartData':
      return t('sheet.noChartData');
    case 'noPivots':
      return t('sheet.pivot.none');
    case 'pivotOverlap':
      return t('sheet.pivot.overlap');
    case 'pivotUnsupported':
      return t('sheet.pivot.unsupported');
    case 'pivotNoData':
      return t('sheet.pivot.noData');
    case 'badChartData':
      return t('sheet.chart.badData');
    case 'wrongPassword':
      return t('sheet.wrongPassword');
    case 'solverObjective':
    case 'solverChanging':
    case 'solverConstraint':
    case 'solverDifferent':
    case 'solverTooMany':
      return t(`sheet.solver.problem.${code}` as MessageKey);
    case 'dataTableShape':
      return t('sheet.dataTable.shape');
    case 'dataTableInput':
      return t('sheet.dataTable.inside');
    case 'goalSeekTarget':
      return t('sheet.goalSeek.noFormula');
    case 'goalSeekChanging':
      return t('sheet.goalSeek.notConstant');
  }
  return code;
}

export { CellFonts };
