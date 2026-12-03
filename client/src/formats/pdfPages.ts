// Opens a PDF as a stack of read-only PageLayouts: every glyph sits where the PDF puts it (the
// PDF font's own advances position each character), drawn from the font program the PDF embeds
// (pdfFaces.ts), or with our substitute MSDF faces where it embeds none.
// Pages are interpreted lazily, one layoutPage() call each. The page text stays unchanged; what
// can change is the layer of markup annotations over it (highlights, notes...: see
// @golemdocs/pdf annotations), which are drawn from the appearance streams they're given.

import { FontSet, PageLayout, isCjk, type GlyphList, type ImageItem, isHangul, langOfFontName, packColor, type CjkLang, type FaceMetrics, type ManifestFace, type ResolvedFont } from '@golemdocs/layout';
import { PdfDocument, applyAnnotations, applyEdits, applyFields, blockFromRuns, collectCharacters, collectFonts, encodePng, findBlocks, imageBytes, interpretPage, readAnnotations, readFields, scanPage, type Annotation, type ApplyResult, type Box, type FormField, type DisplayImage, type DisplayPath, type DisplayRect, type FontStyle, type PageDisplay, type GlyphRun, type PageObject, type PdfEdit, type TextBlock, type TextRun } from '@golemdocs/pdf';
import { drawingSvg, strokedTextPath, type DrawingGroup } from './pdfDrawings.ts';
import { PdfFaces } from './pdfFaces.ts';
import { pageCharacters, type PdfCharacter } from './pdfText.ts';
import type { EditFonts } from './pdfFonts.ts';

export type { PdfCharacter };

export interface PdfView {
  readonly pageCount: number;
  /** Problems found while opening and laying out pages (grows as pages are laid out). */
  readonly warnings: string[];
  /** A fresh layout of page `index` (zero-based), as a page with id `id` (default: the index). */
  layoutPage(index: number, id?: number): PageLayout;
  /** The markup annotations shown. */
  readonly annotations: readonly Annotation[];
  /** Shows these annotations instead (pages laid out afterwards show them). */
  setAnnotations(annotations: readonly Annotation[]): void;
  /** The form fields. Pages don't draw them: the app shows them as inputs over the page. */
  readonly fields: readonly FormField[];
  setFields(fields: readonly FormField[]): void;
  /** The edits made to the pages' own content (text changed, text boxes added). */
  readonly edits: readonly PdfEdit[];
  /** Shows these edits instead (pages laid out afterwards show them), and where each one's text now is. */
  setEdits(edits: readonly PdfEdit[]): ApplyResult;
  /** Where each applied edit's text is (user space), as of the last `setEdits`. */
  readonly editBoxes: ReadonlyMap<string, Box>;
  /** Loads a family's font file (for text set in it to be written into the file) and the file the page draws it with. */
  loadFont(family: string, bold: boolean, italic: boolean): Promise<void>;
  /** The font file the page's own face for `family` (or, with none, for a PDF font's look) comes from, to show text in the same font. */
  faceFile(family: string | undefined, look: { bold: boolean; italic: boolean; style?: FontStyle }): string | undefined;
  /** Loads the faces that stand in for characters an edit adds (in this kind of font, in all four styles). */
  ensureFonts(serif: boolean, mono: boolean): Promise<void>;
  /** Page `index`'s media box [x0 y0 x1 y1] in user space. */
  mediaBox(index: number): Box;
  /** The text of page `index` as it was in the file, whatever has been edited: its blocks and runs. */
  original(index: number): { blocks: TextBlock[]; runs: TextRun[]; objects: PageObject[] };
  /** The block of the original page made of these runs. */
  originalBlock(index: number, runs: readonly string[]): TextBlock | null;
  /** Page `index`'s characters, for selecting text. */
  characters(index: number): PdfCharacter[];
  /** Page coordinates (points from the top-left, y down) to the page's user space (y up). */
  toUser(index: number, x: number, y: number): [number, number];
  /** User space to page coordinates. */
  toPage(index: number, x: number, y: number): [number, number];
  /** Bytes of an image referenced by a laid-out page's `ImageItem.part`. */
  media(part: string): Promise<Uint8Array | null>;
}

