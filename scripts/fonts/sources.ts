// Open-source, metric-compatible substitutes for the fonts Word documents use most.
// "Metric-compatible" means every glyph has the same advance width as the Microsoft
// original, so lines break and pages paginate exactly as they do in Word.
//
// Every download is pinned by URL + sha256 so the atlases are reproducible.

import { SCRIPTS_GROUP } from '../../layout/src/fonts/scripts.ts';

/** msdf-atlas-gen is built from source at this commit (v1.4.0, msdfgen v1.13.0). */
export const MSDF_ATLAS_GEN = {
  repo: 'https://github.com/Chlumsky/msdf-atlas-gen',
  commit: '6148900d59423059bafde2f51a0cb303184404bd',
};

/** Atlas generation settings shared by every face. */
export const ATLAS = {
  /** MTSDF: RGB = multi-channel distance (sharp corners), A = true distance (bold/outline/glow). */
  type: 'mtsdf',
  /** Glyph size in the atlas, in pixels per em. */
  size: 48,
  /** Distance field range in atlas pixels. Larger = wider effects (outline, shadow) but less detail. */
  pxrange: 8,
  /** Top origin matches document space (y grows downward) and WebGL's default texture upload. */
  yOrigin: 'top',
} as const;

export type ArchiveId = keyof typeof ARCHIVES;

/** A file downloaded directly, or a path inside one of the archives below. */
export type FileRef = { url: string; sha256: string } | { archive: ArchiveId; path: string };

export interface FaceSpec {
  /** CSS-style weight: 300 light, 350 semilight, 400 regular, 600 semibold, 700 bold. */
  weight: number;
  italic: boolean;
  font: FileRef;
  /** The file PDFs embed, when it isn't `font` (which the atlas is made from): the math font's atlas comes from its OpenType/CFF file, PDFs embed the TrueType build (same glyph order, subsettable). */
  embed?: FileRef;
  /** Variation axis values, for variable fonts. */
  variations?: Record<string, number>;
}

/** Atlas generation settings for a family whose atlas differs from the shared ATLAS (the CJK pages). */
export interface AtlasOverride {
  /** `msdf` has no true-distance channel; the renderer only reads RGB, so text atlases don't need it. */
  type: 'msdf' | 'mtsdf';
  size: number;
  pxrange: number;
  /** Fixed atlas size in pixels; generation fails if the charset doesn't fit. Omitted: sized to fit. */
  dimensions?: [number, number];
}

export interface FamilySpec {
  /** Output directory name under public/fonts. */
  id: string;
  /** The Microsoft font name, as it appears in .docx files (w:rFonts). */
  wordName: string;
  /** The open-source family actually rendered. */
  substitute: string;
  license: string;
  licenseFile: FileRef;
  /** Other Word font names that map to a specific weight of this family. */
  aliases?: Record<string, number>;
  faces: FaceSpec[];
  /** Overrides ATLAS for this family. */
  atlas?: AtlasOverride;
  /** A file in charsets/ (msdf-atlas-gen syntax) instead of the default charset.txt, `rest`: every character charset.txt leaves out, or ranges of code points (inclusive). */
  charset?: string | readonly (readonly [number, number])[];
  /**
   * An atlas page: never chosen by name, only used to draw characters the document's own font lacks (see
   * ManifestFamily.page in layout/src/fonts/fontTypes.ts). Not offered in the font list. `group` is a CJK
   * language, the id of the family whose extra characters the page holds, or SCRIPTS_GROUP (other scripts and symbols).
   */
  page?: { group: string; order: number };
  /** For the extra page of a family: that family's id, whose font files (for PDFs) the page's faces share. */
  fontsOf?: string;
  /**
   * An OpenType math font: never chosen by name, used to lay out equations. Its atlas holds the glyphs
   * math needs (see MATH_RANGES and mathGlyphSet), including size variants and assembly pieces that
   * have no code point, and generation also writes math.json (the MATH table, in ems).
   */
  math?: boolean;
}

