// The fonts cells are drawn in, on the page (as the large-text editor's are, textEditor/fonts.ts): a cell names a family,
// bold and italic, and gets our substitute for it (Calibri for Calibri, Carlito-like metrics; Aptos, Arial...). A face is
// fetched the first time a cell uses it; characters its font lacks come from its pages, then Calibri's, the script pages, then the CJK pages,
// the order documents use. Until something arrives it is left out, and `version` goes up when it comes.

import { FALLBACK_FAMILY, FontSet, MISSING_GLYPH, describeFace, emojiPageKey, emojiSequence, isCjk, isInvisible, showsMissing } from '@golemdocs/layout';
import type { CjkLang, FaceMetrics, ResolvedFont } from '@golemdocs/layout';
import { FONT_BASE } from '../layout/protocol.ts';
import type { AtlasLibrary, GpuFace } from '../webgl/text/gpuFace.ts';

/** A cell's font for the page's own text (the cell editor), as CSS. */
export interface CellCssFont {
  fontFamily: string;
  fontWeight: string;
  fontStyle: string;
}

export interface CellGlyph {
  face: GpuFace;
  font: ResolvedFont;
  metrics: FaceMetrics;
  glyph: number;
  visible: boolean;
  /** Advance in ems. */
  advance: number;
}

export class CellFonts {
  version = 0;
  private found = new Map<string, CellGlyph | null>();
  private loading = new Set<string>();
  private asked = new Set<number>();
  private queued = new Set<number>();
  /** Characters whose fonts are being fetched. */
  private fetching = new Set<number>();
  private timer = 0;

  private constructor(
    private readonly set: FontSet,
    private readonly atlases: AtlasLibrary,
    private readonly onLoad: () => void,
    private readonly lang: CjkLang,
  ) {}

  static async create(base: string, atlases: AtlasLibrary, onLoad: () => void, locale: string): Promise<CellFonts> {
    const root = new URL(base, location.href);
    const set = await FontSet.load(async (path) => {
      const response = await fetch(new URL(path, root));
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      return response.json();
    });
    const lang: CjkLang = locale.startsWith('zh-Hant') ? 'zh-Hant' : locale.startsWith('zh') ? 'zh-Hans' : locale.startsWith('ko') ? 'ko' : 'ja';
    set.defaultCjkLang = lang;
    const fonts = new CellFonts(set, atlases, onLoad, lang);
    // The default font (and its bold, for headers) are there before the first frame.
    await set.ensure([set.resolve({ font: FALLBACK_FAMILY }).face, set.resolve({ font: FALLBACK_FAMILY, bold: true }).face]);
    return fonts;
  }

  /** The resolved font of a cell's family and style, loading its face if it is not loaded yet (null until it is). */
  font(name: string, bold: boolean, italic: boolean): ResolvedFont | null {
    const font = this.set.resolve({ font: name, bold, italic });
    if (this.set.metrics(font.face)) return font;
    const key = font.key;
    if (!this.loading.has(key)) {
      this.loading.add(key);
      void this.set.ensure([font.face]).then(
        () => this.loaded(),
        () => undefined,
      );
    }
    return null;
  }

  metrics(font: ResolvedFont): FaceMetrics | undefined {
    return this.set.metrics(font.face);
  }

  /** Font files given to the browser, by path: the CSS family each has, and whether it has come. */
  private readonly web = new Map<string, { family: string; ready: boolean }>();

  private webFamily(font: ResolvedFont): string | null {
    const path = font.face.font;
    if (!path) return null;
    let entry = this.web.get(path);
    if (!entry) {
      const made = { family: `golem-cell-${this.web.size}`, ready: false };
      this.web.set(path, (entry = made));
      new FontFace(made.family, `url(${FONT_BASE}${path})`).load().then(
        (face) => {
          document.fonts.add(face);
          made.ready = true;
          this.onLoad();
        },
        () => undefined, // unreachable: the browser's own font is used
      );
    }
    return entry.ready ? entry.family : null;
  }

  /** The font files cells are drawn in, as a CSS font for the cell editor (the browser's own until they have loaded). */
  css(name: string, bold: boolean, italic: boolean): CellCssFont {
    const font = this.set.resolve({ font: name, bold, italic });
    const own = this.webFamily(font);
    const fallback = this.webFamily(this.set.resolve({ font: FALLBACK_FAMILY }));
    // A file is one face, declared regular: bold and italic are asked for only where the canvas makes them up too.
    const families = [own ?? JSON.stringify(name), fallback ?? FALLBACK_FAMILY, 'sans-serif'];
    return { fontFamily: families.join(', '), fontWeight: (own ? font.syntheticBold : bold) ? '700' : '400', fontStyle: (own ? font.syntheticItalic : italic) ? 'italic' : 'normal' };
  }

