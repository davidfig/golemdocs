// Several document panes (docs/panes-stage-4.md, steps 10 to 12): Split Right making another document pane that shows the No Document screen, Open to the Side from Files (Alt-click, Alt+Enter and
// its menu), the address and Back staying the first pane's, each pane's document coming back after a reload, and closing a pane.

import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type App } from '../fixtures';
import { dropFile, waitForOpen } from '../files/helpers';

type Pane = { id: string; kind: string; title: string; active: boolean };

const documentPanes = (page: Page): Promise<Pane[]> => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document'));
const titles = async (page: Page): Promise<string[]> => (await documentPanes(page)).map((p) => p.title);
const row = (page: Page, name: string) => page.locator('.wm-files .wm-files-file', { hasText: name });

/** Clicks the middle of the `index`th document pane, which gives it the keyboard. */
async function clickPane(page: Page, index: number): Promise<void> {
  const pane = (await documentPanes(page))[index]!;
  const rect = await page.evaluate((id) => window.golem.panes.list().find((p) => p.id === id)!.rect!, pane.id);
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
}

/** The welcome document in the first pane, a saved document `<name>.md` (each test its own: what is saved outlives a test), and Files beside them. */
async function withSavedDocument(app: App, name: string): Promise<void> {
  await app.goto('?doc=welcome');
  // Stored once: a retry finds the one its first attempt stored (what is saved outlives a test), rather than making a second.
  await app.page.evaluate(async (path) => {
    const library = (window as unknown as { library: { entries: { name: string }[] } }).library;
    if (!library.entries.some((e) => e.name === path)) await window.golem.vault.store(path, 'Text of the side document');
  }, `${name}.md`);
  await app.page.evaluate(() => window.golem.panes.show('files'));
  await app.idle();
  await expect(row(app.page, name)).toBeVisible();
}