/** Unicode ranges of the characters an equation can use; a math font's atlas has these and what its MATH table refers to. */
export const MATH_RANGES: readonly (readonly [number, number])[] = [
  [0x20, 0x7e], // Basic Latin
  [0xa0, 0x17f], // Latin-1 and Latin Extended-A
  [0x300, 0x36f], // combining marks (accents)
  [0x370, 0x3ff], // Greek
  [0x2000, 0x206f], // general punctuation, spaces
  [0x2070, 0x209f], // super- and subscripts
  [0x20d0, 0x20ff], // combining marks for symbols
  [0x2100, 0x214f], // letterlike symbols
  [0x2190, 0x23ff], // arrows, math operators, technical
  [0x25a0, 0x25ff], // geometric shapes
  [0x27c0, 0x27ff], // misc math symbols A, supplemental arrows A
  [0x2900, 0x2aff], // supplemental arrows B, misc math symbols B, supplemental operators
  [0x1d400, 0x1d7ff], // math alphanumerics
];

export const ARCHIVES = {
  liberation: {
    url: 'https://github.com/liberationfonts/liberation-fonts/files/7261482/liberation-fonts-ttf-2.1.5.tar.gz',
    sha256: '7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0',
    format: 'tar.gz',
  },
  selawik: {
    url: 'https://github.com/microsoft/Selawik/releases/download/1.01/Selawik_Release.zip',
    sha256: '3f62c51e05e3b5a1e6241cf92a371f0be2ea1183aa87b30718bbd40832a8d423',
    format: 'zip',
  },
  libertinus: {
    url: 'https://github.com/alerque/libertinus/releases/download/v7.051/Libertinus-7.051.zip',
    sha256: '4d9be29b5cb380c35af8ba967abcc752ad1e07be1f738a9789c33e0dd7478c92',
    format: 'zip',
  },
  jetbrainsMono: {
    url: 'https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip',
    sha256: '6f6376c6ed2960ea8a963cd7387ec9d76e3f629125bc33d1fdcd7eb7012f7bbf',
    format: 'zip',
  },
} as const satisfies Record<string, { url: string; sha256: string; format: 'tar.gz' | 'zip' }>;

const GOOGLE_FONTS = 'https://raw.githubusercontent.com/google/fonts/23e54b51ddffbc7713c583748e3bd86f62b1fa4a/ofl';
const gf = (path: string, sha256: string): FileRef => ({ url: `${GOOGLE_FONTS}/${path}`, sha256 });
const lib = (file: string): FileRef => ({ archive: 'liberation', path: `liberation-fonts-ttf-2.1.5/${file}` });
const LIBERATION_LICENSE = lib('LICENSE');

const NOTO_LICENSE = '1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9';

/**
 * A CJK font as several atlas pages of at most 3,200 characters each (charsets/<lang>-<n>.txt, see
 * charsets.ts), so a document only downloads the pages holding characters it uses. One page is a
 * 2048 x 2048 texture; at 32 px/em with a 4 px range a glyph takes ~1,100 px, so kanji fill their cell, so a page holds ~3,300.
 * Only regular weight is generated: bold is synthesized, as for other families without one.
 */
function cjkPages(lang: 'ja' | 'zh-Hans' | 'zh-Hant' | 'ko', substitute: string, dir: string, file: string, sha256: string, pages: number): FamilySpec[] {
  return Array.from({ length: pages }, (_, i) => ({
    id: `${dir.replace('notosans', 'noto-sans-')}-${i + 1}`,
    wordName: `${substitute} (${i + 1})`,
    substitute,
    license: 'OFL-1.1',
    licenseFile: gf(`${dir}/OFL.txt`, NOTO_LICENSE),
    faces: [{ weight: 400, italic: false, font: gf(`${dir}/${file}`, sha256), variations: { wght: 400 } }],
    atlas: { type: 'msdf' as const, size: 32, pxrange: 4, dimensions: [2048, 2048] as [number, number] },
    charset: `${lang}-${i + 1}.txt`,
    page: { group: lang, order: i },
  }));
}

