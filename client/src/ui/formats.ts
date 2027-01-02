// What each kind of document can express. The chrome disables commands a format can't
// represent (no font colors in Markdown, no editing in a PDF), so the same menus and toolbars
// serve every format without lying about what will survive a save.

import { t } from '../i18n/index.ts';
import { TEXT_EXTENSIONS } from '../formats/textFiles.ts';
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS } from '../media/mediaFiles.ts';
import type { Action, DocumentKind, Mark } from './actions.ts';

export interface FormatProfile {
  kind: DocumentKind;
  /** For Convert To and the title bar. */
  label: string;
  extensions: string[];
  mime: string;
  /** False for view-only formats: every editing command is disabled. */
  editable: boolean;
  /** Takes markup annotations (highlight, underline, strikeout, notes) even when not editable. */
  annotations: boolean;
  marks: readonly Mark[];
  fonts: boolean;
  fontSizes: boolean;
  colors: boolean;
  highlight: boolean;
  alignment: boolean;
  lineSpacing: boolean;
  lists: boolean;
  indent: boolean;
  borders: boolean;
  /** Paragraph styles offered in the style box, in order. Empty: no styles. */
  styles: readonly string[];
  tables: boolean;
  images: boolean;
  links: boolean;
  /** Equations: only where the format can hold them (Word documents). */
  math: boolean;
  bookmarks: boolean;
  comments: boolean;
  footnotes: boolean;
  /** Pages, sections, breaks, columns, headers/footers, page numbers, text boxes. */
  pageLayout: boolean;
  trackChanges: boolean;
  codeBlocks: boolean;
  horizontalRule: boolean;
  /** A picture: the picture tools (rotate, crop, resize, adjust) apply, and nothing else edits it. */
  imageTools: boolean;
  /** A vector drawing: the vector editor's tools apply, and undo and redo are the editor's own. */
  vectorTools: boolean;
  /** A file too big to be a document, shown in the large-text editor: search, filter, replace and typing, and nothing that formats, prints or converts. */
  textEditor: boolean;
  /** A workbook, shown in the spreadsheet editor (see ../sheet): its own cells, editing, undo and clipboard. */
  sheetEditor: boolean;
  /** Audio or video, shown in the media viewer (see ../media): played; audio can be edited too (../media/edit). */
  mediaViewer: boolean;
  /** A deck, shown in the slides editor (see ../slides): its own shapes, text, undo and clipboard. */
  slidesEditor?: boolean;
  /** An HTML page, shown in page view (see ../pages): looked at, never edited there. */
  pageViewer?: boolean;
}

const WORD_STYLES = [
  'Normal',
  'No Spacing',
  'Title',
  'Subtitle',
  'Heading 1',
  'Heading 2',
  'Heading 3',
  'Heading 4',
  'Quote',
  'Intense Quote',
  'List Paragraph',
] as const;

const ALL_MARKS: readonly Mark[] = ['bold', 'italic', 'underline', 'strikethrough', 'superscript', 'subscript'];

const RICH: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = {
  editable: true,
  annotations: false,
  marks: ALL_MARKS,
  fonts: true,
  fontSizes: true,
  colors: true,
  highlight: true,
  alignment: true,
  lineSpacing: true,
  lists: true,
  indent: true,
  borders: true,
  styles: WORD_STYLES,
  tables: true,
  images: true,
  links: true,
  math: false,
  bookmarks: true,
  comments: true,
  footnotes: true,
  pageLayout: true,
  trackChanges: true,
  codeBlocks: false,
  horizontalRule: true,
  imageTools: false,
  vectorTools: false,
  textEditor: false,
  sheetEditor: false,
  mediaViewer: false,
};

const NOTHING: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = {
  editable: true,
  annotations: false,
  marks: [],
  fonts: false,
  fontSizes: false,
  colors: false,
  highlight: false,
  alignment: false,
  lineSpacing: false,
  lists: false,
  indent: false,
  borders: false,
  styles: [],
  tables: false,
  images: false,
  links: false,
  math: false,
  bookmarks: false,
  comments: false,
  footnotes: false,
  pageLayout: false,
  trackChanges: false,
  codeBlocks: false,
  horizontalRule: false,
  imageTools: false,
  vectorTools: false,
  textEditor: false,
  sheetEditor: false,
  mediaViewer: false,
};

