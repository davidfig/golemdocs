import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { WordDocument, type Run } from '@golemdocs/docx';
import { FontSet, LayoutSession, MISSING_GLYPH, layoutDocument, type PageLayout } from '@golemdocs/layout';

// Symbols and the scripts no family has (Arabic, Hebrew, Thai...), drawn from the script pages: the real manifest, layouts and coverage.

const BASE = new URL('../public/fonts/', import.meta.url);
const load = async (path: string) => JSON.parse(await readFile(new URL(path, BASE), 'utf8')) as unknown;

async function fontSet() {
  const loaded: string[] = [];
  const coverage: string[] = [];
  const fonts = await FontSet.load(async (path) => {
    if (path.endsWith('coverage.json')) coverage.push(path.split('/')[0]);
    else if (path.endsWith('.json') && path !== 'manifest.json') loaded.push(path.split('/')[0]);
    return load(path);
  });
  return { fonts, loaded, coverage };
}

const run = (text: string, properties: Run['properties'] = {}): Run => ({ kind: 'run', properties: { size: 24, ...properties }, content: [{ kind: 'text', text }], attrs: {} });

async function docOf(...runs: Run[]): Promise<WordDocument> {
  const doc = await WordDocument.create();
  doc.body = [{ kind: 'paragraph', properties: {}, children: runs, attrs: {} }];
  return doc;
}

/** Glyphs drawn on a page, by the font folder they come from. */
function drawn(page: PageLayout): Map<string, number> {
  const out = new Map<string, number>();
  for (const list of page.glyphs.values()) out.set(list.font.family.id, (out.get(list.font.family.id) ?? 0) + list.count);
  return out;
}

const total = (counts: Map<string, number>) => [...counts.values()].reduce((a, b) => a + b, 0);
const visible = (text: string) => [...text].filter((c) => c !== ' ').length;

// The QA pass's line (finding 1.16), with Korean, ⇒ (1.17) and box drawing.
const MIXED = 'Hello مرحبا بالعالم שלום עולם สวัสดี नमस्ते Բարեւ 你好 안녕 ⇒ ┌─┐';

test('every script in a line is drawn: none is left blank', async () => {
  const { fonts, loaded } = await fontSet();
  const layout = await layoutDocument(await docOf(run(MIXED)), fonts);
  const counts = drawn(layout.pages[0]);
  assert.equal(total(counts), visible(MIXED), JSON.stringify([...counts]));
  for (const page of ['noto-sans-arabic', 'noto-sans-hebrew', 'noto-sans-thai', 'noto-sans-devanagari', 'noto-sans-armenian', 'noto-sans-math-1']) {
    assert.ok(counts.has(page), `${page} draws nothing: ${[...counts.keys()].join()}`);
  }
  // Hangul from the Korean pages, though the app's language (Japanese by default) is not Korean.
  assert.ok([...counts.keys()].some((k) => k.startsWith('noto-sans-kr-')));
  // Only the pages the text uses are fetched.
  for (const unused of ['noto-sans-ethiopic', 'noto-sans-georgian', 'noto-sans-math-3', 'noto-sans-symbols2-2']) assert.ok(!loaded.includes(unused), unused);
});

test('a character no font has draws as a box; a direction mark draws nothing', async () => {
  const { fonts } = await fontSet();
  // A Gothic letter (no page has it), then a right-to-left mark and embedding, which are invisible.
  const text = 'a\u{10330}b‏‫';
  const layout = await layoutDocument(await docOf(run(text)), fonts);
  const page = layout.pages[0];
  assert.equal(total(drawn(page)), 3);
  const calibri = [...page.glyphs.values()].find((l) => l.font.family.id === 'calibri')!;
  const box = calibri.metrics.glyph(MISSING_GLYPH);
  assert.ok(box >= 0);
  assert.deepEqual(Array.from({ length: calibri.count }, (_, i) => calibri.glyph(i)), [calibri.metrics.glyph(0x61), box, calibri.metrics.glyph(0x62)]);
});

test('text typed into a document loads the script page it needs first', async () => {
  const { fonts, loaded } = await fontSet();
  const doc = await docOf(run('plain'));
  const session = await LayoutSession.create(doc, fonts);
  assert.ok(!loaded.includes('noto-sans-hebrew'));
  await session.ensurePages('שלום');
  assert.ok(loaded.includes('noto-sans-hebrew'));
  assert.ok(fonts.scriptFonts(false, false).some((f) => f.family.id === 'noto-sans-hebrew'));
});

test('a bold run in a script page is emboldened, not left out', async () => {
  const { fonts } = await fontSet();
  const layout = await layoutDocument(await docOf(run('שלום', { bold: true })), fonts);
  const lists = [...layout.pages[0].glyphs.values()].filter((l) => l.font.family.id === 'noto-sans-hebrew');
  assert.equal(lists.reduce((n, l) => n + l.count, 0), 4);
  assert.ok(lists.every((l) => l.font.syntheticBold));
});

/** Whether a font folder is a script or symbol page (not a family, its extra page, a CJK or emoji page). */
const isScriptPage = (id: string) => id.startsWith('noto-sans-') && !/^noto-sans-(kr|jp|sc|tc|hk)-/.test(id);

test('emoji and invisible marks load no script page, in a document or typed', async () => {
  // A heart and a family with their emoji form, an Arabic letter mark, isolates, a keycap.
  for (const text of ['❤️', '👩‍💻', 'a\u061cb', 'a\u2068b\u2069\u2066c\u2069', '1️⃣']) {
    const { fonts, loaded, coverage } = await fontSet();
    await layoutDocument(await docOf(run(text)), fonts);
    const session = await LayoutSession.create(await docOf(run('plain')), fonts);
    await session.ensurePages(text);
    assert.deepEqual(loaded.filter(isScriptPage), [], `${JSON.stringify(text)} loads ${loaded.join()}`);
    assert.deepEqual(coverage.filter(isScriptPage), [], `${JSON.stringify(text)} fetches the coverage of ${coverage.join()}`);
  }
});

test('a symbol with no emoji selector still loads its page', async () => {
  for (const [text, page] of [
    ['⇒', 'noto-sans-math-1'],
    ['✔', 'noto-sans-symbols2'],
  ]) {
    const { fonts, loaded } = await fontSet();
    await layoutDocument(await docOf(run(text)), fonts);
    assert.ok(loaded.some((id) => id.startsWith(page)), `${text} loads ${loaded.join()}`);
  }
});

test('✔ and ☺ draw as text symbols; with U+FE0F they draw as color emoji', async () => {
  const { fonts } = await fontSet();
  const layout = await layoutDocument(await docOf(run('✔☺ ✔️☺️')), fonts);
  const counts = drawn(layout.pages[0]);
  const emoji = [...counts].filter(([id]) => id.startsWith('emoji-')).reduce((n, [, c]) => n + c, 0);
  const symbols = [...counts].filter(([id]) => id.startsWith('noto-sans-symbols')).reduce((n, [, c]) => n + c, 0);
  assert.equal(symbols, 2, JSON.stringify([...counts]));
  assert.equal(emoji, 2, JSON.stringify([...counts]));
});
