// What the menus and toolbars can ask the application to do.
//
// Actions are deliberately format-agnostic: "make the selection bold", "insert a page break",
// "save as Markdown". The host (the app) decides how each maps onto the open document, and the
// format profile (formats.ts) decides which ones make sense for that kind of document at all.
// Nothing here knows about .docx XML, the editor's model or the layout worker.

import { DEFAULT_DRAW_STYLE } from '../formats/imageDraw.ts';
import type { DrawStyle, DrawTool } from '../formats/imageDraw.ts';
import type { Making } from '../session/documentSession.ts';
import type { ShapeId } from '../vector/shapes.ts';
import type { ToastKind } from './toast.ts';

export type Mark = 'bold' | 'italic' | 'underline' | 'strikethrough' | 'superscript' | 'subscript' | 'code';
export type Alignment = 'left' | 'center' | 'right' | 'justify';
export type ListKind = 'bullet' | 'number' | 'task';
/** What Bullets and Numbering can start: also lists of check boxes (☐ not done, ☑ done), which Markdown task lists are. */
export type ListChoice = ListKind | 'taskDone';
export type CaseChange = 'sentence' | 'lower' | 'upper' | 'title' | 'toggle';
export type BreakKind = 'page' | 'column' | 'line' | 'sectionNextPage' | 'sectionContinuous';
/**
 * Print: pages as they print. Flow: the text reflowed to the window, without page edges (Word's Web Layout).
 * Grid: every page side by side, filling the window.
 */
export type ViewMode = 'print' | 'flow' | 'grid';
/** A PDF's form: filling in its fields, or arranging them (moving, adding, renaming, deleting). */
export type FormMode = 'fill' | 'edit';
/** A zoom factor (1 = 100%) or a fit mode. */
export type ZoomTarget = number | 'pageWidth' | 'wholePage' | 'allPages';

export type TableOp =
  | 'insertRowAbove'
  | 'insertRowBelow'
  | 'insertColumnLeft'
  | 'insertColumnRight'
  | 'deleteRows'
  | 'deleteColumns'
  | 'deleteTable'
  | 'mergeCells'
  | 'splitCells'
  | 'selectTable'
  | 'properties';

/** The tools of the Draw toolbar: each picks what the next stroke draws. */
export type DrawToolName = DrawTool;

/** The vector editor's tools and commands (the Drawing menu): the tools pick what a drag draws or does; the rest act on the selection. */
export type VectorOp = 'select' | 'rect' | 'ellipse' | 'shape' | `shape:${ShapeId}` | 'line' | 'pen' | 'pencil' | 'nudge' | 'text' | 'canvas' | 'delete' | 'duplicate' | 'group' | 'ungroup' | 'front' | 'forward' | 'backward' | 'back' | 'selectAll' | 'unite' | 'intersect' | 'subtract' | 'exclude' | 'makeClip' | 'releaseClip' | 'makeMask' | 'releaseMask' | 'canvasSize' | 'newLayer' | 'newGroup' | 'guideV' | 'guideH' | 'clearGuides' | 'layers' | 'snap';

/** What the picture tools do (the Picture menu): turns, flips, the three that ask for more, and the one-click effects. */
export type ImageOp = 'rotateLeft' | 'rotateRight' | 'rotate180' | 'flipHorizontal' | 'flipVertical' | 'crop' | 'resize' | 'adjust' | 'grayscale' | 'sepia' | 'invert' | 'blur' | 'sharpen' | 'autoLevels' | 'background' | 'canvasSize' | 'selectAll' | 'deselect' | 'duplicate' | 'group' | 'ungroup' | 'newLayer' | 'front' | 'forward' | 'backward' | 'back' | 'delete' | 'layers' | 'sizeUp' | 'sizeDown' | 'frames' | 'playFrames' | 'duplicateFrame' | 'deleteFrame' | 'frameEarlier' | 'frameLater' | 'frameTiming' | `shape:${ShapeId}` | DrawToolName;

/** The media viewer's commands (the Playback menu), in the menu's order. */
export const MEDIA_OPS = ['playPause', 'back', 'forward', 'start', 'mute', 'slower', 'faster', 'normalSpeed', 'captions', 'fullScreen'] as const;
export type MediaOp = (typeof MEDIA_OPS)[number];