const MAX_WARNINGS = 200;
const IMAGE_PART = 'pdf-image:';
/** A page's curves, slants and gradients between two images (or the ends of the page), drawn as one SVG picture. */
const VECTOR_PART = 'pdf-vector:';
/** What shows until a vector picture is drawn: nothing (a transparent pixel). */
const BLANK_PART = 'pdf-blank';

type Picture = { kind: 'image'; image: DisplayImage } | { kind: 'shapes'; group: DrawingGroup };

/**
 * A page's images and the shapes only a picture can draw (curves, slants, gradients: `vectorOnly`), in the order
 * the page paints them: the shapes between two images make one picture, framed to what they cover.
 */
export function pictures(display: PageDisplay): Picture[] {
  const out: Picture[] = [];
  let shapes: DisplayPath[] = [];
  const flush = () => {
    if (!shapes.length) return;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of shapes) [x0, y0, x1, y1] = [Math.min(x0, p.x0), Math.min(y0, p.y0), Math.max(x1, p.x1), Math.max(y1, p.y1)];
    [x0, y0, x1, y1] = [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(display.width, Math.ceil(x1)), Math.min(display.height, Math.ceil(y1))];
    if (x1 > x0 && y1 > y0) out.push({ kind: 'shapes', group: { frame: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, paths: shapes, behind: true } });
    shapes = [];
  };
  const painted: (DisplayImage | DisplayPath)[] = [...display.images, ...display.paths.filter((p) => p.vectorOnly)].sort((a, b) => a.order - b.order);
  for (const item of painted) {
    if ('subpaths' in item) {
      shapes.push(item);
      continue;
    }
    flush();
    out.push({ kind: 'image', image: item });
  }
  flush();
  return out;
}

/** Boxes on a page in square cells, for finding what overlaps a box without looking at them all. */
class BoxGrid {
  private readonly cells = new Map<string, { box: PageBox; order: number }[]>();

  private static *keys([x0, y0, x1, y1]: PageBox): Generator<string> {
    for (let cx = Math.floor(x0 / LAYER_CELL); cx <= Math.floor(x1 / LAYER_CELL); cx++) for (let cy = Math.floor(y0 / LAYER_CELL); cy <= Math.floor(y1 / LAYER_CELL); cy++) yield `${cx},${cy}`;
  }

  add(box: PageBox, order: number): void {
    if (!(box[2] > box[0]) || !(box[3] > box[1])) return;
    const entry = { box, order };
    for (const key of BoxGrid.keys(box)) {
      const list = this.cells.get(key);
      if (list) list.push(entry);
      else this.cells.set(key, [entry]);
    }
  }

  /** Whether one painted before (`side` -1) or after (1) `order` overlaps the box. */
  hit(box: PageBox, order: number, side: -1 | 1): boolean {
    for (const key of BoxGrid.keys(box)) for (const e of this.cells.get(key) ?? []) if ((e.order - order) * side > 0 && e.box[0] < box[2] && e.box[2] > box[0] && e.box[1] < box[3] && e.box[3] > box[1]) return true;
    return false;
  }
}

type PageBox = readonly [x0: number, y0: number, x1: number, y1: number];

/**
 * Sorts the page's rectangles into those drawn under its pictures, and those drawn over its pictures and text. A page is
 * drawn as rectangles, pictures (images and vector art), text, then rectangles again, so a rectangle painted over a picture
 * and then painted over in turn (a panel over a photo, with lettering on it) belongs with neither: it becomes one of the
 * shapes of the vector pictures, at its place in the painting order (a path added to `display.paths`). One over text stays
 * in front of it, whatever came after. Call it after `outlineText`, on every reading of a page.
 */
