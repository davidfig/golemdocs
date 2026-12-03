// Text in scripts JetBrains Mono and Calibri lack, in a text file shown in the large-text editor: each character is drawn from a
// script page fetched when it shows (⇒ comes from JetBrains Mono's own extra page).

import { expect, test } from './fixtures';
import { expectLine, openBigFile, state, statusBarOn } from './large-helpers';

test.beforeEach(({ page }) => statusBarOn(page));

const LINES = 150_000;
const FIRST = 'שלום مرحبا สวัสดี नमस्ते ⇒ 𐌰';
const BIG = Buffer.from([FIRST, ...Array.from({ length: LINES - 1 }, (_, i) => `Line ${i + 2} the quick brown fox`)].join('\n') + '\n', 'utf8');

test('a line in other scripts is drawn from the script pages', async ({ app, page }) => {
  await openBigFile(app, 'scripts.txt', BIG, LINES);
  await expectLine(page, 0, FIRST);
  await expect.poll(async () => Object.keys((await state(page)).fonts), { timeout: 20_000 }).toEqual(expect.arrayContaining(['noto-sans-hebrew', 'noto-sans-arabic', 'noto-sans-thai', 'noto-sans-devanagari']));
  const fonts = (await state(page)).fonts;
  expect(fonts['noto-sans-hebrew']).toBe(4);
  expect(fonts['noto-sans-arabic']).toBe(5);
});