/** The audio editor's commands (the Audio menu), in the menu's order; `edit` turns editing on and off. */
export const AUDIO_OPS = [
  'edit',
  'save',
  'record',
  'delete',
  'trim',
  'silence',
  'label',
  'generateSilence',
  'generateTone',
  'gain',
  'normalize',
  'fadeIn',
  'fadeOut',
  'reverse',
  'speed',
  'equalizer',
  'compressor',
  'noiseSample',
  'noise',
  'zoomIn',
  'zoomOut',
  'zoomSelection',
  'zoomAll',
  'spectrogram',
] as const;
export type AudioOp = (typeof AUDIO_OPS)[number];

/** What the media viewer shows, for the Playback menu's checks. Null when no audio or video is open. */
export interface MediaState {
  playing: boolean;
  muted: boolean;
  /** Captions are showing; `hasCaptions`: there are any to show. */
  captions: boolean;
  hasCaptions: boolean;
  /** It shows pictures (full screen means something). */
  video: boolean;
  /** Audio: it can be edited here, it is being edited, and something in it is selected. */
  canEdit?: boolean;
  editing?: boolean;
  selected?: boolean;
  /** It can't be changed: someone else holds it, or an effect is at work. */
  readOnly?: boolean;
  recording?: boolean;
  spectrogram?: boolean;
  /** There are edits that Save would write (a lossy file's). */
  unsaved?: boolean;
}

/** A slides editor command (the Slide menu, Insert, View and the slide's context menu; see ../slides/view.ts). */
export type SlidesOp = (typeof SLIDES_OPS)[number];

/** Every slides command. */
export const SLIDES_OPS = [
  'newSlide',
  'duplicateSlide',
  'deleteSlide',
  'hideSlide',
  'moveSlideUp',
  'moveSlideDown',
  'layout',
  'resetSlide',
  'background',
  'theme',
  'editMaster',
  'textBox',
  'shape',
  'picture',
  'table',
  'deleteShape',
  'duplicateShape',
  'bringToFront',
  'bringForward',
  'sendBackward',
  'sendToBack',
  'presentStart',
  'presentCurrent',
  'sorter',
  'notes',
  'cut',
  'copy',
  'paste',
] as const;

/** The slides commands about slides themselves, which do nothing in master view (whose pages are masters and layouts). */
export const SLIDE_ONLY_OPS: ReadonlySet<SlidesOp> = new Set<SlidesOp>(['newSlide', 'duplicateSlide', 'deleteSlide', 'hideSlide', 'moveSlideUp', 'moveSlideDown', 'layout', 'resetSlide', 'notes']);

/** What the spreadsheet editor's commands do (the Sheet menu and toolbar, and the cells' context menu). */
/** Format › Number Format's formats, in their groups: the same in the menu bar and the cells' right-click menu. */
export const NUMBER_FORMAT_GROUPS = [
  ['numberGeneral', 'numberNumber', 'numberComma', 'numberText'],
  ['numberCurrency', 'numberAccounting', 'numberPercent'],
  ['numberScientific', 'numberFraction'],
  ['numberDate', 'numberLongDate', 'numberTime'],
  ['increaseDecimals', 'decreaseDecimals'],
] as const satisfies readonly (readonly SheetOp[])[];

/** A spreadsheet command (see SHEET_OPS). */
export type SheetOp = (typeof SHEET_OPS)[number];

/** Every spreadsheet command, in the Sheet menu's order. */
export const SHEET_OPS = [
  'insertRowsAbove',
  'insertRowsBelow',
  'insertColumnsLeft',
  'insertColumnsRight',
  'deleteRows',
  'deleteColumns',
  'clearContents',
  'clearFormats',
  'clearAll',
  'hideRows',
  'unhideRows',
  'hideColumns',
  'unhideColumns',
  'freezePanes',
  'freezeTopRow',
  'freezeFirstColumn',
  'unfreezePanes',
  'merge',
  'unmerge',
  'addSheet',
  'deleteSheet',
  'renameSheet',
  'nextSheet',
  'previousSheet',
  'pasteValues',
  'pasteFormulas',
  'pasteFormats',
  'pasteTranspose',
  'sortAscending',
  'sortDescending',
  'filter',
  'insertTable',
  'insertFunction',
  'insertPicture',
  'insertShape',
  'insertTextBox',
  'newNote',
  'chartColumn',
  'chartBar',
  'chartLine',
  'chartArea',
  'chartPie',
  'chartDoughnut',
  'chartScatter',
  'sparklineLine',
  'sparklineColumn',
  'sparklineWinLoss',
  'clearSparklines',
  'refreshPivots',
  'insertPivot',
  'pivotFields',
  'goalSeek',
  'dataTable',
  'scenarioManager',
  'solver',
  'setPrintArea',
  'clearPrintArea',
  'insertPageBreak',
  'removePageBreak',
  'resetPageBreaks',
  'protectSheet',
  'unprotectSheet',
  'lockCells',
  'unlockCells',
  'deleteNote',
  'groupRows',
  'ungroupRows',
  'groupColumns',
  'ungroupColumns',
  'formatCells',
  'numberGeneral',
  'numberNumber',
  'numberComma',
  'numberCurrency',
  'numberAccounting',
  'numberPercent',
  'numberScientific',
  'numberFraction',
  'numberDate',
  'numberLongDate',
  'numberTime',
  'numberText',
  'increaseDecimals',
  'decreaseDecimals',
  'wrapText',
  'alignTop',
  'alignMiddle',
  'alignBottom',
  'mergeCenter',
  'borderAll',
  'borderOutside',
  'borderThickOutside',
  'borderTop',
  'borderBottom',
  'borderLeft',
  'borderRight',
  'borderDoubleBottom',
  'borderNone',
] as const;