export function sortRects(display: PageDisplay): { under: DisplayRect[]; over: DisplayRect[] } {
  const boxOf = (r: DisplayRect): PageBox => [r.x, r.y, r.x + r.w, r.y + r.h];
  const pictures = new BoxGrid();
  const later = new BoxGrid();
  const painted: { box: PageBox; order: number }[] = [...display.images.map((i) => ({ box: i.shown, order: i.order })), ...display.paths.filter((p) => p.vectorOnly).map((p) => ({ box: [p.x0, p.y0, p.x1, p.y1] as const, order: p.order }))];
  const under: DisplayRect[] = [];
  const over: DisplayRect[] = [];
  if (!painted.length) {
    for (const r of display.rects) (r.over ? over : under).push(r);
    return { under, over };
  }
  for (const p of painted) {
    pictures.add(p.box, p.order);
    later.add(p.box, p.order);
  }
  for (const run of display.glyphRuns) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const g of run.glyphs) [x0, y0, x1, y1] = [Math.min(x0, g.x), Math.min(y0, g.y - run.size * 0.8), Math.max(x1, g.x + Math.abs(g.advance)), Math.max(y1, g.y + run.size * 0.2)];
    later.add([x0, y0, x1, y1], run.order);
  }
  // Those over a picture, or over another rectangle that is.
  const raised = new Set<DisplayRect>();
  for (const r of display.rects)
    if (pictures.hit(boxOf(r), r.order, -1)) {
      raised.add(r);
      pictures.add(boxOf(r), r.order);
    }
  // Of those, the ones painted over again by text, a picture, or another rectangle that is.
  const among = new Set<DisplayRect>();
  for (const r of [...display.rects].reverse())
    if (raised.has(r) && !r.overText && later.hit(boxOf(r), r.order, 1)) {
      among.add(r);
      later.add(boxOf(r), r.order);
    }
  for (const r of display.rects) {
    if (!among.has(r)) {
      (r.over || raised.has(r) ? over : under).push(r);
      continue;
    }
    const [x0, y0, x1, y1] = boxOf(r);
    display.paths.push({ subpaths: [{ pts: [x0, y0, x1, y0, x1, y1, x0, y1], closed: true }], fill: { color: r.color, alpha: r.alpha, evenOdd: false }, x0, y0, x1, y1, plain: true, over: r.over, order: r.order, vectorOnly: true });
  }
  return { under, over };
}

/** An image's place on the page: the part of it that shows, and which part of the picture that is. */
function placed(image: DisplayImage): Pick<ImageItem, 'x' | 'y' | 'width' | 'height' | 'crop'> {
  const [x0, y0, x1, y1] = image.shown;
  const cut = [x0 - image.x, y0 - image.y, image.x + image.w - x1, image.y + image.h - y1];
  if (cut.every((c) => c < 0.01)) return { x: image.x, y: image.y, width: image.w, height: image.h };
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0, crop: [cut[0] / image.w, cut[1] / image.h, 1 - cut[2] / image.w, 1 - cut[3] / image.h] };
}

/**
 * Adds the outlines of the page's stroked text (a halo round a caption, outlined lettering) to its shapes, so they
 * are drawn as vector pictures at their place in the painting order: the glyph atlases only fill. Returns the runs
 * that are only stroked and whose outline was made: they are not drawn as text too.
 */
export function outlineText(display: PageDisplay, faces: PdfFaces): Set<GlyphRun> {
  const outlinedOnly = new Set<GlyphRun>();
  for (const run of display.glyphRuns) {
    if (!run.stroke) continue;
    const path = strokedTextPath(run, (glyph) => faces.outline(run, glyph));
    if (!path) continue;
    display.paths.push(path);
    if (run.stroke.only) outlinedOnly.add(run);
  }
  return outlinedOnly;
}

/** Grid cell for finding the runs a run overlaps, points. */
const LAYER_CELL = 48;

/**
 * Each run with the layer it is drawn on (`PageLayout.glyphList`). Text is drawn a face at a time, so a run that covers text of
 * another font painted before it (a caption over the halo a second font draws round it, a word set over a drop cap) goes a layer
 * above that text; text in one font keeps its order on one layer. Most pages have no such overlap and stay on layer 0.
 */