/**
 * A family and its extra page: the rest of the characters its font has (Latin extensions, symbols, scripts
 * the core charset leaves out), in a second atlas loaded only for a document that uses one of them.
 * The core atlas stays the size every document pays for.
 */
function withExtras(family: FamilySpec): FamilySpec[] {
  return [
    family,
    {
      ...family,
      id: `${family.id}-extra`,
      wordName: `${family.wordName} (extra)`,
      aliases: undefined,
      charset: 'rest',
      page: { group: family.id, order: 0 },
      fontsOf: family.id,
    },
  ];
}

interface ScriptPage {
  /** The font's folder in Google Fonts, its file there, and the sha256 of the file and of its OFL.txt. */
  dir: string;
  file: string;
  sha256: string;
  license: string;
  /** A font split into several pages (a big symbol font), so one arrow doesn't fetch its whole atlas: which one, and its ranges. */
  part?: number;
  ranges?: readonly (readonly [number, number])[];
}

/**
 * The script pages (SCRIPTS_GROUP): symbols, and the writing systems no family's font has (Arabic, Hebrew, Thai,
 * the Indic scripts, Armenian...), each a Noto Sans font as a page holding every character it has beyond Latin
 * (which the fallback family's core atlas always has). They are the last fallback before the CJK and emoji pages, for
 * any run whatever its font, and each loads only for a document that uses one of its characters. Regular weight only:
 * bold and italic are synthesized. Order decides which page draws a character two of them have: the symbol fonts first.
 */