  /**
   * A character in a font, falling back as documents do; null while it is fetched (if any font could have it), and the
   * white square of a missing character once nothing that came has it.
   */
  glyph(font: ResolvedFont, codePoint: number): CellGlyph | null {
    // Direction marks, joiners and the like are never drawn, even where a font has a glyph for them.
    if (codePoint >= 0xad && isInvisible(codePoint)) return null;
    const key = `${font.key}:${codePoint}`;
    const hit = this.found.get(key);
    if (hit !== undefined) return hit;
    for (const candidate of this.candidates(font, codePoint)) {
      const metrics = this.set.metrics(candidate.face);
      if (!metrics) continue;
      const glyph = metrics.glyph(codePoint);
      if (glyph < 0) continue;
      const face = this.atlases.define(describeFace(metrics));
      if (!face) continue;
      const found: CellGlyph = { face, font: candidate, metrics, glyph, visible: metrics.visible[glyph] === 1, advance: metrics.advance(glyph) };
      this.found.set(key, found);
      return found;
    }
    if (!this.asked.has(codePoint)) {
      this.asked.add(codePoint);
      this.queued.add(codePoint);
      if (!this.timer) this.timer = window.setTimeout(() => void this.fetch(font), 0);
      return null;
    }
    // Asked for, and no font that came has it: a box shows something is there.
    if (codePoint !== MISSING_GLYPH && !this.queued.has(codePoint) && !this.fetching.has(codePoint) && showsMissing(codePoint)) return this.glyph(font, MISSING_GLYPH);
    return null;
  }

  private readonly emojiFound = new Map<string, CellGlyph | null>();
  private readonly emojiAsked = new Set<string>();

  /**
   * The color glyph of an emoji (the text of one whole sequence, from `emojiAt`), or null while its page loads (`version`
   * goes up when it comes) or if no page has it: then its characters are drawn one by one, as the text editor does.
   */
  emoji(text: string): CellGlyph | null {
    const hit = this.emojiFound.get(text);
    if (hit !== undefined) return hit;
    const sequence = emojiSequence(text);
    for (const font of this.set.emojiFonts()) {
      const metrics = this.set.metrics(font.face)!;
      const glyph = metrics.sequence(sequence);
      if (glyph < 0) continue;
      const face = this.atlases.define(describeFace(metrics));
      const found = face ? { face, font, metrics, glyph, visible: metrics.visible[glyph] === 1, advance: metrics.advance(glyph) } : null;
      this.emojiFound.set(text, found);
      return found;
    }
    if (this.emojiAsked.has(text)) this.emojiFound.set(text, null);
    else {
      this.emojiAsked.add(text);
      // Asked for again before the page comes (a cell measures, then places, its text), it is null; once the page is
      // here those answers go, so it is looked up afresh (and is null for good only if no page has it).
      const settle = () => {
        for (const [key, value] of this.emojiFound) if (value === null) this.emojiFound.delete(key);
        this.loaded();
      };
      this.set.ensureEmoji([emojiPageKey(sequence)]).then(settle, (e: unknown) => {
        console.warn('emoji for cells did not load', e);
        settle();
      });
    }
    return null;
  }

  private candidates(font: ResolvedFont, codePoint: number): ResolvedFont[] {
    const fallback = this.set.resolve({ font: FALLBACK_FAMILY });
    const list = [font, ...this.set.pageFonts(font.family.id, false, false), fallback, ...this.set.pageFonts(fallback.family.id, false, false), ...this.set.scriptFonts(false, false)];
    if (isCjk(codePoint)) list.push(...this.set.cjkFonts(this.lang, false, false));
    return list;
  }

  private async fetch(font: ResolvedFont): Promise<void> {
    this.timer = 0;
    const wanted = [...this.queued];
    this.queued = new Set();
    for (const cp of wanted) this.fetching.add(cp);
    try {
      const fallback = this.set.resolve({ font: FALLBACK_FAMILY });
      const cjk = wanted.filter(isCjk);
      await Promise.all([
        this.set.ensureFallbacks([font.family.id, fallback.family.id], wanted.filter((cp) => !isCjk(cp))),
        cjk.length ? this.set.ensureCjk(this.lang, cjk) : undefined,
      ]);
    } catch (e) {
      console.warn('fonts for cells did not load', e);
    }
    for (const cp of wanted) this.fetching.delete(cp);
    // Characters still missing stay missing (not asked again); found ones are looked up afresh.
    for (const key of [...this.found.keys()]) if (this.found.get(key) === null) this.found.delete(key);
    this.loaded();
  }

  private loaded(): void {
    this.found = new Map([...this.found].filter(([, v]) => v !== null));
    this.version++;
    this.onLoad();
  }
}