export function textLayers(runs: readonly GlyphRun[]): [GlyphRun, number][] {
  const grid = new Map<string, { box: [number, number, number, number]; font: object; layer: number }[]>();
  const out: [GlyphRun, number][] = [];
  for (const run of runs) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const g of run.glyphs) [x0, y0, x1, y1] = [Math.min(x0, g.x), Math.min(y0, g.y - run.size * 0.8), Math.max(x1, g.x + Math.abs(g.advance)), Math.max(y1, g.y + run.size * 0.2)];
    // Shrunk a little, so that neighbours that only touch (words of a line in two fonts, lines set close) don't count.
    const inset = run.size * 0.1;
    [x0, y0, x1, y1] = [x0 + inset, y0 + inset, x1 - inset, y1 - inset];
    if (!(x1 > x0) || !(y1 > y0)) {
      out.push([run, 0]);
      continue;
    }
    const cells: string[] = [];
    for (let cx = Math.floor(x0 / LAYER_CELL); cx <= Math.floor(x1 / LAYER_CELL); cx++) for (let cy = Math.floor(y0 / LAYER_CELL); cy <= Math.floor(y1 / LAYER_CELL); cy++) cells.push(`${cx},${cy}`);
    let layer = 0;
    for (const cell of cells)
      for (const e of grid.get(cell) ?? []) {
        if (e.box[0] < x1 && e.box[2] > x0 && e.box[1] < y1 && e.box[3] > y0) layer = Math.max(layer, e.font === run.fontDict ? e.layer : e.layer + 1);
      }
    const entry = { box: [x0, y0, x1, y1] as [number, number, number, number], font: run.fontDict, layer };
    for (const cell of cells) {
      let list = grid.get(cell);
      if (!list) grid.set(cell, (list = []));
      list.push(entry);
    }
    out.push([run, layer]);
  }
  return out;
}

const LIGATURES: Record<string, string> = { ff: 'ﬀ', fi: 'ﬁ', fl: 'ﬂ', ffi: 'ﬃ', ffl: 'ﬄ', st: 'ﬆ' };

/** Which of our families stands in for a PDF font. */
function familyFor(fonts: FontSet, style: FontStyle): string {
  if (style.family && fonts.isKnown(style.family)) return style.family;
  // A font embedded from the app's own files is named for the open-source face the app draws it with (Carlito, Liberation Sans...).
  const own = style.family && fonts.families.find((f) => f.substitute.toLowerCase() === style.family.toLowerCase());
  if (own) return own.wordName;
  if (style.mono) return 'Courier New';
  if (style.serif) return 'Times New Roman';
  return 'Arial';
}

const isKana = (cp: number) => cp >= 0x3040 && cp <= 0x30ff;

/** Font names as PDFs write them (no spaces: "MicrosoftJhengHeiUIRegular", "DFHei-W5-WIN-BF"), by language. */
const PDF_CJK_NAMES: [RegExp, CjkLang][] = [
  [/jhenghei|mingliu|dfkai|kaiu|dfhei|dfming|twkai|pingfang(tc|hk)|(cjk|sans|serif)(tc|hk)|big5|-bf$/, 'zh-Hant'],
  [/simsun|simhei|nsimsun|yahei|kaiti|fangsong|dengxian|stsong|stheiti|stkaiti|pingfangsc|(cjk|sans|serif)sc|gb2312|gbk/, 'zh-Hans'],
  // Korean before Japanese: "Malgun Gothic".
  [/malgun|gulim|batang|dotum|gungsuh|(cjk|sans|serif)kr|nanum/, 'ko'],
  [/mincho|gothic|meiryo|hiragino|yugo|yumin|(cjk|sans|serif)jp|kozuka|kozmin|kozgo/, 'ja'],
];

/** The CJK language a PDF font is for: by its name, else by the characters it holds, else the app's. */
export function cjkLangOf(fonts: FontSet, name: string, codePoints: Iterable<number>): CjkLang {
  const byName = langOfFontName(name) ?? PDF_CJK_NAMES.find(([re]) => re.test(name.toLowerCase().replace(/[\s_]/g, '')))?.[1];
  if (byName) return byName;
  for (const cp of codePoints) {
    if (isHangul(cp)) return 'ko';
    if (isKana(cp)) return 'ja';
  }
  return fonts.defaultCjkLang;
}

