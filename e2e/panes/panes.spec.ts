// The pane system (docs/panes.md): splitting by dragging a tab onto an edge, stacking onto a group, moving with the Window
// menu, resizing a divider, maximizing, closing, the layout kept through a reload, and one pane at a time on a narrow window.

import type { Page } from '@playwright/test';
import { expect, test, type App } from '../fixtures';
import { menuRow, openMenu } from '../shell/helpers';

type Pane = { id: string; group: string; visible: boolean; rect: { x: number; y: number; width: number; height: number } | null };

const list = (page: Page): Promise<Pane[]> => page.evaluate(() => window.golem.panes.list());
const pane = async (page: Page, id: string): Promise<Pane> => (await list(page)).find((p) => p.id === id)!;
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

/** The welcome document with Files and Pages open beside it (Files, Pages, Document from the left). */
async function withPanes(app: App): Promise<void> {
  await app.goto('?doc=welcome');
  await app.page.evaluate(() => {
    window.golem.panes.show('files');
    window.golem.panes.show('pages');
  });
  await app.idle();
  await expect(tab(app.page, 'Files')).toBeVisible();
}

/** Drags a tab with the mouse to a point in the window, in small steps as a hand would. */
async function dragTab(page: Page, name: string, to: { x: number; y: number }): Promise<void> {
  const box = (await tab(page, name).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 10, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

test.describe('Panes', () => {
  test('dragging a tab onto the right edge of the document splits it there; onto another tab bar stacks it as a tab', async ({ app, page }) => {
    await withPanes(app);
    const doc = (await pane(page, 'document')).rect!;
    // Onto the document's right edge: Files goes right of it.
    await dragTab(page, 'Files', { x: doc.x + doc.width - 20, y: doc.y + doc.height / 2 + 80 });
    await expect.poll(async () => (await pane(page, 'files')).rect!.x).toBeGreaterThan((await pane(page, 'document')).rect!.x);
    // Onto the Pages tab bar: Files joins Pages as a second tab, and is the one shown.
    const pagesTab = (await tab(page, 'Overview').boundingBox())!;
    await dragTab(page, 'Files', { x: pagesTab.x + pagesTab.width - 4, y: pagesTab.y + pagesTab.height / 2 });
    await expect.poll(async () => (await pane(page, 'files')).group).toBe((await pane(page, 'pages')).group);
    await expect(tab(page, 'Files')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Overview')).toHaveAttribute('aria-selected', 'false');
    // Two tabs leave a narrow group no room for Files' own buttons: they are in the pane's menu instead.
    await page.locator('.wm-pane-header', { has: tab(page, 'Files') }).getByRole('button', { name: 'Pane menu' }).click();
    await expect(page.getByRole('menuitem', { name: 'New folder' })).toBeVisible();
    await page.keyboard.press('Escape');
    await tab(page, 'Overview').click();
    await expect(page.locator('.wm-pages')).toBeVisible();
    await expect(page.locator('.wm-files')).toBeHidden();
  });

  test('golem.panes.resize moves the divider after a pane, or for the last in its row the one before it', async ({ app, page }) => {
    await withPanes(app);
    const width = async (id: string) => (await pane(page, id)).rect!.width;
    const pages = await width('pages');
    expect(await page.evaluate(() => window.golem.panes.resize('pages', 40))).toBe(true);
    await expect.poll(() => width('pages')).toBeGreaterThan(pages + 30);
    // The document is last: the divider left of it moves, 40 px further left, and it grows.
    const doc = await width('document');
    expect(await page.evaluate(() => window.golem.panes.resize('document', -40))).toBe(true);
    await expect.poll(() => width('document')).toBeGreaterThan(doc + 30);
  });

  test('dragged along the headers onto the line between two panes, a pane goes between them, not into either', async ({ app, page }) => {
    await withPanes(app);
    const pages = (await pane(page, 'pages')).rect!;
    const ws = (await page.locator('#workspace').boundingBox())!;
    // Files' tab, along the header row, to the divider between Overview and the document.
    const line = ws.x + pages.x + pages.width + 2;
    const from = (await tab(page, 'Files').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 3 });
    await page.mouse.move(line, ws.y + pages.y + 14, { steps: 12 });
    // While it is held there, the box shows it going between the two: across the line, over both.
    const drop = (await page.locator('.wm-pane-drop').boundingBox())!;
    expect(drop.x).toBeLessThan(line - 20);
    expect(drop.x + drop.width).toBeGreaterThan(line + 20);
    // A little either side of the line, over one pane then the other: the same place, the box doesn't shift.
    await page.mouse.move(line - 8, ws.y + pages.y + 14, { steps: 2 });
    const before = (await page.locator('.wm-pane-drop').boundingBox())!;
    await page.mouse.move(line + 8, ws.y + pages.y + 14, { steps: 2 });
    const after = (await page.locator('.wm-pane-drop').boundingBox())!;
    expect(Math.abs(after.x - before.x)).toBeLessThan(0.5);
    expect(Math.abs(after.width - before.width)).toBeLessThan(0.5);
    await page.mouse.move(line, ws.y + pages.y + 14, { steps: 2 });
    await page.mouse.up();
    await expect.poll(async () => (await pane(page, 'files')).group).not.toBe((await pane(page, 'pages')).group);
    expect((await pane(page, 'files')).group).not.toBe((await pane(page, 'document')).group);
    const [p, f, d] = await Promise.all(['pages', 'files', 'document'].map(async (id) => (await pane(page, id)).rect!.x));
    expect(p).toBeLessThan(f);
    expect(f).toBeLessThan(d);
  });

  test('while dragging, the box shows the pane at the size it will have; onto tabs, the size of the group it joins', async ({ app, page }) => {
    await withPanes(app);
    const files = (await pane(page, 'files')).rect!;
    const doc = (await pane(page, 'document')).rect!;
    const box = (await tab(page, 'Files').boundingBox())!;
    const drop = page.locator('.wm-pane-drop');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 10, { steps: 3 });
    // Onto the document's right edge: as wide as Files is, at the right of the window, not half the document.
    await page.mouse.move(doc.x + doc.width - 20, doc.y + doc.height / 2 + 80, { steps: 12 });
    await expect(drop).toBeVisible();
    const right = (await drop.boundingBox())!;
    expect(Math.abs(right.width - files.width)).toBeLessThanOrEqual(1);
    expect(Math.round(right.x + right.width)).toBe(Math.round(doc.x + doc.width));
    // Onto the Pages tabs: the whole of Pages' group.
    const pagesTab = (await tab(page, 'Overview').boundingBox())!;
    await page.mouse.move(pagesTab.x + pagesTab.width - 4, pagesTab.y + pagesTab.height / 2, { steps: 12 });
    const pages = (await pane(page, 'pages')).rect!;
    await expect.poll(async () => Math.round((await drop.boundingBox())!.width)).toBe(Math.round(pages.width));
    await page.keyboard.press('Escape');
    await page.mouse.up();
  });

  test('dragging a tab to the bottom of Files puts it under Files; past the panes, onto the status bar, along the window bottom', { tag: '@heavy' }, async ({ app, page }) => {
    await withPanes(app);
    const ws = (await page.locator('#workspace').boundingBox())!;
    const files = (await pane(page, 'files')).rect!;
    // Right at the bottom of Files, which is the bottom of the window too: Files' own edge, not the window's.
    await dragTab(page, 'Overview', { x: ws.x + files.x + files.width / 2, y: ws.y + files.y + files.height - 10 });
    await expect.poll(async () => (await pane(page, 'pages')).rect!.y).toBeGreaterThan(files.y + 40);
    const [f, p] = [(await pane(page, 'files')).rect!, (await pane(page, 'pages')).rect!];
    expect(p.x).toBe(f.x);
    expect(p.width).toBe(f.width);
    // Below the panes: the whole width of the window.
    await dragTab(page, 'Overview', { x: ws.x + ws.width / 2, y: ws.y + ws.height + 12 });
    await expect.poll(async () => (await pane(page, 'pages')).rect!.width).toBe(Math.round(ws.width));
  });

  test('Escape while dragging a tab leaves the layout as it was', async ({ app, page }) => {
    await withPanes(app);
    const before = await page.evaluate(() => JSON.stringify(window.golem.panes.layout()));
    const box = (await tab(page, 'Files').boundingBox())!;
    const doc = (await pane(page, 'document')).rect!;
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(doc.x + doc.width - 20, doc.y + 200, { steps: 10 });
    await expect(page.locator('.wm-pane-drop')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(page.locator('.wm-pane-drop')).toBeHidden();
    expect(await page.evaluate(() => JSON.stringify(window.golem.panes.layout()))).toBe(before);
  });

  test('a divider dragged with the mouse resizes the panes beside it, and the layout is kept through a reload', async ({ app, page }) => {
    await withPanes(app);
    const before = (await pane(page, 'files')).rect!.width;
    const divider = page.getByRole('separator', { name: 'Resize Files and Overview' });
    const box = (await divider.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + 300, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await pane(page, 'files')).rect!.width).toBeGreaterThan(before + 40);
    const after = (await pane(page, 'files')).rect!.width;
    // Kept on this device: back after a reload, the same size.
    await page.waitForTimeout(500);
    await page.reload();
    await app.ready();
    await expect.poll(async () => (await pane(page, 'files')).rect?.width).toBe(after);
  });

  test('Window menu: Move Pane Right, Maximize Pane, Even Out Panes and Close Pane act on the pane with the keyboard', async ({ app, page }) => {
    await withPanes(app);
    await page.evaluate(() => window.golem.panes.focus('files'));
    await app.run('window.moveRight');
    // Into the next group on the right (Pages), as a tab.
    await expect.poll(async () => (await pane(page, 'files')).group).toBe((await pane(page, 'pages')).group);
    await app.run('window.moveRight');
    // Out of that group, into the document's.
    await expect.poll(async () => (await pane(page, 'files')).group).toBe((await pane(page, 'document')).group);
    await app.run('window.splitRight');
    await expect.poll(async () => (await pane(page, 'files')).rect!.x).toBeGreaterThan((await pane(page, 'document')).rect!.x);

    await app.run('window.maximize');
    await expect.poll(async () => (await list(page)).filter((p) => p.visible).map((p) => p.id)).toEqual(['files']);
    await openMenu(app, 'Window');
    await expect(menuRow(page, 'Maximize Pane')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await app.run('window.maximize');
    await expect.poll(async () => (await list(page)).filter((p) => p.visible).length).toBe(3);

    await app.run('window.evenOut');
    await expect.poll(async () => {
      const widths = (await list(page)).filter((p) => p.visible).map((p) => p.rect!.width);
      return Math.max(...widths) - Math.min(...widths);
    }).toBeLessThan(6);

    await page.evaluate(() => window.golem.panes.focus('files'));
    await app.run('window.closePane');
    await expect.poll(async () => (await list(page)).some((p) => p.id === 'files')).toBe(false);
    // The document can't be closed.
    await page.evaluate(() => window.golem.panes.focus('document'));
    expect(await app.run('window.closePane')).toBe(false);
  });

  test('Overview comes forward from behind a tab, and in Flow view shows the map in the same pane', async ({ app, page }) => {
    await withPanes(app);
    // Overview stacked behind Files: the command shows it rather than closing it.
    await page.evaluate(() => window.golem.panes.move('pages', { pane: 'files' }));
    await tab(page, 'Files').click();
    await expect(page.locator('.wm-pages')).toBeHidden();
    await app.menu('Window', 'Overview');
    await expect(page.locator('.wm-pages')).toBeVisible();
    await expect(tab(page, 'Overview')).toHaveAttribute('aria-selected', 'true');

    // Flow view: the same pane, under the same name, shows the map instead of the pages, and the pages again in Print Layout.
    await app.run('view.flow');
    await app.idle();
    await expect(tab(page, 'Overview')).toBeVisible();
    await expect(page.getByRole('scrollbar', { name: 'Document overview' })).toBeVisible();
    await expect(page.getByRole('listbox', { name: 'Pages' })).toBeHidden();
    await app.run('view.print');
    await app.idle();
    await expect(page.getByRole('listbox', { name: 'Pages' })).toBeVisible();
    await expect(page.getByRole('scrollbar', { name: 'Document overview' })).toBeHidden();
  });

  test('the document alone in its group has no header (the window title names it); stacked with another pane it has its tabs', async ({ app, page }) => {
    await withPanes(app);
    const docTab = page.locator('.wm-pane-tab[data-pane="document"]');
    await expect(tab(page, 'Files')).toBeVisible();
    await expect(docTab).toBeHidden();
    // No header: the document starts at the top of its group, level with the side panes' headers.
    expect((await pane(page, 'document')).rect!.y).toBe((await pane(page, 'files')).rect!.y - 28);
    await page.evaluate(() => window.golem.panes.move('files', { pane: 'document' }));
    await app.idle();
    await expect(docTab).toBeVisible();
    await expect(tab(page, 'Files')).toBeVisible();
  });

  test('Window › Move Next To puts the pane beside the one chosen, on the side chosen, and neither is squeezed', async ({ app, page }) => {
    await withPanes(app);
    // Files over at the far right, past the document.
    await page.evaluate(() => window.golem.panes.move('files', { window: 'right' }));
    await app.idle();
    const pagesWidth = (await pane(page, 'pages')).rect!.width;
    const filesWidth = (await pane(page, 'files')).rect!.width;
    await tab(page, 'Files').click();
    await app.menu('Window', 'Move Next To', 'Overview', 'Right');
    // Now Pages, Files, then the document, each as wide as before.
    await expect.poll(async () => (await list(page)).filter((p) => p.visible).sort((a, b) => a.rect!.x - b.rect!.x).map((p) => p.id)).toEqual(['pages', 'files', 'document']);
    expect((await pane(page, 'pages')).rect!.width).toBe(pagesWidth);
    expect((await pane(page, 'files')).rect!.width).toBe(filesWidth);
    // From the pane's own menu too: As a Tab stacks it with Pages.
    await page.locator('.wm-pane-header', { has: tab(page, 'Files') }).getByRole('button', { name: 'Pane menu' }).click();
    await page.getByRole('menuitem', { name: 'Move Next To' }).click();
    await page.getByRole('menuitem', { name: 'Overview', exact: true }).click();
    await page.getByRole('menuitem', { name: 'As a Tab' }).click();
    await expect.poll(async () => (await pane(page, 'files')).group).toBe((await pane(page, 'pages')).group);
  });

  test('Window › Swap With trades a top and a bottom pane, each keeping its height', async ({ app, page }) => {
    await withPanes(app);
    // Files above Pages.
    await page.evaluate(() => window.golem.panes.move('files', { pane: 'pages', edge: 'top' }));
    await app.idle();
    const before = { files: (await pane(page, 'files')).rect!, pages: (await pane(page, 'pages')).rect! };
    expect(before.files.y).toBeLessThan(before.pages.y);
    await tab(page, 'Files').click();
    await app.menu('Window', 'Swap With', 'Overview');
    await expect.poll(async () => (await pane(page, 'pages')).rect!.y).toBe(before.files.y);
    expect((await pane(page, 'files')).rect!.y).toBeGreaterThan((await pane(page, 'pages')).rect!.y);
    // Within a pixel: the column's room is shared out in whole pixels.
    expect(Math.abs((await pane(page, 'files')).rect!.height - before.files.height)).toBeLessThanOrEqual(1);
    // And back, from the pane's own menu.
    await page.locator('.wm-pane-header', { has: tab(page, 'Files') }).getByRole('button', { name: 'Pane menu' }).click();
    await page.getByRole('menuitem', { name: 'Swap With' }).click();
    await page.getByRole('menuitem', { name: 'Overview', exact: true }).click();
    await expect.poll(async () => (await pane(page, 'files')).rect!.y).toBe(before.files.y);
  });

  test('a pane closed and shown again comes back where it was', async ({ app, page }) => {
    await withPanes(app);
    await page.evaluate(() => window.golem.panes.move('files', { pane: 'document', edge: 'right' }));
    await app.idle();
    await page.getByRole('button', { name: 'Close Files' }).click();
    await expect(page.locator('.wm-files')).toBeHidden();
    await app.menu('Window', 'Files Sidebar');
    await expect(page.locator('.wm-files')).toBeVisible();
    expect((await pane(page, 'files')).rect!.x).toBeGreaterThan((await pane(page, 'document')).rect!.x);
  });

  test('on a narrow window one pane shows at a time, chosen from a list; opening a document from Files shows it', async ({ app, page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await app.goto('?doc=welcome');
    await page.evaluate(() => window.golem.panes.show('files'));
    await app.idle();
    const visible = async () => (await list(page)).filter((p) => p.visible).map((p) => p.id);
    await expect.poll(visible).toEqual(['files']);
    const switcher = page.getByRole('button', { name: 'Pane' });
    await expect(switcher).toContainText('Files');
    await switcher.click();
    await page.getByRole('option', { name: 'Welcome to Golem Docs' }).click();
    await expect.poll(visible).toEqual(['document']);
    // No dividers or tab bars on a narrow window.
    await expect(page.locator('.wm-pane-divider:visible')).toHaveCount(0);
    await expect(page.locator('.wm-pane-header:visible')).toHaveCount(0);
    // Wide again: the layout is as it was.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect.poll(visible).toEqual(['files', 'document']);
  });
});
