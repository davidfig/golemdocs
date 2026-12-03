// Text in scripts no document font has (Arabic, Hebrew, Thai, Devanagari, Armenian...), symbols such as ⇒, and Hangul
// in a Japanese-language app: each is drawn from a script page (or a CJK page) loaded when the text is typed, and a
// character no font has is drawn as a box, never as a blank gap.

import { test, expect } from '../fixtures';

/** The glyphs drawn on the first page, by the font folder of their atlas, once every atlas has arrived. */
function glyphsOnPage(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const pages = (window as unknown as { pages: { text: { face: { ready: boolean; key: string }; count: number }[] }[] }).pages;
    const out: Record<string, number> = {};
    for (const b of pages[0].text) out[b.face.key.split('/')[0]] = (out[b.face.key.split('/')[0]] ?? 0) + b.count;
    return { glyphs: out, ready: pages[0].text.every((b) => b.face.ready) };
  });
}

const TEXT = 'Hello مرحبا שלום สวัสดี नमस्ते Բարեւ 你好 안녕 ⇒ ┌─┐ 𐌰';

test('typed text in every script is drawn, with a box for a character no font has', async ({ app }) => {
  await app.blank();
  await app.editor.focus();
  await app.page.keyboard.insertText(TEXT);
  await expect.poll(() => app.text()).toBe(TEXT);
  const visible = [...TEXT].filter((c) => c !== ' ').length;
  await expect.poll(async () => {
    const { glyphs, ready } = await glyphsOnPage(app.page);
    return ready ? Object.values(glyphs).reduce((a, b) => a + b, 0) : -1;
  }, { timeout: 20_000 }).toBe(visible);
  const fonts = Object.keys((await glyphsOnPage(app.page)).glyphs);
  for (const page of ['noto-sans-arabic', 'noto-sans-hebrew', 'noto-sans-thai', 'noto-sans-devanagari', 'noto-sans-armenian', 'noto-sans-math-1']) expect(fonts).toContain(page);
  expect(fonts.some((f) => f.startsWith('noto-sans-kr-'))).toBe(true);
});

test('a document in Latin text loads no script page', async ({ app }) => {
  await app.blank();
  await app.type('Plain text only.');
  await expect.poll(() => app.text()).toBe('Plain text only.');
  const fetched = await app.page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\/fonts\/noto-sans-(?!jp|kr|sc|tc)/.test(n)));
  expect(fetched).toEqual([]);
});