export type DialogName =
  | 'font'
  | 'paragraph'
  | 'bulletsAndNumbering'
  | 'bordersAndShading'
  | 'columns'
  | 'tabs'
  | 'styles'
  | 'pageSetup'
  | 'properties'
  | 'find'
  | 'replace'
  | 'goTo'
  | 'searchAll'
  | 'pasteSpecial'
  | 'spelling'
  /** Tools ▸ Thesaurus: words of the same meaning as the selected one. */
  | 'thesaurus'
  | 'wordCount'
  | 'options'
  | 'pageNumbers'
  | 'dateTime'
  /** File ▸ Version History: the earlier versions of the open document. */
  | 'versionHistory'
  /** File ▸ Trash: the account's deleted documents. */
  | 'trash'
  /** File ▸ Vault Folder (desktop app): the folder on this computer that keeps a copy of the documents. */
  | 'vault'
  /** Help ▸ Check for Updates (desktop app): look for a newer version of the app and install it. */
  | 'updates';

export type Action =
  // File
  /** The screen of thumbnails of every document. */
  /** A blank document. `folderId` is where it is filed (null: the top level); left out, the folder of the open document. `docKind` is its type; left out, the one used last. `name` (with its extension) is what it is called; left out, the next Document number. */
  | { kind: 'new'; folderId?: string | null; docKind?: DocumentKind; name?: string; /** The New it is, when begun already (today's diary entry). */ making?: Making }
  /** File › Today's Diary Entry: opened, or made if it isn't there (diary.ts). */
  | { kind: 'openToday' }
  | { kind: 'newChat' }
  | { kind: 'toggleChat' }
  | { kind: 'toggleChats' }
  | { kind: 'newChatPane' }
  | { kind: 'open' }
  /** Put the open document away (saved, as it always is), leaving no document open. */
  | { kind: 'close' }
  /** `folderId`: where the file goes (null: the top level); a ZIP's top level goes there. */
  | { kind: 'import'; folderId?: string | null }
  /** Pick a folder from the computer and import its documents like a ZIP's, in the same folders. */
  | { kind: 'importFolder'; folderId?: string | null }
  | { kind: 'openSample'; id: string }
  /** One of the user's documents (File ▸ Open Recent); `id` is its source, `local:…` or `cloud:…`. */
  | { kind: 'openSaved'; id: string }
  /** Send changes that haven't reached the account yet, now (after a failed upload). */
  | { kind: 'syncNow' }
  | { kind: 'share' }
  /** The open document's Mark as Read or Mark as Unread (docs/unread.md). */
  | { kind: 'toggleRead' }
  | { kind: 'signIn' }
  | { kind: 'signOut' }
  /** Pay for sync: sign in first if needed, then go to Polar's checkout. */
  | { kind: 'subscribe' }
  /** Go to Polar's customer portal, to change the card, see invoices or cancel. */
  | { kind: 'manageSubscription' }
  /** Delete every document and setting kept in this browser (asks first). The account's documents stay. */
  | { kind: 'clearLocalData' }
  /** Download a copy of the document, in its own format. */
  | { kind: 'download' }
  /** Download every saved document as one ZIP. */
  | { kind: 'downloadAll' }
  /** In the large-text editor: open the selected lines as an ordinary document (formatting, converting), too long a selection being refused. */
  | { kind: 'openSelection' }
  /**
   * Make a copy of the document in another format (Word ⇄ PDF ⇄ Markdown ⇄ text), saved next to
   * the original, and open it. The original is kept as it is.
   */
  | { kind: 'convert'; to: DocumentKind }
  | { kind: 'print' }
  | { kind: 'printPreview' }
  // Edit
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'cut' }
  | { kind: 'copy' }
  /** The selection as a live block's source (docs/live-blocks.md): pasted into any document, it is kept up to date. */
  | { kind: 'copyLiveLink' }
  /** Edit › Copy Link to This Moment: a link to the open audio or video at the time it is at (`[[talk.mp4#t=12:30]]`). */
  | { kind: 'copyMomentLink' }
  | { kind: 'paste' }
  | { kind: 'selectAll' }
  | { kind: 'dialog'; name: DialogName }
  // View
  | { kind: 'viewMode'; mode: ViewMode }
  | { kind: 'zoom'; to: ZoomTarget }
  | { kind: 'zoomBy'; factor: number }
  | { kind: 'toggleGrid' }
  | { kind: 'togglePagesPanel' }
  | { kind: 'toggleFilesPanel' }
  | { kind: 'toggleRuler' }
  | { kind: 'toggleCollapsePages' }
  /** Move the caret to the next (or previous) heading or table. */
  | { kind: 'jump'; to: 'heading' | 'table'; backward: boolean }
  /** Write the selected picture's description for screen readers. */
  | { kind: 'altText' }
  | { kind: 'toggleFooter' }
  | { kind: 'toggleToolbars' }
  | { kind: 'toggleFormattingMarks' }
  /** A Markdown document's text as its file has it, to edit as Markdown (and back). */
  | { kind: 'toggleMarkdownSource' }
  /** An HTML file as the page it makes, as a document, or as its HTML (docs/html-pages.md §2). */
  | { kind: 'htmlView'; view: 'page' | 'document' | 'source' }
  /** A PDF shown as its pages: fill in its form, or edit the form itself. */
  | { kind: 'setFormMode'; mode: FormMode }
  // Character formatting
  | { kind: 'toggleMark'; mark: Mark }
  | { kind: 'setFont'; family: string }
  | { kind: 'setFontSize'; points: number }
  | { kind: 'growFont' }
  | { kind: 'shrinkFont' }
  /** A CSS color (#rrggbb), or null for automatic. */
  | { kind: 'setColor'; color: string | null }
  /** A CSS color (#rrggbb), or null for none. */
  | { kind: 'setHighlight'; color: string | null }
  | { kind: 'changeCase'; to: CaseChange }
  | { kind: 'clearFormatting' }
  | { kind: 'formatPainter' }
  // Paragraph formatting
  | { kind: 'setStyle'; style: string }
  | { kind: 'setAlignment'; align: Alignment }
  | { kind: 'setLineSpacing'; lines: number }
  | ({ kind: 'setParagraph' } & ParagraphChoice)
  /** Format › Font: what was changed. */
  | { kind: 'setFontDetails'; font: FontChoice }
  /** Format › Borders and Shading: what was changed. */
  | { kind: 'setBorders'; borders: BordersChoice }
  /** Format › Tabs: the selected paragraphs' tab stops, all of them. */
  | { kind: 'setTabs'; tabs: TabChoice[] }
  /** Format › Bullets and Numbering; null is no list. `restart` starts a new list from here rather than going on with one. */
  | { kind: 'setListFormat'; list: ListFormat | null; restart?: boolean }
  /** Format › Styles: a character style on the selection (null: none). */
  | { kind: 'setCharacterStyle'; id: string | null }
  /** Format › Styles: makes a style or changes one. */
  | { kind: 'saveStyle'; style: StyleEdit }
  | { kind: 'deleteStyle'; id: string }
  /** Insert › Bookmark. */
  | { kind: 'addBookmark'; name: string }
  | { kind: 'deleteBookmark'; name: string }
  | { kind: 'selectBookmark'; name: string }
  /** Insert › Page Numbers. */
  | ({ kind: 'setPageNumbers' } & PageNumbersChoice)
  | { kind: 'toggleList'; list: ListChoice; force?: boolean }
  | { kind: 'indent'; direction: 'increase' | 'decrease' }
  // Insert
  | { kind: 'insertText'; text: string }
  | { kind: 'insertBreak'; break: BreakKind }
  /** Without a size, the host asks for one. */
  | { kind: 'insertTable'; rows?: number; columns?: number }
  | { kind: 'insertImage' }
  /** A new, blank vector drawing in the text, ready to draw in. */
  | { kind: 'insertDrawing' }
  | { kind: 'insertLink' }
  /** Asks for an equation (in LaTeX) and inserts it at the caret. */
  | { kind: 'insertMath' }
  | { kind: 'insertComment' }
  | { kind: 'insertFootnote' }
  | { kind: 'insertBookmark' }
  /** Insert › Live Block: a built-in block (a folder list, a count, a timeline), set up in a dialog. */
  | { kind: 'insertLiveBlock' }
  /** File › Live PDF Copy: a PDF beside the document, written again whenever it changes (docs/live-blocks.md §3). */
  | { kind: 'livePdf' }
  /** Tools › Scripts: every script, what it may do, its runs (docs/live-blocks.md §8). */
  | { kind: 'scripts' }
  /** Tools › Run Script: an action run by hand. */
  | { kind: 'runScript' }
  | { kind: 'insertTextBox' }
  | { kind: 'insertCodeBlock' }
  | { kind: 'insertHorizontalRule' }
  // Table
  /** `columns` and `rows` say how to split cells; without them the host asks. */
  | { kind: 'table'; op: TableOp; columns?: number; rows?: number }
  // Picture
  | { kind: 'image'; op: ImageOp }
  /** The colour (CSS) and line thickness step (0 thin to 3 extra thick) the Draw tools use. */
  | ({ kind: 'drawStyle' } & Partial<DrawStyle>)
  // Drawing (vector)
  | { kind: 'vector'; op: VectorOp }
  // Spreadsheet
  | { kind: 'sheet'; op: SheetOp }
  // Audio and video
  | { kind: 'media'; op: MediaOp }
  | { kind: 'audio'; op: AudioOp }
  | { kind: 'newRecording' }
  /** File › New Folder: in the Files sidebar, where the person is in it. */
  | { kind: 'newFolder' }
  /** File › New Project: a folder with a Project.md (docs/ai-chat.md, Projects), where New Folder would make one. */
  | { kind: 'newProject' }
  | { kind: 'slides'; op: SlidesOp }
  /** How the selected shapes (and the next ones) look; null is none. */
  | { kind: 'vectorStyle'; fill?: string | null; stroke?: string | null; strokeWidth?: number; strokeStyle?: string; fillType?: 'solid' | 'linear' | 'radial' }
  /** Edits the stops of the selected shape's gradient: pick one, add one at a position (0 to 1), take one away, move one, or turn the gradient around. */
  | { kind: 'vectorGradient'; op: 'select' | 'add' | 'remove' | 'move' | 'reverse'; index?: number; offset?: number }
  // Tools
  | { kind: 'toggleTrackChanges' };