const SCRIPT_PAGES: ScriptPage[] = [
  { dir: 'notosansmath', file: 'NotoSansMath-Regular.ttf', sha256: '3f495fe933c06786e4d5f6d86b8ee70b6753a68ee3b9d87528726de0f6e2c47d', license: '403a95275b469061b7d4371c328e0ada3bc7d63328abe2e88aad5cd243b2fe21', part: 1, ranges: [[0x2000, 0x22ff]] },
  { dir: 'notosansmath', file: 'NotoSansMath-Regular.ttf', sha256: '3f495fe933c06786e4d5f6d86b8ee70b6753a68ee3b9d87528726de0f6e2c47d', license: '403a95275b469061b7d4371c328e0ada3bc7d63328abe2e88aad5cd243b2fe21', part: 2, ranges: [[0x2300, 0x2bff]] },
  { dir: 'notosansmath', file: 'NotoSansMath-Regular.ttf', sha256: '3f495fe933c06786e4d5f6d86b8ee70b6753a68ee3b9d87528726de0f6e2c47d', license: '403a95275b469061b7d4371c328e0ada3bc7d63328abe2e88aad5cd243b2fe21', part: 3, ranges: [[0x1d400, 0x1d7ff], [0x1ee00, 0x1eeff]] },
  { dir: 'notosanssymbols', file: 'NotoSansSymbols%5Bwght%5D.ttf', sha256: 'f7e7e04b4a24b6c78893d50cbfd2b2f6cae49617ab047bfef668d252adb128f7', license: 'b118dd41337806a5d4797052c77caf3bd096aed783e5eb21b4d11154351e1ac0' },
  { dir: 'notosanssymbols2', file: 'NotoSansSymbols2-Regular.ttf', sha256: '7d5fb73b7ca67a6798101741f5d280a3d016a56a197afcd4199dbb57b4b82a21', license: 'b118dd41337806a5d4797052c77caf3bd096aed783e5eb21b4d11154351e1ac0', part: 1, ranges: [[0x2000, 0x2bff]] },
  { dir: 'notosanssymbols2', file: 'NotoSansSymbols2-Regular.ttf', sha256: '7d5fb73b7ca67a6798101741f5d280a3d016a56a197afcd4199dbb57b4b82a21', license: 'b118dd41337806a5d4797052c77caf3bd096aed783e5eb21b4d11154351e1ac0', part: 2, ranges: [[0x2c00, 0xd7ff], [0xe000, 0x10ffff]] },
  { dir: 'notosansarabic', file: 'NotoSansArabic%5Bwdth,wght%5D.ttf', sha256: '63111b5b2e074dd48cc67692e0a2726d86ee94c1c37fe8598257b7b4e87e869e', license: '07fc70bfeb985cc1a87a8587d0a0c80bab11c86c9dc3fd95b6f0cb332f983e96' },
  { dir: 'notosanshebrew', file: 'NotoSansHebrew%5Bwdth,wght%5D.ttf', sha256: '7ef36a2c3593758cdb622e1bdef4f84523e92fbc3ccc667438dd80ff54c2de88', license: '9b9fe028b5ba74d231659a1bbaf0ed09b11e759d1ca6a070999e16d151616b47' },
  { dir: 'notosansthai', file: 'NotoSansThai%5Bwdth,wght%5D.ttf', sha256: '5a1c559bb539583c8a1fd99d1c5b9491e5e14478c9cd2bd0970d5c3096cc9ef8', license: '2e98fd23a52d253db8612cd5942c8f2ff4111b21d2367050fdca91d8ccc374a0' },
  { dir: 'notosanslao', file: 'NotoSansLao%5Bwdth,wght%5D.ttf', sha256: '9608b94603a82d09a8038946f9775242f99e3b3459b7f1e4d5b335b578cd7ab3', license: 'a42993999944845fb5af693ea678a372a053db1f0981d55e911dcfa9d330f279' },
  { dir: 'notosanskhmer', file: 'NotoSansKhmer%5Bwdth,wght%5D.ttf', sha256: 'f37a8431a0c5d5ed2f81a767417546aca576a81fb7eff9c924d46aecf828f2ca', license: 'be0407f060aea48787ff9e75d8d3aedef70aef113b3ce9aca26fdaacd10b1870' },
  { dir: 'notosansmyanmar', file: 'NotoSansMyanmar%5Bwdth,wght%5D.ttf', sha256: '7abbbfbe2514105d7ce94937aee3feb2ba89b73a256c8b77b5866bd9b83e32ec', license: '246a75859267af7da466823969d2e2b407ed8455ee5f74f4c8d63d8783be9b57' },
  { dir: 'notosansdevanagari', file: 'NotoSansDevanagari%5Bwdth,wght%5D.ttf', sha256: '14ec4af41f27482216d1c2229f417ff9b1425e1babb014e57d1d40d03229853e', license: 'a216f6f8d85c7228093e0ee5e258d9d377e6671f68acb4db1930b29583d0f331' },
  { dir: 'notosansbengali', file: 'NotoSansBengali%5Bwdth,wght%5D.ttf', sha256: 'dcd42978094e584a849c84a51450eeac40c8826057d566ea6d4b9627a403a05a', license: '754f0e221aa7d5a915489f3bf1f20fe53ddc35ab2834a4d91656d78f9622de70' },
  { dir: 'notosansgurmukhi', file: 'NotoSansGurmukhi%5Bwdth,wght%5D.ttf', sha256: '1e6f728fa620e566f842d81e220265813faa12771214765d289c98e035adc5f2', license: '3f7451b7e2c8381be0c5712f7b0dd5c2d75fe787ae16a99f18b7fa45627a0fde' },
  { dir: 'notosansgujarati', file: 'NotoSansGujarati%5Bwdth,wght%5D.ttf', sha256: '9901d8552f1dd5d2c50dbd4caa6f6e174e74e8264f06594ab259ae6e7b1ac428', license: 'c0b88977aa18b5e4fd05d646d560da89fde61b6581fa4507cb00dd90bd1bf7d4' },
  { dir: 'notosanstamil', file: 'NotoSansTamil%5Bwdth,wght%5D.ttf', sha256: 'aa3a9b321f4b0bb2c40203ffbde9af89713227866e0e13f76e5b9eeea727cf88', license: 'f8ff8ce7d0a81bf8d5e121c635ef027250c531f2fd37d5988b8dd6e45f19d7f1' },
  { dir: 'notosanstelugu', file: 'NotoSansTelugu%5Bwdth,wght%5D.ttf', sha256: 'e618af7bf999df192ed4f388eba2e563f2b5015034e9cbb317b5bd793bd7334d', license: '481c72a8f1b4f645a7e6b10326be41b2da2c15cb470ff48a07fab773eed00102' },
  { dir: 'notosanskannada', file: 'NotoSansKannada%5Bwdth,wght%5D.ttf', sha256: 'cca4f3b3a8cb12fb261f1b43baf5d2f7f59d90fe123d41f0065ed3a183997ec9', license: '9d49a4e56df9b36403b139f48bf07fd87cc5e716cb3203c54b04b674adb16238' },
  { dir: 'notosansmalayalam', file: 'NotoSansMalayalam%5Bwdth,wght%5D.ttf', sha256: '312e0e7c3cc15fa09eb42a8f749eeb246b593ed420e3c81aafe8d910c3a6fb56', license: '1df18163a0bf60f02131401ba1609df90051f40c4047684dda1c8a2e9586f7f2' },
  { dir: 'notosanssinhala', file: 'NotoSansSinhala%5Bwdth,wght%5D.ttf', sha256: '9bd93e407a278075be403324063bc94a7e306c44de4df81214e932330c22eecf', license: '2d6f7c43bce61f4b1919379f901bc613484f5285f520b6d29bb7c1f31b17e841' },
  { dir: 'notosansarmenian', file: 'NotoSansArmenian%5Bwdth,wght%5D.ttf', sha256: '0870908d8318435a5daf1cd280ae15063f990cd9ad60f3e94c734ce9e1ffef71', license: '0468358b316f69f405b55cadf8a8314e16e3610b8feaad96772bd5d968112d02' },
  { dir: 'notosansgeorgian', file: 'NotoSansGeorgian%5Bwdth,wght%5D.ttf', sha256: 'dc591156f36842d38996c4a7a17fee9bb58e45da3e2cac7a31b7d33de700adb9', license: '8c02263c5d73d40544f9ed91e30c4e947407057a3cc430d7b786189aeceff6df' },
  { dir: 'notosansethiopic', file: 'NotoSansEthiopic%5Bwdth,wght%5D.ttf', sha256: '0dbccc00b22d180ebd6a4bd8a733918a29e709fa6798023adc3e6cd40da65077', license: '72606b23f312cb25973958f2892d4d2c2012deabadbf0f763232624a9649fc69' },
];