/** What an HTML page can express; EPUB and MHTML hold the same content in a container. */
const WEB: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = {
  ...RICH,
  styles: ['Normal', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5', 'Heading 6', 'Quote', 'Code'],
  marks: [...ALL_MARKS, 'code'],
  pageLayout: false,
  comments: false,
  footnotes: false,
  trackChanges: false,
  codeBlocks: true,
};

const MARKUP_MARKS: Mark[] = ['bold', 'italic', 'code', 'superscript', 'subscript'];

/** What the lightweight markup formats (LaTeX, AsciiDoc, reStructuredText, Org) can express: structure and simple marks. */
const MARKUP: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = {
  ...NOTHING,
  marks: MARKUP_MARKS,
  styles: ['Normal', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5', 'Heading 6', 'Quote', 'Code'],
  lists: true,
  indent: true,
  tables: true,
  links: true,
  codeBlocks: true,
  horizontalRule: true,
};

/** A text file too big to be a document: edited in the large-text editor (see ../textEditor). */
const LARGE_TEXT: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = { ...NOTHING, editable: false, textEditor: true };

/** A workbook: edited in the spreadsheet editor (see ../sheet). */
const SHEET: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = { ...NOTHING, editable: false, sheetEditor: true };

/** Audio or video: played in the media viewer (see ../media), with nothing to edit. */
const MEDIA: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = { ...NOTHING, editable: false, mediaViewer: true };

/** An HTML page shown as a page (see ../pages): nothing to edit; Document and Source open it to edit. */
const PAGE: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = { ...NOTHING, editable: false, pageViewer: true };

/** A deck: edited in the slides editor (see ../slides). */
const SLIDES: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = { ...NOTHING, editable: false, slidesEditor: true };

/** A vector drawing: looked at for now; the vector editor's tools come with it (see vector/). */
const VECTOR: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = { ...NOTHING, editable: false, vectorTools: true };

/** A picture opened as an image: looked at, and changed with the picture tools. */
const PICTURE: Omit<FormatProfile, 'kind' | 'label' | 'extensions' | 'mime'> = { ...NOTHING, editable: false, imageTools: true };

export const FORMATS: Record<DocumentKind, FormatProfile> = {
  docx: {
    ...RICH,
    kind: 'docx',
    get label() {
      return t('menus.format.docx');
    },
    math: true,
    extensions: ['.docx', '.docm', '.dotx', '.doc'],
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  odt: {
    ...RICH,
    kind: 'odt',
    get label() {
      return t('menus.format.odt');
    },
    extensions: ['.odt'],
    mime: 'application/vnd.oasis.opendocument.text',
  },
  rtf: {
    ...RICH,
    kind: 'rtf',
    get label() {
      return t('menus.format.rtf');
    },
    extensions: ['.rtf'],
    mime: 'application/rtf',
    trackChanges: false,
    comments: false,
  },
  html: {
    ...RICH,
    kind: 'html',
    get label() {
      return t('menus.format.html');
    },
    extensions: ['.html', '.htm'],
    mime: 'text/html',
    styles: ['Normal', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5', 'Heading 6', 'Quote', 'Code'],
    marks: [...ALL_MARKS, 'code'],
    pageLayout: false,
    comments: false,
    footnotes: false,
    trackChanges: false,
    codeBlocks: true,
  },
  // A book is read, not edited (its pages turn, and where it is being read follows the person: see reading.ts).
  // Convert To makes a document to edit from it.
  epub: {
    ...WEB,
    editable: false,
    kind: 'epub',
    get label() {
      return t('menus.format.epub');
    },
    extensions: ['.epub'],
    mime: 'application/epub+zip',
  },
  mhtml: {
    ...WEB,
    kind: 'mhtml',
    get label() {
      return t('menus.format.mhtml');
    },
    extensions: ['.mhtml', '.mht'],
    mime: 'multipart/related',
  },
  md: {
    ...NOTHING,
    kind: 'md',
    get label() {
      return t('menus.format.md');
    },
    extensions: ['.md', '.markdown'],
    mime: 'text/markdown',
    marks: ['bold', 'italic', 'strikethrough', 'code'],
    highlight: true,
    styles: ['Normal', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5', 'Heading 6', 'Quote', 'Code'],
    lists: true,
    indent: true,
    tables: true,
    links: true,
    // Kept in the file as CriticMarkup (see formats/markdown.ts).
    comments: true,
    codeBlocks: true,
    horizontalRule: true,
  },
  // CSV and TSV are edited in the grid too (see ../sheet/delimited.ts).
  csv: {
    ...SHEET,
    kind: 'csv',
    get label() {
      return t('menus.format.csv');
    },
    extensions: ['.csv'],
    mime: 'text/csv',
  },
  tsv: {
    ...SHEET,
    kind: 'tsv',
    get label() {
      return t('menus.format.tsv');
    },
    extensions: ['.tsv', '.tab'],
    mime: 'text/tab-separated-values',
  },
  tex: { ...MARKUP, kind: 'tex', label: 'LaTeX', extensions: ['.tex', '.latex'], mime: 'application/x-tex', marks: [...MARKUP_MARKS, 'underline', 'strikethrough'] },
  adoc: { ...MARKUP, kind: 'adoc', label: 'AsciiDoc', extensions: ['.adoc', '.asciidoc', '.asc'], mime: 'text/asciidoc', marks: [...MARKUP_MARKS, 'underline', 'strikethrough'] },
  rst: { ...MARKUP, kind: 'rst', label: 'reStructuredText', extensions: ['.rst', '.rest'], mime: 'text/x-rst' },
  mediawiki: { ...MARKUP, kind: 'mediawiki', label: 'MediaWiki Markup', extensions: ['.wiki', '.mediawiki'], mime: 'text/x-wiki', marks: [...MARKUP_MARKS, 'underline', 'strikethrough'] },
  eml: { ...WEB, kind: 'eml', get label() { return t('menus.format.eml'); }, extensions: ['.eml'], mime: 'message/rfc822' },
  ipynb: { ...MARKUP, kind: 'ipynb', label: 'Jupyter Notebook', extensions: ['.ipynb'], mime: 'application/x-ipynb+json', marks: [...MARKUP_MARKS, 'underline', 'strikethrough'] },
  textile: { ...MARKUP, kind: 'textile', label: 'Textile', extensions: ['.textile'], mime: 'text/x-textile', marks: [...MARKUP_MARKS, 'underline', 'strikethrough'] },
  org: { ...MARKUP, kind: 'org', label: 'Org Mode', extensions: ['.org'], mime: 'text/x-org', marks: [...MARKUP_MARKS, 'underline', 'strikethrough'] },
  typst: { ...MARKUP, kind: 'typst', label: 'Typst', extensions: ['.typ'], mime: 'text/x-typst', marks: [...MARKUP_MARKS, 'underline', 'strikethrough'] },
  docbook: { ...MARKUP, kind: 'docbook', label: 'DocBook', extensions: ['.dbk', '.docbook'], mime: 'application/docbook+xml', marks: [...MARKUP_MARKS, 'underline', 'strikethrough'] },
  jats: { ...MARKUP, kind: 'jats', label: 'JATS', extensions: ['.nxml', '.jats'], mime: 'application/xml', marks: [...MARKUP_MARKS, 'underline', 'strikethrough'] },
  // An e-book of sections, paragraphs, quotes and tables: no lists or code blocks.
  fb2: { ...MARKUP, kind: 'fb2', label: 'FictionBook', extensions: ['.fb2'], mime: 'application/x-fictionbook+xml', marks: ['bold', 'italic', 'strikethrough', 'code', 'superscript', 'subscript'], lists: false, codeBlocks: false },
  // An outline: headings and nested lists of plain text.
  opml: { ...NOTHING, kind: 'opml', label: 'OPML', extensions: ['.opml'], mime: 'text/x-opml', styles: ['Normal', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5', 'Heading 6'], lists: true, indent: true },
  xlsx: { ...SHEET, kind: 'xlsx', get label() { return t('menus.format.xlsx'); }, extensions: ['.xlsx', '.xlsm', '.xltx', '.xltm'], mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  audio: { ...MEDIA, kind: 'audio', get label() { return t('menus.format.audio'); }, extensions: AUDIO_EXTENSIONS, mime: 'audio/mpeg' },
  video: { ...MEDIA, kind: 'video', get label() { return t('menus.format.video'); }, extensions: VIDEO_EXTENSIONS, mime: 'video/mp4' },
  pptx: { ...SLIDES, kind: 'pptx', get label() { return t('menus.format.pptx'); }, extensions: ['.pptx', '.pptm', '.potx', '.potm', '.ppsx', '.ppsm'], mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  page: { ...PAGE, kind: 'page', get label() { return t('menus.format.html'); }, extensions: [], mime: 'text/html' },
  largetext: { ...LARGE_TEXT, kind: 'largetext', get label() { return t('menus.format.txt'); }, extensions: [], mime: 'text/plain' },
  png: { ...PICTURE, kind: 'png', get label() { return t('menus.format.png'); }, extensions: ['.png', '.bmp'], mime: 'image/png' },
  jpeg: { ...PICTURE, kind: 'jpeg', get label() { return t('menus.format.jpeg'); }, extensions: ['.jpg', '.jpeg', '.heic', '.heif'], mime: 'image/jpeg' },
  webp: { ...PICTURE, kind: 'webp', get label() { return t('menus.format.webp'); }, extensions: ['.webp'], mime: 'image/webp' },
  gif: { ...PICTURE, kind: 'gif', get label() { return t('menus.format.gif'); }, extensions: ['.gif'], mime: 'image/gif' },
  svg: { ...VECTOR, kind: 'svg', get label() { return t('menus.format.svg'); }, extensions: ['.svg'], mime: 'image/svg+xml' },
  svgz: { ...VECTOR, kind: 'svgz', get label() { return t('menus.format.svgz'); }, extensions: ['.svgz'], mime: 'image/svg+xml' },
  txt: {
    ...NOTHING,
    kind: 'txt',
    get label() {
      return t('menus.format.txt');
    },
    // The first is what a new text document is called; the rest are files that open as text and keep their own name.
    extensions: ['.txt', ...TEXT_EXTENSIONS.filter((e) => e !== 'txt').map((e) => `.${e}`)],
    mime: 'text/plain',
  },
  pdf: {
    ...NOTHING,
    kind: 'pdf',
    get label() {
      return t('menus.format.pdf');
    },
    extensions: ['.pdf'],
    mime: 'application/pdf',
    editable: false,
    // Its own pages take markup: highlights, underlines, strikeouts and notes.
    annotations: true,
    highlight: true,
    marks: ['underline', 'strikethrough'],
    comments: true,
  },
};

/** The formats a document can be converted to (File ▸ Convert To and the selector in the chrome), in order. */
export const CONVERT_ORDER: DocumentKind[] = ['docx', 'odt', 'rtf', 'html', 'epub', 'mhtml', 'pptx', 'xlsx', 'csv', 'tsv', 'tex', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'typst', 'docbook', 'jats', 'fb2', 'opml', 'eml', 'ipynb', 'png', 'jpeg', 'webp', 'gif', 'svg', 'svgz', 'pdf', 'md', 'txt'];

/** What a picture can be converted to: the picture types, and the document types that can hold it. */
export const PICTURE_CONVERT_ORDER: DocumentKind[] = ['png', 'jpeg', 'webp', 'gif', 'svg', 'svgz', 'docx', 'pdf'];

/** What a vector drawing can be converted to: the vector and picture types, and the document types that can hold a picture of it. */
export const VECTOR_CONVERT_ORDER: DocumentKind[] = ['svg', 'svgz', 'png', 'jpeg', 'webp', 'gif', 'docx', 'odt', 'rtf', 'html', 'pdf'];

/** The vector drawings' kinds. */
export const VECTOR_KINDS: readonly DocumentKind[] = ['svg', 'svgz'];

/** The pictures' kinds. */
export const PICTURE_KINDS: readonly DocumentKind[] = ['png', 'jpeg', 'webp', 'gif'];

/** How the format list is grouped: the popular formats first, then the rest by type. */
export const FORMAT_GROUPS: { id: 'popular' | 'documents' | 'web' | 'data' | 'markup' | 'images' | 'vector'; kinds: DocumentKind[] }[] = [
  { id: 'popular', kinds: ['docx', 'pdf', 'html', 'md', 'txt'] },
  { id: 'documents', kinds: ['odt', 'rtf', 'pptx', 'eml', 'ipynb'] },
  { id: 'web', kinds: ['epub', 'fb2', 'mhtml'] },
  { id: 'data', kinds: ['xlsx', 'csv', 'tsv'] },
  { id: 'markup', kinds: ['tex', 'typst', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'docbook', 'jats', 'opml'] },
  { id: 'images', kinds: ['png', 'jpeg', 'webp', 'gif'] },
  { id: 'vector', kinds: ['svg', 'svgz'] },
];

/** The group a format is listed under. */
export function formatGroup(kind: DocumentKind): (typeof FORMAT_GROUPS)[number]['id'] {
  return (FORMAT_GROUPS.find((g) => g.kinds.includes(kind)) ?? FORMAT_GROUPS[0]).id;
}

/** The kinds a document of this kind can be switched to, grouped and in order: the document's own group first (an image lists the other images first), then the popular formats and the rest (its own kind included, if it isn't one of them). */
export function convertTargets(kind: DocumentKind): DocumentKind[] {
  if (kind === 'largetext') return convertTargets('txt');
  if (kind === 'page') return convertTargets('html');
  const order = PICTURE_KINDS.includes(kind) ? PICTURE_CONVERT_ORDER : VECTOR_KINDS.includes(kind) ? VECTOR_CONVERT_ORDER : CONVERT_ORDER;
  const all = order.includes(kind) ? order : [...order, kind];
  const own = FORMAT_GROUPS.find((g) => g.kinds.includes(kind));
  const rank = (k: DocumentKind) => {
    const group = FORMAT_GROUPS.find((g) => g.kinds.includes(k));
    if (!group) return 999;
    const position = group === own ? -1 : FORMAT_GROUPS.indexOf(group);
    return position * 100 + group.kinds.indexOf(k);
  };
  return [...all].sort((a, b) => rank(a) - rank(b));
}

/** `convertTargets` split into its groups, in the same order: what every list of formats to switch to shows under its headings. */
export function convertGroups(kind: DocumentKind): { group: (typeof FORMAT_GROUPS)[number]['id']; kinds: DocumentKind[] }[] {
  const groups: { group: (typeof FORMAT_GROUPS)[number]['id']; kinds: DocumentKind[] }[] = [];
  for (const k of convertTargets(kind)) {
    const group = formatGroup(k);
    if (groups.at(-1)?.group !== group) groups.push({ group, kinds: [] });
    groups.at(-1)!.kinds.push(k);
  }
  return groups;
}

/** The kind of a file, from its name; `fallback` when the extension isn't one we know. */
export function kindFromName(name: string, fallback: DocumentKind = 'docx'): DocumentKind {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return fallback;
  const ext = name.slice(dot).toLowerCase();
  for (const profile of Object.values(FORMATS)) if (profile.extensions.includes(ext)) return profile.kind;
  return fallback;
}

/** Every extension, for a file picker's `accept`. */
export function acceptList(): string {
  return Object.values(FORMATS)
    .flatMap((f) => f.extensions)
    .join(',');
}

/** What can still be done with no document open: opening or making one, the account, and the app's own settings and views. */
const WITHOUT_DOCUMENT = new Set<Action['kind']>(['new', 'openToday', 'newChat', 'toggleChat', 'toggleChats', 'newChatPane', 'newRecording', 'newFolder', 'newProject', 'open', 'scripts', 'runScript', 'import', 'importFolder', 'openSample', 'openSaved', 'syncNow', 'signIn', 'signOut', 'subscribe', 'manageSubscription', 'clearLocalData', 'downloadAll', 'toggleFilesPanel', 'toggleFooter', 'toggleToolbars']);
const DIALOGS_WITHOUT_DOCUMENT = new Set<string>(['options', 'trash', 'vault', 'updates', 'searchAll']);

/** Whether the action means anything with no document open (after File › Close). */
export function worksWithoutDocument(action: Action): boolean {
  return action.kind === 'dialog' ? DIALOGS_WITHOUT_DOCUMENT.has(action.name) : WITHOUT_DOCUMENT.has(action.kind);
}

/** The documents that can hold live blocks (their markers: docs/architecture/formats.md, *Live blocks*). */
const LIVE_HOSTS = new Set<DocumentKind>(['docx', 'odt', 'md', 'html']);

/** The documents a live block can show part of: text (live/textSource.ts) and a PDF's form fields (live/pdfLive.ts). */
const LIVE_TEXT_SOURCES = new Set<DocumentKind>(['docx', 'odt', 'md', 'html', 'rtf', 'pdf']);

/**
 * The dialogs about the app and the account rather than the document (Options, Trash, the vault,
 * updates, searching every document): every kind of file has them, whatever its editor.
 */
const APP_DIALOGS = new Set<string>(['options', 'trash', 'vault', 'updates', 'searchAll']);

/** Whether a document of this format can express the action at all. */
export function formatAllows(profile: FormatProfile, action: Action): boolean {
  // A selection of cells, or a part of a text document (docs/live-blocks.md §9).
  if (action.kind === 'copyLiveLink') return !!profile.sheetEditor || LIVE_TEXT_SOURCES.has(profile.kind);
  // The spreadsheet editor: its own editing, undo, clipboard, find and sheet commands (printing and converting open the active sheet as a document first).
  if (profile.sheetEditor) {
    // A CSV or TSV file holds only values: pictures, shapes and text boxes would be lost on the next save.
    if (action.kind === 'sheet' && (profile.kind === 'csv' || profile.kind === 'tsv') && (action.op === 'insertPicture' || action.op === 'insertShape' || action.op === 'insertTextBox')) return false;
    switch (action.kind) {
      case 'print':
      case 'printPreview':
      case 'convert':
      case 'share':
      case 'toggleRead':
      case 'close':
      case 'undo':
      case 'redo':
      case 'cut':
      case 'copy':
      case 'paste':
      case 'selectAll':
      case 'insertText':
      case 'insertLink':
      case 'sheet':
      case 'setFont':
      case 'setFontSize':
      case 'growFont':
      case 'shrinkFont':
      case 'setColor':
      case 'setHighlight':
      case 'clearFormatting':
        return true;
      case 'toggleMark':
        return action.mark === 'bold' || action.mark === 'italic' || action.mark === 'underline' || action.mark === 'strikethrough';
      case 'setAlignment':
        return true;
      case 'dialog':
        return action.name === 'find' || action.name === 'replace' || action.name === 'goTo' || action.name === 'pageSetup' || action.name === 'versionHistory' || APP_DIALOGS.has(action.name);
    }
  }
  // An HTML file: page, document or source, wherever it is shown (the command shows only for one).
  if (action.kind === 'htmlView') return profile.kind === 'html' || !!profile.pageViewer || !!profile.textEditor;
  // Page view shows the page: what any file can do (close, share, download), and Document and Source to change it.
  if (profile.pageViewer) {
    switch (action.kind) {
      case 'close':
      case 'share':
      case 'toggleRead':
      case 'download':
      case 'downloadAll':
      case 'toggleFilesPanel':
      case 'openToday':
      case 'newFolder':
      case 'newProject':
      case 'toggleFooter':
      case 'toggleToolbars':
        return true;
      case 'dialog':
        return action.name === 'properties' || action.name === 'versionHistory' || APP_DIALOGS.has(action.name);
    }
    return worksWithoutDocument(action);
  }
  // The media viewer plays the file: its own playback commands, copying a link to the moment, and what any file can do (close, share, download).
  if (profile.mediaViewer) {
    switch (action.kind) {
      // The audio editor has its own editing, undo and clipboard.
      case 'audio':
      case 'undo':
      case 'redo':
      case 'cut':
      case 'copy':
      case 'paste':
      case 'selectAll':
        return profile.kind === 'audio';
      case 'media':
      case 'copyMomentLink':
      case 'close':
      case 'share':
      case 'toggleRead':
      case 'download':
      case 'downloadAll':
      case 'toggleFilesPanel':
      case 'openToday':
      case 'newFolder':
      case 'newProject':
      case 'toggleFooter':
      case 'toggleToolbars':
        return true;
      case 'dialog':
        return action.name === 'properties' || action.name === 'versionHistory' || APP_DIALOGS.has(action.name);
    }
    return worksWithoutDocument(action);
  }
  // The slides editor: its own shapes, text, undo and clipboard; its commands, and character and paragraph formatting of slide text.
  if (profile.slidesEditor) {
    switch (action.kind) {
      case 'print':
      case 'printPreview':
      case 'convert':
      case 'share':
      case 'toggleRead':
      case 'close':
      case 'undo':
      case 'redo':
      case 'cut':
      case 'copy':
      case 'paste':
      case 'selectAll':
      case 'insertText':
      case 'slides':
      case 'setFont':
      case 'setFontSize':
      case 'growFont':
      case 'shrinkFont':
      case 'setColor':
      case 'setHighlight':
      case 'clearFormatting':
      case 'setAlignment':
      case 'setLineSpacing':
      case 'toggleList':
      case 'indent':
        return true;
      case 'toggleMark':
        return action.mark !== 'code';
    }
  }
  // The text editor edits text and nothing else: no formatting or document properties (printing and converting open the file as a document first).
  if (profile.textEditor) {
    switch (action.kind) {
      case 'print':
      case 'printPreview':
      case 'convert':
      case 'share':
      case 'toggleRead':
      case 'close':
      case 'undo':
      case 'redo':
      case 'cut':
      case 'copy':
      case 'paste':
      case 'selectAll':
      case 'openSelection':
      case 'insertText':
      // A Markdown document's source is shown in the text editor: this goes back (the command shows only then).
      case 'toggleMarkdownSource':
        return true;
      case 'changeCase':
        return false;
      case 'dialog':
        return action.name === 'find' || action.name === 'replace' || action.name === 'goTo' || action.name === 'spelling' || action.name === 'thesaurus' || action.name === 'versionHistory' || APP_DIALOGS.has(action.name);
    }
  }
  switch (action.kind) {
    case 'import':
    case 'importFolder':
    case 'convert':
    case 'new':
    case 'newRecording':
    case 'newChat':
    case 'toggleChat':
    case 'toggleChats':
    case 'newChatPane':
    case 'openToday':
    case 'newFolder':
    case 'newProject':
    case 'open':
    case 'close':
    case 'openSample':
    case 'openSaved':
    case 'syncNow':
    case 'share':
    case 'toggleRead':
    case 'signIn':
    case 'signOut':
    case 'subscribe':
    case 'manageSubscription':
    case 'clearLocalData':
    case 'download':
    case 'downloadAll':
    case 'print':
    case 'printPreview':
    case 'zoom':
    case 'zoomBy':
    case 'togglePagesPanel':
    case 'toggleFilesPanel':
    case 'toggleFooter':
    case 'toggleToolbars':
      return true;
    // Pages and the text on them: a picture, a drawing and a text file in the text editor have no pages to lay out
    // another way, measure or space, and no paragraph marks to show; a workbook's grid and a deck's slides are laid out
    // by their own editors, which show none of them.
    case 'viewMode':
    case 'toggleGrid':
    case 'toggleRuler':
    case 'toggleCollapsePages':
    case 'toggleFormattingMarks':
      return !profile.imageTools && !profile.vectorTools && !profile.textEditor && !profile.sheetEditor && !profile.slidesEditor;
    case 'setFormMode':
      return profile.kind === 'pdf';
    case 'toggleMarkdownSource':
      return profile.kind === 'md';
    // Only the large-text editor has a selection of lines to open (answered above).
    case 'openSelection':
      return false;
    case 'image':
    case 'drawStyle':
      return profile.imageTools;
    case 'vector':
    case 'vectorStyle':
    case 'vectorGradient':
      return profile.vectorTools;
    case 'sheet':
      return profile.sheetEditor;
    case 'media':
    case 'audio':
    case 'copyMomentLink':
      return profile.mediaViewer;
    case 'slides':
      return !!profile.slidesEditor;
    // Headings and tables are a flowing document's, and only one whose format has them.
    case 'jump':
      if (profile.kind === 'pdf' || profile.imageTools || profile.vectorTools || profile.sheetEditor || profile.slidesEditor || profile.textEditor) return false;
      return action.to === 'table' ? profile.tables : profile.styles.length > 0;
    // Every document can be selected and copied from, a PDF's own pages too (which can't be cut from or pasted into: answered below).
    case 'copy':
    case 'selectAll':
      return true;
    case 'dialog':
      switch (action.name) {
        case 'find':
        case 'goTo':
        case 'searchAll':
        case 'wordCount':
        case 'options':
        case 'properties':
        case 'versionHistory':
        case 'trash':
        case 'vault':
        case 'updates':
          return true;
        case 'replace':
        case 'pasteSpecial':
        case 'spelling':
        case 'thesaurus':
        case 'dateTime':
          return profile.editable;
        case 'font':
          return profile.editable && (profile.fonts || profile.marks.length > 0);
        case 'paragraph':
          return profile.editable && (profile.alignment || profile.lineSpacing || profile.indent);
        case 'bulletsAndNumbering':
          return profile.editable && profile.lists;
        case 'bordersAndShading':
          return profile.editable && profile.borders;
        case 'columns':
        case 'tabs':
        case 'pageSetup':
        case 'pageNumbers':
          return profile.editable && profile.pageLayout;
        case 'styles':
          return profile.editable && profile.styles.length > 0;
      }
      return false;
  }
  if ((profile.imageTools || profile.vectorTools) && (action.kind === 'undo' || action.kind === 'redo')) return true;
  // A drawing cuts and pastes its shapes (vector/clipboard.ts); Copy is offered everywhere.
  if (profile.vectorTools && (action.kind === 'cut' || action.kind === 'paste')) return true;
  if (!profile.editable) {
    if (!profile.annotations) return false;
    switch (action.kind) {
      case 'undo':
      case 'redo':
      case 'setHighlight':
      case 'insertComment':
        return true;
      case 'toggleMark':
        return profile.marks.includes(action.mark);
    }
    return false;
  }
  switch (action.kind) {
    case 'undo':
    case 'redo':
    case 'cut':
    case 'paste':
    case 'insertText':
    case 'changeCase':
      return true;
    case 'toggleMark':
      return profile.marks.includes(action.mark);
    case 'setFont':
      return profile.fonts;
    case 'setFontSize':
    case 'growFont':
    case 'shrinkFont':
      return profile.fontSizes;
    case 'setColor':
      return profile.colors;
    case 'setHighlight':
      return profile.highlight;
    case 'clearFormatting':
    case 'formatPainter':
      return profile.marks.length > 0 || profile.fonts;
    case 'setStyle':
      return profile.styles.includes(action.style);
    case 'setAlignment':
      return profile.alignment;
    case 'setLineSpacing':
    case 'setParagraph':
      return profile.lineSpacing;
    case 'setFontDetails':
      return profile.fonts || profile.marks.length > 0;
    case 'setBorders':
      return profile.borders;
    case 'setTabs':
    case 'setPageNumbers':
      return profile.pageLayout;
    case 'setListFormat':
      return profile.lists;
    case 'setCharacterStyle':
    case 'saveStyle':
    case 'deleteStyle':
      return profile.styles.length > 0;
    case 'addBookmark':
    case 'deleteBookmark':
    case 'selectBookmark':
      return profile.bookmarks;
    case 'toggleList':
      return profile.lists;
    case 'indent':
      return profile.indent;
    case 'insertBreak':
      return action.break === 'line' || profile.pageLayout;
    case 'insertTable':
    case 'table':
      return profile.tables;
    case 'insertImage':
    case 'altText':
      return profile.images;
    // A Word document keeps the drawing's SVG beside its picture; a Markdown one embeds a drawing of its own.
    case 'insertDrawing':
      return (profile.kind === 'docx' && profile.images) || (profile.kind === 'md' && profile.links);
    case 'insertLink':
      return profile.links;
    case 'insertMath':
      return profile.math;
    case 'insertComment':
      return profile.comments;
    case 'insertFootnote':
      return profile.footnotes;
    case 'insertBookmark':
      return profile.bookmarks;
    // The formats that hold live blocks (docs/live-blocks.md §3).
    case 'insertLiveBlock':
      return LIVE_HOSTS.has(profile.kind);
    // A live PDF copy of a text document (docs/live-blocks.md §3).
    case 'livePdf':
      return LIVE_TEXT_SOURCES.has(profile.kind) && profile.kind !== 'pdf';
    // Scripts are the vault's, whatever is open.
    case 'scripts':
    case 'runScript':
      return true;
    case 'insertTextBox':
      return profile.pageLayout;
    case 'insertCodeBlock':
      return profile.codeBlocks;
    case 'insertHorizontalRule':
      return profile.horizontalRule;
    case 'toggleTrackChanges':
      return profile.trackChanges;
  }
}