export type ActionKind = Action['kind'];

/** Kinds of document the chrome knows how to present. */
export type DocumentKind = 'docx' | 'odt' | 'rtf' | 'pdf' | 'md' | 'html' | 'epub' | 'mhtml' | 'csv' | 'tsv' | 'tex' | 'adoc' | 'rst' | 'org' | 'mediawiki' | 'textile' | 'typst' | 'docbook' | 'jats' | 'fb2' | 'opml' | 'eml' | 'ipynb' | 'largetext' | 'png' | 'jpeg' | 'webp' | 'gif' | 'svg' | 'svgz' | 'txt' | 'xlsx' | 'pptx' | 'audio' | 'video' | 'page';

/**
 * Formatting at the selection, for toolbar state. `undefined` means unknown or mixed (the
 * control shows blank / unpressed), which is also what a host that can't report it yet sends.
 */
/**
 * What the Paragraph dialog shows and sets (twips, except `line`, see below). In a state a field
 * is left out when the selected paragraphs differ; in a choice, when it is to stay as it is.
 */
export interface ParagraphChoice {
  align?: Alignment;
  left?: number;
  right?: number;
  special?: 'none' | 'firstLine' | 'hanging';
  /** Twips of the first-line or hanging indent. */
  by?: number;
  before?: number;
  after?: number;
  /** 240ths of a line for `auto`; twips for `exact` and `atLeast`. */
  line?: number;
  lineRule?: 'auto' | 'exact' | 'atLeast';
  keepNext?: boolean;
  keepLines?: boolean;
  pageBreakBefore?: boolean;
  widowControl?: boolean;
}

