// A document's file changed outside the app while it is open (in the desktop app, a file in the vault folder): what changed is put
// into the open document in place, the caret and the view stay on the text they were on, and what changed stays marked, with the What
// changed note saying so (docs/unread.md), until the person closes the note.
// The vault folder is only watched in the desktop app, so the change is handed to the page through its `refreshWith` hook.

import { expect, test } from './fixtures';
import { importFile, text, waitForSaved } from './helpers';

type Hooks = {
  refreshWith: (source: { kind: string; name: string; bytes: ArrayBuffer }) => Promise<boolean>;
  selectionState: { at: { focus: [number, number] } | null; fading: boolean };
  camera: { y: number };
};

const refresh = (page: import('@playwright/test').Page, name: string, content: string) =>
  page.evaluate(({ name, content }) => (window as unknown as Hooks).refreshWith({ kind: 'md', name, bytes: new TextEncoder().encode(content).buffer as ArrayBuffer }), { name, content });
const focus = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as Hooks).selectionState.at?.focus ?? null);
const fading = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as Hooks).selectionState.fading);

test('a changed file is put in place: the caret stays on its text and the change stays marked', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await importFile(app, text('Notes.md', '# Notes\n\nFirst point.\n\nSecond point, with the caret.\n'));
  await app.focus();
  await app.press('ControlOrMeta+End');
  await expect.poll(() => focus(page)).toEqual([2, 29]);

  expect(await refresh(page, 'Notes.md', '# Notes\n\nAn added paragraph.\n\nFirst point, edited.\n\nSecond point, with the caret.\n')).toBe(true);
  await expect.poll(() => app.text()).toContain('First point, edited.');
  expect(await app.text()).toContain('An added paragraph.');
  // The caret's paragraph is one further down now, at the same place in its text.
  await expect.poll(() => focus(page)).toEqual([3, 29]);
  // Marked to stay, not flashed: the note tells of it until it is closed.
  const notice = page.getByRole('complementary', { name: 'What changed' });
  await expect(notice).toContainText(/Changed outside the app/);
  expect(await fading(page)).toBe(false);
  await page.waitForTimeout(2500);
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Hide Changes' }).click();
  await expect(notice).toBeHidden();
});

test('a document edited and saved here is still changed in place, not opened again', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await importFile(app, text('Edited.md', '# Edited\n\nFirst point.\n\nSecond point.\n'));
  await app.focus();
  await app.press('ControlOrMeta+End');
  await app.type(' Typed here.');
  // The save records when the document was modified, which a Markdown file read again doesn't say: that alone mustn't open it again.
  await waitForSaved(page);

  expect(await refresh(page, 'Edited.md', '# Edited\n\nFirst point, with [a link](https://example.com).\n\nSecond point. Typed here.\n')).toBe(true);
  await expect.poll(() => app.text()).toContain('a link');
  await expect(page.getByRole('complementary', { name: 'What changed' })).toContainText(/Changed outside the app/);
});

test('text added above the view leaves the view on what it showed', async ({ app, page }) => {
  const lines = Array.from({ length: 80 }, (_, i) => `Paragraph number ${i + 1}.`);
  await app.goto('?doc=welcome');
  await importFile(app, text('Long.md', lines.join('\n\n') + '\n'));
  await app.focus();
  await page.mouse.wheel(0, 1500);
  await app.settle();
  const before = await page.evaluate(() => (window as unknown as Hooks).camera.y);
  expect(before).toBeGreaterThan(100);

  const added = Array.from({ length: 10 }, (_, i) => `New paragraph ${i + 1}.`);
  expect(await refresh(page, 'Long.md', [...added, ...lines].join('\n\n') + '\n')).toBe(true);
  await expect.poll(() => app.text()).toContain('New paragraph 10.');
  // Ten paragraphs went in above: the view moved down with the text it was on, rather than the text sliding under it.
  await expect.poll(() => page.evaluate(() => (window as unknown as Hooks).camera.y)).toBeGreaterThan(before + 100);
});