test.describe('Several document panes', () => {
  test('Window › Split Right on the document makes another document pane, showing No Document; the address stays the first pane’s', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.menu('Window', 'Split Right');
    await expect.poll(() => titles(page)).toEqual(['Welcome to Golem Docs', 'Document']);
    const second = (await documentPanes(page))[1]!;
    expect(second.active).toBe(true);
    await expect(page.locator('.wm-document').getByText('No document is open')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/welcome');
    // The two share the room the first had, equally.
    const widths = await page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document').map((p) => p.rect!.width));
    expect(Math.abs(widths[0]! - widths[1]!)).toBeLessThanOrEqual(1);
    // Closed, it is gone and the first pane is all there is.
    await app.menu('Window', 'Close Pane');
    await expect.poll(() => titles(page)).toEqual(['Welcome to Golem Docs']);
  });

  test('after a reload, an empty split pane leaves the keyboard with the document (QA 6.17)', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.menu('Window', 'Split Right');
    await expect.poll(() => titles(page)).toEqual(['Welcome to Golem Docs', 'Document']);
    await page.reload();
    await app.ready();
    await app.idle();
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Document']);
    await expect.poll(async () => (await documentPanes(page))[0]!.active).toBe(true);
    expect(await page.evaluate(() => window.golem.state().nothingOpen)).toBe(false);
    // So the formatting controls and zoom work without first clicking the document.
    expect(await app.run('view.zoomIn')).toBe(true);
  });

  test('Alt-click in Files opens a document to the side; it comes back after a reload, with the keyboard in the first pane, until its pane is closed', async ({ app, page }) => {
    await withSavedDocument(app, 'Side A');
    await row(page, 'Side A').click({ modifiers: ['Alt'] });
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side A.md']);
    await app.idle();
    // The address stays the first pane's; the window's title follows the keyboard.
    expect(new URL(page.url()).pathname).toBe('/welcome');
    expect((await documentPanes(page))[1]!.active).toBe(true);
    await expect(page).toHaveTitle(/^Side A/);

    await page.reload();
    await app.ready();
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side A.md']);
    await expect.poll(async () => (await documentPanes(page))[0]!.active).toBe(true);
    await expect(page).toHaveTitle(/^Welcome to Golem Docs/);
    expect(new URL(page.url()).pathname).toBe('/welcome');

    // Closed, it doesn't come back.
    const side = (await documentPanes(page))[1]!;
    await page.evaluate((id) => window.golem.panes.close(id), side.id);
    await expect.poll(() => titles(page)).toEqual(['Welcome to Golem Docs']);
    await page.reload();
    await app.ready();
    await app.idle();
    expect(await titles(page)).toEqual(['Welcome to Golem Docs']);
  });

  test('Open to the Side is on a document’s menu in Files, and Alt+Enter does it from the keyboard', async ({ app, page }) => {
    await withSavedDocument(app, 'Side B');
    await row(page, 'Side B').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open to the Side' }).click();
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side B.md']);
    // From the keyboard: the row focused, Alt+Enter opens it beside the pane with the keyboard (the side one now).
    await row(page, 'Side B').focus();
    await page.keyboard.press('Alt+Enter');
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side B.md', 'Side B.md']);
    await expect(page).toHaveURL(/\/welcome$/);
  });

  test('Back steps the first pane, whichever pane has the keyboard; a plain click in Files opens in the pane with the keyboard', async ({ app, page }) => {
    await withSavedDocument(app, 'Side C');
    await row(page, 'Side C').click({ modifiers: ['Alt'] });
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side C.md']);
    // The first pane gets the keyboard and opens Side: a step in its history.
    await clickPane(page, 0);
    await row(page, 'Side C').click();
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Side C.md', 'Side C.md']);
    await expect(page).toHaveURL(/doc=local/);
    // Back, taken with the side pane holding the keyboard, steps the first pane.
    await clickPane(page, 1);
    await expect.poll(async () => (await documentPanes(page))[1]!.active).toBe(true);
    await page.goBack();
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side C.md']);
    await expect(page).toHaveURL(/\/welcome$/);
  });

  test('a narrow window shows one pane at a time: there is no Open to the Side, and Alt-click opens the document in place', async ({ app, page }) => {
    await withSavedDocument(app, 'Side D');
    await page.setViewportSize({ width: 600, height: 800 });
    await app.goto('?doc=welcome');
    await app.page.evaluate(() => window.golem.panes.show('files'));
    await row(page, 'Side D').click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Open', exact: true })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Open to the Side' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await row(page, 'Side D').click({ modifiers: ['Alt'] });
    await expect(page).toHaveTitle(/^Side D/);
    expect(await titles(page)).toEqual(['Side D.md']);
  });

  test('what is typed in a pane is saved to its document after the pause, even once another pane has the keyboard', async ({ app, page }) => {
    await withSavedDocument(app, 'Side E');
    await row(page, 'Side E').click({ modifiers: ['Alt'] });
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side E.md']);
    await app.idle();
    const savedAt = (): Promise<number> => page.evaluate(() => (window as unknown as { library: { local: { name: string; updatedAt: number }[] } }).library.local.find((d) => d.name === 'Side E.md')?.updatedAt ?? 0);
    const before = await savedAt();
    await page.keyboard.type('Typed in the side ');
    // Before the pause that saves it, the first pane takes the keyboard.
    await clickPane(page, 0);
    await expect.poll(async () => (await documentPanes(page))[0]!.active).toBe(true);
    await expect.poll(savedAt, { timeout: 10_000 }).toBeGreaterThan(before);
    // Nothing else was saved in its place (the welcome document, which wasn't edited, has no copy).
    expect(await page.evaluate(() => (window as unknown as { library: { local: { name: string }[] } }).library.local.filter((d) => d.name.startsWith('Welcome')).length)).toBe(0);
    // After a reload, the side pane's document has it.
    await page.reload();
    await app.ready();
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side E.md']);
    await clickPane(page, 1);
    await expect.poll(async () => (await documentPanes(page))[1]!.active).toBe(true);
    await app.idle();
    expect(await app.text()).toContain('Typed in the side');
  });

  test('a text file edited in a side pane is saved like one in the first pane, and comes back after a reload', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await page.evaluate(async () => {
      const library = (window as unknown as { library: { entries: { name: string }[] } }).library;
      if (!library.entries.some((e) => e.name === 'Side T.txt')) await window.golem.vault.store('Side T.txt', 'First line');
    });
    await page.evaluate(() => window.golem.panes.show('files'));
    await expect(row(page, 'Side T')).toBeVisible();
    await row(page, 'Side T').click({ modifiers: ['Alt'] });
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side T.txt']);
    await clickPane(page, 1);
    await expect.poll(async () => (await documentPanes(page))[1]!.active).toBe(true);
    await app.idle();
    const typed = () => page.evaluate(() => (window as unknown as { textEditor: { text(): string } }).textEditor.text());
    await expect.poll(typed).toContain('First line');
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' typed beside');
    await expect.poll(typed).toContain('typed beside');
    // Its edits were seen: the pane's document is saved (the side pane's editor used to tell no one, so nothing was).
    const savedText = () => page.evaluate(async () => (await window.golem.vault.read('Side T.txt')) ?? '');
    await expect.poll(savedText, { timeout: 10_000 }).toContain('typed beside');
  });

  test('the first document pane can’t be closed: Close Pane closes the other one, and the first keeps its document', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.menu('Window', 'Split Right');
    await expect.poll(() => titles(page)).toEqual(['Welcome to Golem Docs', 'Document']);
    await clickPane(page, 0);
    await expect.poll(async () => (await documentPanes(page))[0]!.active).toBe(true);
    const first = (await documentPanes(page))[0]!;
    expect(await page.evaluate((id) => window.golem.panes.close(id), first.id)).toBe(false);
    expect(await titles(page)).toEqual(['Welcome to Golem Docs', 'Document']);
    // The other one still closes.
    const second = (await documentPanes(page))[1]!;
    expect(await page.evaluate((id) => window.golem.panes.close(id), second.id)).toBe(true);
    await expect.poll(() => titles(page)).toEqual(['Welcome to Golem Docs']);
    await app.idle();
    expect(await app.text()).toContain('Welcome');
  });

  test('what is typed in a side pane just before it closes is kept', async ({ app, page }) => {
    await withSavedDocument(app, 'Side G');
    await row(page, 'Side G').click({ modifiers: ['Alt'] });
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side G.md']);
    await app.idle();
    await page.keyboard.type('Typed then closed ');
    await app.idle();
    // Closed at once, well before the pause that would save it.
    const side = (await documentPanes(page))[1]!;
    await page.evaluate((id) => window.golem.panes.close(id), side.id);
    await expect.poll(() => titles(page)).toEqual(['Welcome to Golem Docs']);
    // Opened again in the first pane, it has what was typed.
    await row(page, 'Side G').click();
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Side G.md']);
    await app.idle();
    await expect.poll(() => app.text(), { timeout: 10_000 }).toContain('Typed then closed');
    // The save that ended after the pane closed didn't bring the pane back.
    await page.reload();
    await app.ready();
    await app.idle();
    expect(await titles(page)).toEqual(['Side G.md']);
  });

  test('a workbook edited in a side pane is saved', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await page.evaluate(async () => {
      const library = (window as unknown as { library: { entries: { name: string }[] } }).library;
      if (!library.entries.some((e) => e.name === 'Side S.csv')) await window.golem.vault.store('Side S.csv', 'a,b\n1,2\n');
    });
    await page.evaluate(() => window.golem.panes.show('files'));
    await expect(row(page, 'Side S')).toBeVisible();
    await row(page, 'Side S').click({ modifiers: ['Alt'] });
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side S.csv']);
    await app.idle();
    const loaded = () => page.evaluate(() => (window as unknown as { sheetEditor: { state(): { loaded: boolean } } }).sheetEditor.state().loaded);
    await expect.poll(loaded, { timeout: 20_000 }).toBe(true);
    // A click in the pane picks a cell there; what is typed goes in it.
    await clickPane(page, 1);
    await expect.poll(async () => (await documentPanes(page))[1]!.active).toBe(true);
    await page.keyboard.type('sidecell');
    await page.keyboard.press('Enter');
    const savedText = () => page.evaluate(async () => (await window.golem.vault.read('Side S.csv')) ?? '');
    await expect.poll(savedText, { timeout: 15_000 }).toContain('sidecell');
  });

  test('Pages follows the pane with the keyboard: another pane laid out again leaves it showing the active pane’s pages', async ({ app, page }) => {
    await withSavedDocument(app, 'Side H');
    await row(page, 'Side H').click({ modifiers: ['Alt'] });
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side H.md']);
    await app.idle();
    await page.evaluate(() => window.golem.panes.show('pages'));
    const pagesShown = () => page.evaluate(() => Number(document.querySelector('.wm-pages-item')?.getAttribute('aria-setsize') ?? 0));
    // The welcome document, in Print Layout, has several pages; the side pane's note, in Flow, is laid out to its pane's width.
    await clickPane(page, 0);
    await expect.poll(async () => (await documentPanes(page))[0]!.active).toBe(true);
    await app.idle();
    await expect.poll(pagesShown).toBeGreaterThan(1);
    const welcome = await pagesShown();
    // A narrower window lays the side pane's note out again (Flow follows the width); Pages stays the welcome document's.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: size.width - 120, height: size.height });
    await app.idle();
    await page.waitForTimeout(500);
    await app.idle();
    expect(await pagesShown()).toBe(welcome);
    expect((await documentPanes(page))[0]!.active).toBe(true);
  });

  test('each pane keeps the view of its own kind of file: a Markdown note in Flow beside a Word document in Print Layout', async ({ app, page }) => {
    await withSavedDocument(app, 'Side F');
    // The view follows a moment after the pane becomes the active one.
    const expectView = async (index: number, view: string): Promise<void> => {
      await clickPane(page, index);
      await expect.poll(async () => (await documentPanes(page))[index]!.active).toBe(true);
      await expect.poll(() => page.evaluate(() => window.golem.state().viewMode)).toBe(view);
    };
    await expectView(0, 'print');
    await row(page, 'Side F').click({ modifiers: ['Alt'] });
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['Welcome to Golem Docs', 'Side F.md']);
    await app.idle();
    await expectView(1, 'flow');
    await expectView(0, 'print');
  });

  test('a workbook opens to the side, and after a reload both panes show it from its first cell', { tag: '@heavy' }, async ({ app, page }) => {
    await app.goto('?doc=welcome');
    const buffer = readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/pivots.xlsx'));
    await dropFile(page, { name: 'pivots.xlsx', buffer, mimeType: 'application/octet-stream' });
    await waitForOpen(app, 'pivots.xlsx');
    await page.evaluate(() => window.golem.panes.show('files'));
    await expect(row(page, 'pivots')).toBeVisible();
    await row(page, 'pivots').click({ modifiers: ['Alt'] });
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['pivots.xlsx', 'pivots.xlsx']);
    await app.idle();
    // `sheetEditor` is the workbook of the pane with the keyboard: the middle of A1 is drawn near that pane's top, not above or
    // left of it (null until the pane has drawn its cells).
    const a1Shown = async (): Promise<void> => {
      const a1 = () => page.evaluate(() => (window as unknown as { sheetEditor: { pointOf(r: number, c: number): { x: number; y: number } | null } }).sheetEditor.pointOf(0, 0));
      await expect.poll(a1).not.toBeNull();
      const at = (await a1())!;
      expect(at.x).toBeGreaterThan(0);
      expect(at.y).toBeGreaterThan(0);
      expect(at.y).toBeLessThan(120);
    };
    await a1Shown();
    // After a reload both open again before their panes have a size, and still at A1.
    await page.reload();
    await app.ready();
    await expect.poll(() => titles(page), { timeout: 15_000 }).toEqual(['pivots.xlsx', 'pivots.xlsx']);
    await app.idle();
    await a1Shown();
    await clickPane(page, 1);
    await expect.poll(async () => (await documentPanes(page))[1]!.active).toBe(true);
    await a1Shown();
  });

  test('a document pane’s title takes the room its header has, and double-click or F2 renames the document there', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.run('file.new');
    await app.idle();
    await app.menu('Window', 'Split Right');
    // A new document's name is the next free one (Document1, Document2...).
    await expect.poll(() => titles(page)).toEqual([expect.stringMatching(/^Document\d/), 'Document']);
    const first = (await documentPanes(page))[0]!;
    const tab = page.locator(`.wm-pane-tab[data-pane="${first.id}"]`);
    await expect(tab).toHaveAttribute('aria-keyshortcuts', 'F2');
    // A document pane with nothing open has no name to rename.
    await expect(page.locator(`.wm-pane-tab:not([data-pane="${first.id}"])`)).not.toHaveAttribute('aria-keyshortcuts', /F2/);

    const long = 'Quarterly planning notes for the whole engineering team review';
    await tab.locator('.wm-pane-tab-label').dblclick();
    const field = tab.getByRole('textbox', { name: 'Document name' });
    await expect(field).toBeFocused();
    await field.fill(long);
    await field.press('Enter');
    await expect.poll(() => titles(page)).toEqual([long, 'Document']);
    // Enter gives the document the keyboard back.
    await expect(field).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA');
    // Shown in full while the header has the room: no cap on a lone title.
    const label = tab.locator('.wm-pane-tab-label');
    expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth && el.clientWidth > 220)).toBe(true);

    // F2 on the tab asks too; Escape leaves the name as it was.
    await tab.focus();
    await page.keyboard.press('F2');
    await expect(field).toBeFocused();
    await field.fill('Something else');
    await field.press('Escape');
    await expect(field).toHaveCount(0);
    expect(await titles(page)).toEqual([long, 'Document']);
  });
});