/** What the Font dialog shows and sets. In a state a field is left out when the selection mixes it; in a choice, when it is to stay as it is. */
export interface FontChoice {
  family?: string;
  bold?: boolean;
  italic?: boolean;
  /** Points. */
  size?: number;
  /** #RRGGBB, or null for automatic. */
  color?: string | null;
  /** Word's underline style ('single', 'double'...), or 'none'. */
  underline?: string;
  underlineColor?: string | null;
  strike?: boolean;
  doubleStrike?: boolean;
  superscript?: boolean;
  subscript?: boolean;
  smallCaps?: boolean;
  caps?: boolean;
  hidden?: boolean;
  /** Between characters, twips (negative: condensed). */
  spacing?: number;
  /** Baseline shift, half-points (negative: lowered). */
  position?: number;
}

export interface BorderSide {
  style: string;
  /** Eighths of a point. */
  width: number;
  /** #RRGGBB, or null for automatic. */
  color: string | null;
  /** Points from the text. */
  space: number;
}

/** A side's border (null: none); left out, it stays as it is. */
export interface BordersChoice {
  top?: BorderSide | null;
  left?: BorderSide | null;
  bottom?: BorderSide | null;
  right?: BorderSide | null;
  /** The fill, #RRGGBB, or null for none. */
  shading?: string | null;
}