/** Every character beyond Latin and its extensions (surrogates aside): what a script page holds unless it says. */
const BEYOND_LATIN = [[0x250, 0xd7ff], [0xe000, 0x10ffff]] as const;

function scriptPages(): FamilySpec[] {
  return SCRIPT_PAGES.map(({ dir, file, sha256, license, part, ranges }, order) => {
    const substitute = decodeURIComponent(file).replace(/(-Regular)?(\[.*\])?\.ttf$/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2');
    return {
      id: `${dir.replace('notosans', 'noto-sans-')}${part ? `-${part}` : ''}`,
      wordName: `${substitute} (${part ?? 'page'})`,
      substitute,
      license: 'OFL-1.1',
      licenseFile: gf(`${dir}/OFL.txt`, license),
      faces: [{ weight: 400, italic: false, font: gf(`${dir}/${file}`, sha256), ...(file.includes('%5B') ? { variations: { wght: 400 } } : {}) }],
      // The renderer reads only RGB, so no true-distance channel; a little smaller than the core atlases, as these are big.
      atlas: { type: 'msdf' as const, size: 40, pxrange: 6 },
      charset: ranges ?? BEYOND_LATIN,
      page: { group: SCRIPTS_GROUP, order },
    };
  });
}

export const FAMILIES: FamilySpec[] = [
  ...withExtras({
    id: 'calibri',
    wordName: 'Calibri',
    substitute: 'Carlito',
    license: 'OFL-1.1',
    licenseFile: gf('carlito/OFL.txt', '58402f82a7c332a700294988fe7554fbb0a63a8d27ccc1ee3bbc640311990a00'),
    faces: [
      { weight: 400, italic: false, font: gf('carlito/Carlito-Regular.ttf', 'f6418f708baede9789daef5d458c0f53d2a888af9820e8062934e504fedc6595') },
      { weight: 700, italic: false, font: gf('carlito/Carlito-Bold.ttf', 'bb5d20f79b82599ec72983597437373a80f2d2085fa91fc144fd74e876a594db') },
      { weight: 400, italic: true, font: gf('carlito/Carlito-Italic.ttf', '0b019225e58d702bfedcbd35c21696769f8ee115cb6343f84c2f240312450d1c') },
      { weight: 700, italic: true, font: gf('carlito/Carlito-BoldItalic.ttf', 'b32928186c119599e03ca6a1ffc680fdcb7fac95772f4b95d989cf6cd3861517') },
    ],
  }),
  ...withExtras({
    id: 'cambria',
    wordName: 'Cambria',
    substitute: 'Caladea',
    license: 'OFL-1.1',
    licenseFile: gf('caladea/OFL.txt', 'ccdab61d371d8c8683a128a92cd7d498dbdb1d37689f7cb21f1bf6b16658d213'),
    faces: [
      { weight: 400, italic: false, font: gf('caladea/Caladea-Regular.ttf', 'f1e899278b7b4491aba5b6a8253c4b04c050cc59b21865be5c37559a775153cd') },
      { weight: 700, italic: false, font: gf('caladea/Caladea-Bold.ttf', 'ae3cb2dcbc925809dd29d2a44e9802211cab66be541bacbfc9c08c74b27c3742') },
      { weight: 400, italic: true, font: gf('caladea/Caladea-Italic.ttf', '4359a8e24f748b6447b1ff6d7a174febe70961d29f8bb8634b56dacd740a3deb') },
      { weight: 700, italic: true, font: gf('caladea/Caladea-BoldItalic.ttf', 'ccabaa7b7e2fdf253d2b1a5fa699dd8a3df8d835a9eb285ad82631a677eb76c0') },
    ],
  }),
  ...withExtras({
    id: 'arial',
    wordName: 'Arial',
    substitute: 'Liberation Sans',
    license: 'OFL-1.1',
    licenseFile: LIBERATION_LICENSE,
    faces: [
      { weight: 400, italic: false, font: lib('LiberationSans-Regular.ttf') },
      { weight: 700, italic: false, font: lib('LiberationSans-Bold.ttf') },
      { weight: 400, italic: true, font: lib('LiberationSans-Italic.ttf') },
      { weight: 700, italic: true, font: lib('LiberationSans-BoldItalic.ttf') },
    ],
  }),
  ...withExtras({
    id: 'times-new-roman',
    wordName: 'Times New Roman',
    substitute: 'Liberation Serif',
    license: 'OFL-1.1',
    licenseFile: LIBERATION_LICENSE,
    faces: [
      { weight: 400, italic: false, font: lib('LiberationSerif-Regular.ttf') },
      { weight: 700, italic: false, font: lib('LiberationSerif-Bold.ttf') },
      { weight: 400, italic: true, font: lib('LiberationSerif-Italic.ttf') },
      { weight: 700, italic: true, font: lib('LiberationSerif-BoldItalic.ttf') },
    ],
  }),
  ...withExtras({
    id: 'courier-new',
    wordName: 'Courier New',
    substitute: 'Liberation Mono',
    license: 'OFL-1.1',
    licenseFile: LIBERATION_LICENSE,
    faces: [
      { weight: 400, italic: false, font: lib('LiberationMono-Regular.ttf') },
      { weight: 700, italic: false, font: lib('LiberationMono-Bold.ttf') },
      { weight: 400, italic: true, font: lib('LiberationMono-Italic.ttf') },
      { weight: 700, italic: true, font: lib('LiberationMono-BoldItalic.ttf') },
    ],
  }),
  ...withExtras({
    // The default monospace (plain text, Markdown code, code blocks, large text files): every glyph is 0.6 em wide, like Courier New.
    id: 'jetbrains-mono',
    wordName: 'JetBrains Mono',
    substitute: 'JetBrains Mono',
    license: 'OFL-1.1',
    licenseFile: { archive: 'jetbrainsMono', path: 'OFL.txt' },
    // JetBrains' static builds, not Google Fonts' variable font: its outlines overlap (the 8 is two contours that each
    // cross themselves), which msdf-atlas-gen cannot turn into a distance field. The static ones have overlaps removed.
    faces: [
      { weight: 400, italic: false, font: { archive: 'jetbrainsMono', path: 'fonts/ttf/JetBrainsMono-Regular.ttf' } },
      { weight: 700, italic: false, font: { archive: 'jetbrainsMono', path: 'fonts/ttf/JetBrainsMono-Bold.ttf' } },
      { weight: 400, italic: true, font: { archive: 'jetbrainsMono', path: 'fonts/ttf/JetBrainsMono-Italic.ttf' } },
      { weight: 700, italic: true, font: { archive: 'jetbrainsMono', path: 'fonts/ttf/JetBrainsMono-BoldItalic.ttf' } },
    ],
  }),
  ...withExtras({
    id: 'georgia',
    wordName: 'Georgia',
    substitute: 'Gelasio',
    license: 'OFL-1.1',
    licenseFile: gf('gelasio/OFL.txt', 'b393cb01867c919b44381512120dc3e4c954c7b47e2035c405f3a324799a4d29'),
    faces: (() => {
      const upright = gf('gelasio/Gelasio%5Bwght%5D.ttf', '4daecea457258c9ebeb8bc99ed3fd24353618bfad3ea4b93fa0b5d0468fc04e4');
      const italic = gf('gelasio/Gelasio-Italic%5Bwght%5D.ttf', '52559e845a4d33514e5f93bb9ae7dbeae1894a53f2c565a15f18af40cd337c09');
      return [
        { weight: 400, italic: false, font: upright, variations: { wght: 400 } },
        { weight: 700, italic: false, font: upright, variations: { wght: 700 } },
        { weight: 400, italic: true, font: italic, variations: { wght: 400 } },
        { weight: 700, italic: true, font: italic, variations: { wght: 700 } },
      ];
    })(),
  }),
  {
    // Selawik has no italics; Word-style synthetic oblique will be needed for Segoe UI italic.
    id: 'segoe-ui',
    wordName: 'Segoe UI',
    substitute: 'Selawik',
    license: 'OFL-1.1',
    licenseFile: {
      url: 'https://raw.githubusercontent.com/microsoft/Selawik/89362e84731d1f5777fa078fd4d5ebbd339e4378/LICENSE.txt',
      sha256: '77b7c2506d4efb22e09c8ccf10159f4956eab3ef7c007fef95de136bcf45300c',
    },
    aliases: { 'Segoe UI Light': 300, 'Segoe UI Semilight': 350, 'Segoe UI Semibold': 600 },
    faces: [
      { weight: 300, italic: false, font: { archive: 'selawik', path: 'selawkl.ttf' } },
      { weight: 350, italic: false, font: { archive: 'selawik', path: 'selawksl.ttf' } },
      { weight: 400, italic: false, font: { archive: 'selawik', path: 'selawk.ttf' } },
      { weight: 600, italic: false, font: { archive: 'selawik', path: 'selawksb.ttf' } },
      { weight: 700, italic: false, font: { archive: 'selawik', path: 'selawkb.ttf' } },
    ],
  },
  {
    // No italics; synthetic oblique needed, as Word itself does for Comic Sans MS italic.
    id: 'comic-sans-ms',
    wordName: 'Comic Sans MS',
    substitute: 'Comic Relief',
    license: 'OFL-1.1',
    licenseFile: gf('comicrelief/OFL.txt', '009b3056cef5c9bcaff872bfb0e27fa4a0f8cc6f6984cc490caf5618748d766b'),
    faces: [
      { weight: 400, italic: false, font: gf('comicrelief/ComicRelief-Regular.ttf', '9ef4958ab06385d91f635f83a15569786b243f9d010cfb3f9a5cdda593c7bc22') },
      { weight: 700, italic: false, font: gf('comicrelief/ComicRelief-Bold.ttf', '33aee007212b696afd57d50c901135cd723cd188f7ad98f3a1c572ea64e8f0d5') },
    ],
  },
  {
    // The OpenType (CFF) file has the MATH and GSUB tables the release's TrueType build lacks, so the atlas and
    // math.json come from it. The two builds have the same glyphs in the same order, so PDFs embed the TrueType
    // one (and subset it), addressing glyphs by their index.
    id: 'libertinus-math',
    wordName: 'Libertinus Math',
    substitute: 'Libertinus Math',
    license: 'OFL-1.1',
    licenseFile: { archive: 'libertinus', path: 'Libertinus-7.051/OFL.txt' },
    faces: [
      {
        weight: 400,
        italic: false,
        font: { archive: 'libertinus', path: 'Libertinus-7.051/static/OTF/LibertinusMath-Regular.otf' },
        embed: { archive: 'libertinus', path: 'Libertinus-7.051/static/TTF/LibertinusMath-Regular.ttf' },
      },
    ],
    atlas: { type: 'mtsdf', size: 32, pxrange: 4 },
    math: true,
  },
  ...cjkPages('ja', 'Noto Sans JP', 'notosansjp', 'NotoSansJP%5Bwght%5D.ttf', 'c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f', 5),
  ...cjkPages('ko', 'Noto Sans KR', 'notosanskr', 'NotoSansKR%5Bwght%5D.ttf', '194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252', 6),
  ...cjkPages('zh-Hans', 'Noto Sans SC', 'notosanssc', 'NotoSansSC%5Bwght%5D.ttf', 'a3041811a78c361b1de50f953c805e0244951c21c5bd412f7232ef0d899af0da', 7),
  ...cjkPages('zh-Hant', 'Noto Sans TC', 'notosanstc', 'NotoSansTC%5Bwght%5D.ttf', '864727d210d54f2537bbe23b3a839436c3992af72de9322af5270897246bd44f', 5),
  ...scriptPages(),
];


/**
 * Color emoji: Noto Color Emoji's bitmaps (CBDT), cut into sprite atlas pages by scripts/fonts/emoji.ts
 * (`pnpm fonts:emoji`). Unicode's list of ZWJ sequences picks the canonical spelling where the font also
 * spells a sequence backwards (for right-to-left shaping).
 */
export const EMOJI = {
  font: {
    url: 'https://raw.githubusercontent.com/googlefonts/noto-emoji/8998f5dd683424a73e2314a8c1f1e359c19e8742/fonts/NotoColorEmoji.ttf',
    sha256: '72a635cb3d2f3524c51620cdde406b217204e8a6a06c6a096ff8ed4b5fd6e27b',
  },
  license: 'OFL-1.1',
  licenseFile: {
    url: 'https://raw.githubusercontent.com/googlefonts/noto-emoji/8998f5dd683424a73e2314a8c1f1e359c19e8742/fonts/LICENSE',
    sha256: '6a73f9541c2de74158c0e7cf6b0a58ef774f5a780bf191f2d7ec9cc53efe2bf2',
  },
  zwjSequences: {
    url: 'https://www.unicode.org/Public/emoji/16.0/emoji-zwj-sequences.txt',
    sha256: '9423ec235474356f970a696506737e2d5d65453a67f45df66b8bbe920c3fab83',
  },
  /** Sprite height in the atlas, pixels (the font's bitmaps are 128 tall). */
  height: 72,
  /** Transparent pixels around each sprite, so mipmap levels down to 1/8 size do not bleed neighbors in. */
  padding: 8,
  /** Most sprites on one page (one 2048-wide texture). */
  perPage: 336,
} as const satisfies { font: FileRef; licenseFile: FileRef; zwjSequences: FileRef; [key: string]: unknown };