interface FaceChoice {
  resolved: ResolvedFont;
  metrics: FaceMetrics | undefined;
}

/**
 * Opens a PDF. Throws PdfError for files that aren't PDFs and PasswordError/EncryptionError
 * for encrypted ones without the right password (exported by @golemdocs/pdf).
 */
export async function openPdfView(
  bytes: Uint8Array,
  fonts: FontSet,
  options: { password?: string; annotations?: readonly Annotation[]; fields?: readonly FormField[]; edits?: readonly PdfEdit[]; editFonts?: EditFonts } = {},
): Promise<PdfView> {
  const doc = PdfDocument.load(bytes, { password: options.password });
  let annotations: readonly Annotation[] = readAnnotations(doc);
  if (options.annotations) {
    applyAnnotations(doc, options.annotations);
    annotations = options.annotations;
  }
  let fields: readonly FormField[] = readFields(doc);
  if (options.fields) {
    applyFields(doc, options.fields);
    fields = options.fields;
  }
  let edits: readonly PdfEdit[] = [];
  let editBoxes: ReadonlyMap<string, Box> = new Map();
  if (options.edits?.length) {
    // Fonts the edits set text in are loaded first (applying them is not asynchronous).
    await options.editFonts?.ensure(options.edits);
    const applied = applyEdits(doc, options.edits, options.editFonts?.options);
    edits = options.edits;
    editBoxes = applied.boxes;
  }
  // The file's own text, for finding what a click hit: read from a second copy, which edits never touch.
  let pristine: PdfDocument | undefined;
  const originals = new Map<number, { blocks: TextBlock[]; runs: TextRun[]; objects: PageObject[] }>();
  const original = (index: number) => {
    let found = originals.get(index);
    if (!found) {
      pristine ??= PdfDocument.load(bytes, { password: options.password });
      const page = pristine.pages[index];
      const scan = page ? scanPage(page) : { runs: [], objects: [] };
      found = { blocks: findBlocks(scan.runs), runs: scan.runs, objects: scan.objects };
      originals.set(index, found);
    }
    return found;
  };
  const characterCache = new Map<number, PdfCharacter[]>();
  const warnings: string[] = [...doc.warnings];
  const seenWarnings = new Set(warnings);
  const warn = (message: string) => {
    if (warnings.length >= MAX_WARNINGS || seenWarnings.has(message)) return;
    seenWarnings.add(message);
    warnings.push(message);
  };

  // Face resolution is cached per (family, bold, italic); metrics load up front for every face
  // the pages' font resources will ask for, since layoutPage is synchronous.
  const choices = new Map<string, FaceChoice>();
  const choose = (style: FontStyle): FaceChoice => {
    const family = familyFor(fonts, style);
    const key = `${family}|${style.bold ? 1 : 0}${style.italic ? 1 : 0}`;
    let c = choices.get(key);
    if (!c) {
      const resolved = fonts.resolve({ font: family, bold: style.bold, italic: style.italic });
      c = { resolved, metrics: fonts.metrics(resolved.face) };
      choices.set(key, c);
    }
    if (!c.metrics) c.metrics = fonts.metrics(c.resolved.face);
    return c;
  };
  const fallbackStyle: FontStyle = { name: 'Arial', family: 'Arial', bold: false, italic: false, serif: false, mono: false, symbolic: false };
  const wanted = new Map<ManifestFace, true>();
  const want = (style: FontStyle) => wanted.set(fonts.resolve({ font: familyFor(fonts, style), bold: style.bold, italic: style.italic }).face, true);
  want(fallbackStyle);
  try {
    for (const style of collectFonts(doc)) want(style);
  } catch (e) {
    warn(`could not scan fonts (${(e as Error).message})`);
  }
  // Our faces are Latin: East Asian characters are drawn from the CJK pages of the font's language.
  // Their metrics load now, for the characters the fonts hold, since layoutPage is synchronous.
  const cjkLangs = new Map<string, CjkLang>();
  try {
    const byLang = new Map<CjkLang, Set<number>>();
    for (const { name, codePoints } of collectCharacters(doc)) {
      const cjk = [...codePoints].filter(isCjk);
      if (!cjk.length) continue;
      const lang = cjkLangOf(fonts, name, codePoints);
      cjkLangs.set(name, lang);
      const set = byLang.get(lang) ?? new Set<number>();
      for (const cp of cjk) set.add(cp);
      byLang.set(lang, set);
    }
    await Promise.all([...byLang].map(([lang, cps]) => fonts.ensureCjk(lang, cps)));
  } catch (e) {
    warn(`could not load East Asian fonts (${(e as Error).message})`);
  }
  await fonts.ensure(wanted.keys());
  const fallback = choose(fallbackStyle);

  // Characters the faces' core atlases lack are drawn from their extra pages or the script pages: loaded now too.
  const styleOf = new Map<string, FontStyle>();
  try {
    for (const style of collectFonts(doc)) styleOf.set(style.name, style);
    await Promise.all(
      collectCharacters(doc).flatMap(({ name, codePoints }) => {
        const style = styleOf.get(name) ?? fallbackStyle;
        const choice = choose(style);
        const missing = [...codePoints].filter((cp) => cp >= 0xa0 && !isCjk(cp) && !choice.metrics?.has(cp) && !fallback.metrics?.has(cp));
        if (!missing.length) return [];
        const styles = [{ bold: style.bold, italic: style.italic }];
        return [fonts.ensureFallbacks([choice.resolved.family.id, fallback.resolved.family.id], missing, styles)];
      }),
    );
  } catch (e) {
    warn(`could not load extra fonts (${(e as Error).message})`);
  }

  /** The loaded page that has a character the run's face lacks: its family's extra page, the fallback family's, a script page, then a CJK page for East Asian text. */
  const pageFace = (run: GlyphRun, cp: number): { resolved: ResolvedFont; metrics: FaceMetrics; glyph: number } | undefined => {
    const style = styleOf.get(run.name) ?? fallbackStyle;
    const pages = [...new Set([choose(style).resolved.family.id, fallback.resolved.family.id])].flatMap((id) => fonts.pageFonts(id, style.bold, style.italic));
    pages.push(...fonts.scriptFonts(style.bold, style.italic));
    if (isCjk(cp)) pages.push(...fonts.cjkFonts(cjkLangs.get(run.name) ?? cjkLangOf(fonts, run.name, [cp]), false, false));
    for (const resolved of pages) {
      const metrics = fonts.metrics(resolved.face);
      const glyph = metrics ? metrics.glyph(cp) : -1;
      if (metrics && glyph >= 0) return { resolved, metrics, glyph };
    }
    return undefined;
  };

  const embedded = new PdfFaces(doc);
  const images = new Map<string, DisplayImage>();
  const partById = new Map<string, string>();
  const bytesByPart = new Map<string, Promise<Uint8Array | null>>();
  /**
   * Each vector picture's page and place among that page's pictures. Its shapes are read again from the page when it
   * is first drawn, rather than kept: a long document of line art would hold hundreds of megabytes of them.
   * A page laid out again gets new parts (its old ones are forgotten).
   */
  const vectors = new Map<string, { page: number; group: number }>();
  const vectorParts = new Map<number, string[]>();
  let nextVector = 0;
  /** The last page whose vector pictures were read, kept while its pictures are drawn one after another. */
  let lastShapes: { page: number; groups: DrawingGroup[] } | undefined;
  const shapesOf = (index: number): DrawingGroup[] => {
    if (lastShapes?.page !== index) {
      const pdfPage = doc.pages[index];
      const display = pdfPage && interpretPage(pdfPage, { hideFields: true, paths: true, strips: false });
      if (display) {
        outlineText(display, embedded);
        sortRects(display);
      }
      lastShapes = { page: index, groups: display ? pictures(display).flatMap((item) => (item.kind === 'shapes' ? [item.group] : [])) : [] };
    }
    return lastShapes.groups;
  };

  const pushRun = (page: PageLayout, run: GlyphRun, layer = 0): void => {
    const choice = choose(run);
    const metrics = choice.metrics ?? fallback.metrics;
    const resolved = choice.metrics ? choice.resolved : fallback.resolved;
    // Made when a glyph needs it: a run drawn wholly from its own font has no stand-in list.
    let standIn: GlyphList | undefined;
    const list = (): GlyphList => (standIn ??= page.glyphList(resolved, metrics!, layer));
    const runColor = packColor(run.color, run.alpha);
    for (const g of run.glyphs) {
      // Text painted with a gradient: each glyph in its own color.
      const color = g.color === undefined ? runColor : packColor(g.color, run.alpha);
      // The font's own glyph, where its program has it (null: a blank one).
      const own = embedded.glyph(run, g.glyph);
      if (own !== undefined) {
        if (own) page.glyphList(own.font, own.metrics, layer).push(g.x, g.y, run.size, own.glyph, color);
        continue;
      }
      if (!metrics) continue;
      const cps = Array.from(g.unicode, (ch) => ch.codePointAt(0)!);
      if (cps.length === 1) {
        const glyph = metrics.glyph(cps[0]);
        if (glyph >= 0) {
          if (metrics.visible[glyph]) list().push(g.x, g.y, run.size, glyph, color);
        } else {
          const drawn = pageFace(run, cps[0]);
          if (drawn?.metrics.visible[drawn.glyph]) page.glyphList(drawn.resolved, drawn.metrics, layer).push(g.x, g.y, run.size, drawn.glyph, color);
        }
        continue;
      }
      const ligature = LIGATURES[g.unicode];
      if (ligature && metrics.has(ligature.codePointAt(0)!)) {
        list().push(g.x, g.y, run.size, metrics.glyph(ligature.codePointAt(0)!), color);
        continue;
      }
      // Several characters in one PDF glyph: share its advance in proportion to our glyph widths.
      const indices = cps.map((cp) => metrics.glyph(cp));
      const natural = indices.reduce((n, gi) => n + metrics.advance(gi) * run.size, 0);
      const scale = natural > 0 && g.advance > 0 ? g.advance / natural : 1;
      let x = g.x;
      indices.forEach((gi) => {
        if (gi >= 0 && metrics.visible[gi]) list().push(x, g.y, run.size, gi, color);
        x += metrics.advance(gi) * run.size * scale;
      });
    }
  };

  return {
    pageCount: doc.pageCount,
    warnings,

    get annotations() {
      return annotations;
    },

    setAnnotations(next: readonly Annotation[]): void {
      applyAnnotations(doc, next);
      annotations = next;
    },

    get fields() {
      return fields;
    },

    setFields(next: readonly FormField[]): void {
      applyFields(doc, next);
      fields = next;
    },

    get edits() {
      return edits;
    },

    get editBoxes() {
      return editBoxes;
    },

    setEdits(next: readonly PdfEdit[]): ApplyResult {
      const applied = applyEdits(doc, next, options.editFonts?.options);
      edits = next;
      editBoxes = applied.boxes;
      characterCache.clear();
      return applied;
    },

    original,

    async loadFont(family: string, bold: boolean, italic: boolean): Promise<void> {
      await options.editFonts?.load(family, bold, italic);
      // And the face the page draws it with.
      if (fonts.isKnown(family)) await fonts.ensure([fonts.resolve({ font: family, bold, italic }).face]);
    },

    faceFile(family: string | undefined, look: { bold: boolean; italic: boolean; style?: FontStyle }): string | undefined {
      if (family && options.editFonts?.path(family, look.bold, look.italic)) return options.editFonts.path(family, look.bold, look.italic);
      const style = look.style;
      if (!style) return undefined;
      return choose(style).resolved.face.font;
    },

    async ensureFonts(serif: boolean, mono: boolean): Promise<void> {
      const family = familyFor(fonts, { name: '', family: '', bold: false, italic: false, serif, mono, symbolic: false });
      const faces = [false, true].flatMap((bold) => [false, true].map((italic) => fonts.resolve({ font: family, bold, italic }).face));
      await fonts.ensure(faces);
    },

    mediaBox(index: number): Box {
      return doc.pages[index].mediaBox;
    },

    originalBlock(index: number, runs: readonly string[]): TextBlock | null {
      return blockFromRuns(original(index).runs, runs);
    },

    characters(index: number): PdfCharacter[] {
      let chars = characterCache.get(index);
      if (!chars) {
        chars = pageCharacters(doc, index);
        characterCache.set(index, chars);
      }
      return chars;
    },

    toUser(index: number, x: number, y: number): [number, number] {
      const page = doc.pages[index];
      // toDisplay is affine: invert it from three points.
      const [ox, oy] = page.toDisplay(0, 0);
      const [ax, ay] = page.toDisplay(1, 0);
      const [bx, by] = page.toDisplay(0, 1);
      const [a, b, c, d] = [ax - ox, ay - oy, bx - ox, by - oy];
      const det = a * d - b * c;
      const dx = x - ox;
      const dy = y - oy;
      return [(dx * d - dy * c) / det, (dy * a - dx * b) / det];
    },

    toPage(index: number, x: number, y: number): [number, number] {
      return doc.pages[index].toDisplay(x, y);
    },

    layoutPage(index: number, id = index): PageLayout {
      const pdfPage = doc.pages[index];
      if (!pdfPage) throw new RangeError(`no page ${index} (the document has ${doc.pageCount})`);
      let display;
      try {
        display = interpretPage(pdfPage, { hideFields: true, paths: true, strips: false });
      } catch (e) {
        warn(`page ${index + 1} could not be read (${(e as Error).message})`);
        return new PageLayout(id, 612, 792, 0, index + 1);
      }
      for (const w of display.warnings) warn(`page ${index + 1}: ${w}`);
      const page = new PageLayout(id, display.width, display.height, 0, index + 1);
      try {
        embedded.prepare(display.glyphRuns);
      } catch (e) {
        warn(`page ${index + 1}: embedded fonts could not be drawn (${(e as Error).message})`);
      }
      const outlinedOnly = outlineText(display, embedded);
      const { under, over } = sortRects(display);
      for (const r of under) page.background.push(r.x, r.y, r.w, r.h, packColor(r.color, r.alpha));
      for (const r of over) page.foreground.push(r.x, r.y, r.w, r.h, packColor(r.color, r.alpha));
      const layers = textLayers(display.glyphRuns.filter((run) => !outlinedOnly.has(run)));
      for (const [run, layer] of layers) pushRun(page, run, layer);
      if (lastShapes?.page === index) lastShapes = undefined;
      for (const part of vectorParts.get(index) ?? []) {
        vectors.delete(part);
        bytesByPart.delete(part);
      }
      const parts: string[] = [];
      vectorParts.set(index, parts);
      for (const item of pictures(display)) {
        if (item.kind === 'shapes') {
          const { frame } = item.group;
          const part = `${VECTOR_PART}${nextVector++}`;
          vectors.set(part, { page: index, group: parts.length });
          parts.push(part);
          page.images.push({ part: BLANK_PART, svg: part, x: frame.x, y: frame.y, width: frame.width, height: frame.height, behind: false });
          continue;
        }
        const image = item.image;
        let part = partById.get(image.id);
        if (!part) {
          part = IMAGE_PART + partById.size;
          partById.set(image.id, part);
          images.set(part, image);
        }
        page.images.push({ part, ...placed(image), behind: false });
      }
      return page;
    },

    media(part: string): Promise<Uint8Array | null> {
      let cached = bytesByPart.get(part);
      if (!cached && part === BLANK_PART) bytesByPart.set(part, (cached = Promise.resolve(encodePng(1, 1, 4, new Uint8Array(4)))));
      if (!cached && part.startsWith(VECTOR_PART)) {
        const at = vectors.get(part);
        cached = Promise.resolve().then(() => {
          const group = at && shapesOf(at.page)[at.group];
          return group ? new TextEncoder().encode(drawingSvg(group, doc)) : null;
        });
        bytesByPart.set(part, cached);
      }
      if (!cached) {
        const image = images.get(part);
        cached = Promise.resolve().then(() => {
          if (!image) return null;
          const out = imageBytes(doc, image);
          if (!out) warn(`image ${part} could not be decoded`);
          return out ? out.bytes : null;
        });
        bytesByPart.set(part, cached);
      }
      return cached;
    },
  };
}