export interface TabChoice {
  /** From the left margin, twips. */
  pos: number;
  align: 'left' | 'center' | 'right' | 'decimal';
  leader: 'none' | 'dot' | 'hyphen' | 'underscore';
}

export interface ListFormat {
  kind: 'bullet' | 'number';
  /** A bullet's character. */
  glyph?: string;
  /** A number's format (decimal, lowerLetter...). */
  format?: string;
  /** A number's label ("%1."). */
  pattern?: string;
  start?: number;
  /** Twips, the text's indent and how far the label hangs left of it. */
  left?: number;
  hanging?: number;
  /** In a state, which level of its list this is (0 is the first). */
  level?: number;
  /** Outline numbers: every level counts its parents (1.1.1). */
  multilevel?: boolean;
}

export interface PageNumbersChoice {
  /** Null: no page numbers. */
  position: 'top' | 'bottom' | null;
  align: 'left' | 'center' | 'right';
  /** Show the number on the first page too. */
  firstPage: boolean;
  format: string;
  /** Null: go on from the page before. */
  start: number | null;
}

/** A style as the Styles dialog shows it: what it looks like with what it is based on. */
export interface StyleInfo {
  id: string;
  name: string;
  type: 'paragraph' | 'character';
  basedOn?: string;
  next?: string;
  /** The person's own, rather than one of Word's. */
  custom: boolean;
  isDefault: boolean;
  /** In the document already, rather than one it can have on first use. */
  defined: boolean;
  font: FontChoice;
  paragraph: ParagraphChoice;
  borders: BordersChoice;
  tabs: TabChoice[];
}

/** A style to make (no `id`) or change. Only what is to change is given. */
export interface StyleEdit {
  id?: string;
  name: string;
  type: 'paragraph' | 'character';
  /** Null: based on nothing. */
  basedOn?: string | null;
  next?: string | null;
  font?: FontChoice;
  paragraph?: ParagraphChoice;
  borders?: BordersChoice;
  tabs?: TabChoice[];
}

/** What only some dialogs need, asked for when one opens (`getDocumentInfo`). */
export interface DocumentInfo {
  styles: StyleInfo[];
  /** The paragraph and character styles at the selection, by id. */
  current: { paragraph?: string; character?: string };
  /** In document order, with the text each is on. */
  bookmarks: { name: string; text: string }[];
  pageNumbers: PageNumbersChoice;
  /** Twips. */
  defaultTabStop: number;
}

export interface FormatState {
  paragraph?: ParagraphChoice;
  /** For the Font dialog. */
  character?: FontChoice;
  /** For the Borders and Shading dialog; left out when the selected paragraphs differ. */
  borders?: BordersChoice;
  /** For the Tabs dialog; left out when the selected paragraphs differ. */
  tabs?: TabChoice[];
  /** For the Bullets and Numbering dialog: the first selected paragraph's level, null for none. */
  listFormat?: ListFormat | null;
  marks?: Partial<Record<Mark, boolean>>;
  style?: string;
  font?: string;
  /** Points. */
  size?: number;
  align?: Alignment;
  list?: ListKind | null;
  color?: string | null;
  highlight?: string | null;
  /** Text colors (#RRGGBB) the document uses, most used first, for the color palette's "Document Colors" row. */
  documentColors?: string[];
}

/** Everything the chrome shows that comes from the application. */
export interface ChromeState {
  documentName: string;
  /** No document is open (File › Close): only what needs none is enabled (`worksWithoutDocument`). */
  nothingOpen: boolean;
  /** The other people editing this document together (not this user); empty when on one's own. Shown beside the name. */
  people: { name: string; picture: string | null; color: number }[];
  /** The name may be changed (not a built-in or shared document). */
  renamable: boolean;
  /** Whether the open document is unread (docs/unread.md); undefined when it isn't in the account, or nothing is kept. */
  unread?: boolean;
  kind: DocumentKind;
  hasSelection: boolean;
  /** A picture of the text is selected. */
  pictureSelected?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** 1 = 100%. */
  zoom: number;
  viewMode: ViewMode;
  /** The pages panel is pulled out beside the document. */
  pagesPanel: boolean;
  /** The files sidebar is pulled out beside the document. */
  filesPanel: boolean;
  /** A chat pane is in the layout (docs/ai-chat.md). */
  chatPanel: boolean;
  /** The Chats pane, the list of chats, is in the layout. */
  chatsPanel: boolean;
  rulerVisible: boolean;
  /** The space between pages is hidden (Print layout). */
  collapsePages: boolean;
  /** The status bar is showing under the document. */
  footer: boolean;
  /** The toolbars under the menu bar are showing (each can still be turned off on its own). */
  toolbars: boolean;
  formattingMarks: boolean;
  /** A Markdown document is shown as its Markdown source, in the text editor. */
  markdownSource: boolean;
  /** An HTML file: shown as a page, a document or its source; null for anything else. */
  htmlView: 'page' | 'document' | 'source' | null;
  trackChanges: boolean;
  format: FormatState;
  /** A PDF shown as its pages: whether its form is being filled in or edited; null otherwise. */
  formMode: FormMode | null;
  /** The selection is in a table: the Table menu's row, column and cell commands apply. */
  inTable: boolean;
  /** The Format Painter has picked up formatting and is waiting for a selection to paint. */
  painting: boolean;
  /** The Draw toolbar: the tool picked (if any), its colour and its thickness step. */
  draw: DrawStyle & {
    tool: DrawToolName | null;
    hasSelection: boolean;
    layers: boolean;
    /** An animated GIF's Frames panel: whether it shows, whether the animation plays, how many frames and which is picked (from 0). */
    frames: boolean;
    playing: boolean;
    frameCount: number;
    frame: number;
  };
  /** The vector editor: the tool picked, whether anything is selected, and the look of the selection (or of the next shape). */
  vector: { tool: 'select' | 'rect' | 'ellipse' | 'shape' | 'line' | 'pen' | 'pencil' | 'nudge' | 'text' | 'canvas'; shape: ShapeId; hasSelection: boolean; multiple: boolean; clipped: boolean; masked: boolean; layers: boolean; snap: boolean; fill: string | null; stroke: string | null; strokeWidth: number; fillType: 'solid' | 'linear' | 'radial'; strokeStyle: string; gradient: { stops: { offset: number; color: string }[]; stop: number; type: 'linear' | 'radial' } | null; documentColors: string[] };
  /** The audio or video playing, when one is open. */
  media?: MediaState | null;
  /** A deck is open in master view: Slide › Edit Master is checked, and the commands about slides themselves do nothing. */
  slidesMaster?: boolean;
  /** Whether the open document is saved, for the button at the top right. */
  sync: SyncStatus;
  /** The paid sync subscription: `active` (menus offer to manage it), `none` (they offer to subscribe), `included` (sync without paying: an admin, or a server that asks no one to; they may still subscribe), null while unknown. */
  subscription: SubscriptionState | null;
}

export type SubscriptionState = 'none' | 'active' | 'included';

/**
 * Whether the open document is saved. Signed out (`guest`), or signed in without a subscription
 * (`unsubscribed`), it is saved in this browser. Signed in with sync: `saved` to the account, `saving` (edits on their way), `offline` (kept here until the
 * account can be reached), `failed` (`error` says why), or `signedOut` (the session ended; the
 * edits wait here for the user to sign in again).
 */
export type DocumentSync = 'guest' | 'unsubscribed' | 'saved' | 'saving' | 'offline' | 'failed' | 'signedOut';

export interface SyncStatus {
  /** Who is signed in (an email or name); null when signed out. */
  user: string | null;
  /** The signed-in person's profile picture, if they have one. */
  picture?: string | null;
  document: DocumentSync;
  error: string | null;
  /** When the open document was last saved to the account (ms since the epoch), if known. */
  savedAt?: number | null;
  /** Signed out or without sync: whether the open document's latest changes are saved in this browser. */
  localSaved?: boolean;
  /** The server hasn't said yet who is signed in (the page is loading): `user` is whoever was last, or null if nobody was. */
  checking?: boolean;
}

export const DEFAULT_STATE: ChromeState = {
  documentName: '',
  nothingOpen: false,
  people: [],
  renamable: false,
  kind: 'docx',
  hasSelection: false,
  canUndo: false,
  canRedo: false,
  zoom: 1,
  viewMode: 'print',
  pagesPanel: false,
  filesPanel: false,
  chatPanel: false,
  chatsPanel: false,
  rulerVisible: false,
  collapsePages: false,
  footer: false,
  toolbars: true,
  formattingMarks: false,
  markdownSource: false,
  htmlView: null,
  trackChanges: false,
  format: {},
  formMode: null,
  painting: false,
  draw: { ...DEFAULT_DRAW_STYLE, tool: null, hasSelection: false, layers: false, frames: false, playing: false, frameCount: 0, frame: 0 },
  vector: { tool: 'select', shape: 'star', hasSelection: false, multiple: false, clipped: false, masked: false, layers: false, snap: true, fill: null, stroke: null, strokeWidth: 1, fillType: 'solid', strokeStyle: 'dash:solid', gradient: null, documentColors: [] },
  inTable: false,
  sync: { user: null, document: 'guest', error: null, checking: true },
  subscription: null,
};

/** A sample document the File menu can open. */
export interface Sample {
  id: string;
  label: string;
  /** Changed since the person last saw it (docs/unread.md): File › Open Recent says "New" beside it. */
  unread?: boolean;
}

/** A place Go Back or Go Forward can go: a document, and how many history steps away it is. */
export interface HistoryStep {
  delta: number;
  label: string;
}

/** A document the command palette can find. */
export interface ListedDocument {
  name: string;
  /** The folders it is in, for telling documents of the same name apart ('' when in none). */
  folder: string;
  open(): void;
}

/** What the chrome needs from the application. */
export interface ChromeHost {
  /** Whether the app implements this action (for any document). Unimplemented actions are disabled. */
  supports(action: Action): boolean;
  perform(action: Action): void | Promise<void>;
  /** Puts keyboard focus back in the document. */
  focusEditor(): void;
  /** A short message for the user: an error, or (`info`) something to know, such as "not available yet". */
  notify(message: string, kind?: ToastKind): void;
  /** Gives the document a new name (cleaned for a file name); returns the name kept, or null if it can't be renamed. */
  renameDocument(name: string): string | null;
  /** What gives the document open now a new name later, whichever is the open one by then (the title, typed in and then left for another pane). */
  documentRenamer(): (name: string) => void;
  /** The vault folder (desktop app), or null in a browser: where it is (null while none is chosen), how many of its files are held (desktop/vaultHeld.ts), and a way to show it in the file manager. */
  vaultFolder?(): { path: string | null; problem?: string | null; held?: number; reveal(): void; retry(): void } | null;
  /** File › Copy Link to Note (desktop app): copy a `golemdocs://` link to the open document, at the heading the caret is under. */
  copyNoteLink?(): void;
  /** Whether File › Show in Finder applies: the desktop app keeps a vault folder on this computer (not a phone's iCloud one). */
  canShowInVault?(): boolean;
  /** File › Show in Finder (desktop app): the open document's file in the vault, selected in the file manager. */
  showInVault?(): void;
  /** The library's entry for the open document (File › Encrypt Document… and Decrypt Document…, docs/encrypted-folders.md); null for none. */
  openEntry?(): import('../sync.ts').LibraryEntry | null;
  /** Samples for Help ▸ Open Sample, read each time the menu opens. */
  samples?(): Sample[];
  /** The documents opened lately, newest first, for File › Open Recent (recentDocs.ts). */
  saved?(): Sample[];
  /** File › Go Back (`-1`) and Go Forward (`1`): the documents they can go to, nearest first (none: the command is greyed out). */
  history?(direction: -1 | 1): HistoryStep[];
  /** Whether there is a document to go back (`-1`) or forward (`1`) to: as `history`, without naming them (checked each refresh). */
  canGoHistory?(direction: -1 | 1): boolean;
  /** Steps `delta` entries through the history: Go Back is -1 to the nearest document before (or further, picked from the list). */
  goHistory?(delta: number): void;
  /** Every document the user can open, their own and those shared with them, for the command palette. */
  documents?(): ListedDocument[];
  /** Font families for the font box. */
  fonts?(): string[] | Promise<string[]>;
}
