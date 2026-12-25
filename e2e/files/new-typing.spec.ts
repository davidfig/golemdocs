// Typing straight after New: the keys pressed before the new document is open go into it, never into the one that was open before.

import type { Page } from '@playwright/test';
import { expect, test, type App } from './fixtures';
import { waitForSaved } from './helpers';

/** From now on, lists read from this browser's store take `ms` longer: New waits for one, so there is time to type before it opens. */
async function slowStore(page: Page, ms: number): Promise<void> {
  await page.evaluate((wait) => {
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args) {
      const request = getAll.apply(this, args);
      const slow = new EventTarget() as unknown as IDBRequest;
      for (const kind of ['success', 'error'] as const)
        request.addEventListener(kind, () =>
          setTimeout(() => {
            Object.defineProperties(slow, { result: { value: request.result }, error: { value: request.error } });
            const event = new Event(kind);
            slow.dispatchEvent(event);
            slow[`on${kind}`]?.(event);
          }, wait),
        );
      return slow;
    };
  }, ms);
}

/** The title of the document titled `title`, opened again: with its extension. */
const reopened = (title: string): RegExp => new RegExp(`^${title.replace(' - Golem Docs', '')}(\\.docx)? - Golem Docs$`);

test('typed straight after New goes into the new document, not the one that was open', async ({ app, page }) => {
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  const old = await page.title();
  await slowStore(page, 400);
  await app.menu('File', 'New');
  await page.keyboard.type('Hello');
  await page.keyboard.press('Enter');
  await page.keyboard.type('there');
  await expect(page).toHaveTitle(old); // typed before the new one was open, or this test shows nothing
  await expect(page).not.toHaveTitle(old);
  await app.idle();
  expect((await app.outline())!.map((p) => p.text)).toEqual(['Hello', 'there']);
  await app.menu('File', 'Go Back');
  await expect(page).toHaveTitle(reopened(old));
  await app.idle();
  expect((await app.outline())!.map((p) => p.text)).toEqual(['before']);
});

test('keys other than letters, and a paste, wait for the new document too', async ({ app, page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  await page.evaluate(() => navigator.clipboard.writeText('pasted'));
  const old = await page.title();
  await slowStore(page, 400);
  await app.menu('File', 'New');
  await page.keyboard.type('ax');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('ControlOrMeta+v');
  await page.keyboard.press('Home');
  await page.keyboard.type('>');
  // Bold is the new document's, not the old one's.
  await page.keyboard.press('ControlOrMeta+b');
  await expect(page).toHaveTitle(old);
  await expect(page).not.toHaveTitle(old);
  await app.idle();
  expect((await app.outline())!.map((p) => p.text)).toEqual(['>apasted']);
  await app.menu('File', 'Go Back');
  await expect(page).toHaveTitle(reopened(old));
  await app.idle();
  expect((await app.outline())!.map((p) => p.text)).toEqual(['before']);
});

/** The first two cells of the sheet's first column. */
const cells = (page: Page): Promise<(string | undefined)[]> =>
  page.evaluate(async () => {
    const { sheetEditor } = window as unknown as { sheetEditor: { cell(r: number, c: number): Promise<{ input: string } | null> } };
    return [(await sheetEditor.cell(0, 0))?.input, (await sheetEditor.cell(1, 0))?.input];
  });

/** New ▸ the type `option`, from the list beside the toolbar's New. */
async function newOfType(page: Page, search: string, option: string): Promise<void> {
  await page.getByRole('button', { name: 'New options' }).click();
  await page.getByRole('searchbox', { name: 'Search types' }).fill(search);
  await page.getByRole('option', { name: option }).click();
}

for (const [search, option, ext] of [
  ['txt', 'Plain Text (.txt)', '.txt'],
  ['markdown', 'Markdown (.md)', '.md'],
  ['xlsx', 'Excel Workbook (.xlsx)', '.xlsx'],
] as const)
  test(`typed straight after New › ${ext} goes into it once its editor is here`, async ({ app, page }) => {
    await app.blank();
    await app.type('before');
    await waitForSaved(page);
    const old = await page.title();
    await slowStore(page, 300);
    await newOfType(page, search, option);
    await page.keyboard.type('Hello');
    if (ext === '.xlsx') {
      await page.keyboard.press('Enter');
      await page.keyboard.type('there');
      await page.keyboard.press('Enter');
    } else {
      await page.keyboard.press('Home');
      await page.keyboard.type('>');
    }
    await expect(page).toHaveTitle(new RegExp(`\\${ext} - Golem Docs$`), { timeout: 30_000 });
    if (ext === '.xlsx') await expect.poll(() => cells(page), { timeout: 5000 }).toEqual(['Hello', 'there']);
    else await expect.poll(() => app.text(), { timeout: 5000 }).toMatch(/^>Hello\n*$/);
    await app.menu('File', 'Go Back');
    await expect(page).toHaveTitle(reopened(old));
    await app.idle();
    expect((await app.outline())!.map((p) => p.text)).toEqual(['before']);
  });

test('New from a workbook with a cell still being typed in leaves that cell alone', async ({ app, page }) => {
  await app.blank();
  await newOfType(page, 'xlsx', 'Excel Workbook (.xlsx)');
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  await expect.poll(() => cells(page).catch(() => []), { timeout: 15_000 }).toEqual(['first', '']);
  await page.keyboard.type('abc');
  const old = await page.title();
  await slowStore(page, 400);
  await newOfType(page, 'docx', 'Word Document (.docx)');
  await page.keyboard.type('Hello');
  await page.keyboard.press('Enter');
  await page.keyboard.type('there');
  await expect(page).not.toHaveTitle(old);
  await app.idle();
  await expect.poll(async () => (await app.outline())?.map((p) => p.text)).toEqual(['Hello', 'there']);
  await app.menu('File', 'Go Back');
  await expect.poll(() => cells(page).catch(() => []), { timeout: 15_000 }).toContain('first');
  expect((await cells(page))[1]).not.toContain('Hello');
});

test('two News pressed together make one document, with all that was typed', async ({ app, page }) => {
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  await slowStore(page, 400);
  await app.run('file.new');
  await page.keyboard.type('Hel');
  await app.run('file.new');
  await page.keyboard.type('lo');
  await expect(page).toHaveTitle(/^Document2/);
  await app.idle();
  await expect.poll(async () => (await app.outline())?.map((p) => p.text)).toEqual(['Hello']);
  await page.waitForTimeout(800);
  await expect(page).toHaveTitle(/^Document2/);
});

/** The next list read from the store takes `ms` longer, and those after it do not. */
async function slowOnce(page: Page, ms: number): Promise<void> {
  await page.evaluate((wait) => {
    const getAll = IDBObjectStore.prototype.getAll;
    const success = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!;
    IDBObjectStore.prototype.getAll = function (...args) {
      IDBObjectStore.prototype.getAll = getAll;
      const request = getAll.apply(this, args);
      Object.defineProperty(request, 'onsuccess', { set: (f: (e: Event) => void) => success.set!.call(request, (e: Event) => setTimeout(() => f.call(request, e), wait)) });
      return request;
    };
  }, ms);
}

test('a New slower than the one pressed after it doesn’t open over it, splitting what is typed', async ({ app, page }) => {
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  await slowOnce(page, 1500);
  await app.run('file.new');
  await page.waitForTimeout(300);
  await app.run('file.new');
  await page.keyboard.type('He');
  await expect(page).toHaveTitle(/^Document2/);
  await page.waitForTimeout(1800); // the first New's wait is over
  await page.keyboard.type('llo');
  await app.idle();
  await expect(page).toHaveTitle(/^Document2/);
  expect((await app.outline())!.map((p) => p.text)).toEqual(['Hello']);
});

test('a document opened after New stays open when the New is ready', async ({ app, page }) => {
  await app.blank();
  await app.type('first');
  await waitForSaved(page);
  const first = await page.title();
  await app.menu('File', 'New');
  await expect(page).not.toHaveTitle(first);
  await app.type('second');
  await waitForSaved(page);
  await slowOnce(page, 1500);
  await app.menu('File', 'New');
  await page.goBack();
  await expect(page).toHaveTitle(reopened(first));
  await page.waitForTimeout(1800);
  await app.idle();
  await expect(page).toHaveTitle(reopened(first));
  expect((await app.outline())!.map((p) => p.text)).toEqual(['first']);
});

test('the loading screen covers the old document while a new one is made', async ({ app, page }) => {
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  await slowStore(page, 1500);
  await app.menu('File', 'New');
  const loading = page.getByRole('status').filter({ hasText: 'Loading New document…' });
  await expect(loading).toBeVisible();
  await expect(page).toHaveTitle(/^Document2/);
  await expect(loading).toBeHidden();
});

test('nothing changes on screen for the first moment, so a quick New shows no loading screen', async ({ app, page }) => {
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  await slowStore(page, 1500);
  // Whether it is up (keeping typing out of the old document), and whether it can be seen, just after New and a while later.
  const seen = await page.evaluate(async () => {
    const look = () => {
      const el = document.querySelector<HTMLElement>('.wm-loading')!;
      return [!el.hidden, getComputedStyle(el).visibility];
    };
    const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    window.golem.commands.run('file.new');
    await after(100);
    const soon = look();
    await after(700);
    return [soon, look()];
  });
  expect(seen).toEqual([
    [true, 'hidden'],
    [true, 'visible'],
  ]);
});

/** From now on, reading a saved document takes `ms` longer a step. */
async function slowReads(page: Page, ms: number): Promise<void> {
  await page.evaluate((wait) => {
    const get = IDBObjectStore.prototype.get;
    const success = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!;
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      Object.defineProperty(request, 'onsuccess', { set: (f: (e: Event) => void) => success.set!.call(request, (e: Event) => setTimeout(() => f.call(request, e), wait)) });
      return request;
    };
  }, ms);
}

test('any document asked for covers the open one until it is here, and names itself', async ({ app, page }) => {
  await app.blank();
  await app.type('first');
  await waitForSaved(page);
  const first = await page.title();
  const source = await page.evaluate(() => new URLSearchParams(location.search).get('doc'));
  expect(source).toMatch(/^local:/);
  await app.menu('File', 'New');
  await expect(page).not.toHaveTitle(first);
  await app.type('second');
  await waitForSaved(page);
  const second = await page.title();
  await slowReads(page, 800);
  // As a link to a document opens it: nothing but the opening itself shows the loading screen.
  await page.evaluate((s) => void window.golem.doc.open(s!), source);
  await expect(page.locator('.wm-loading')).toContainText(first.replace(' - Golem Docs', ''), { timeout: 1000 });
  await page.keyboard.type('stray');
  await expect(page).toHaveTitle(second);
  await expect(page).toHaveTitle(reopened(first), { timeout: 20_000 });
  await expect(page.locator('.wm-loading')).toBeHidden({ timeout: 20_000 });
  await app.idle();
  expect((await app.outline())!.map((p) => p.text)).toEqual(['first']);
});

test('going back to a document: the one left is covered, and can’t be typed into unseen', async ({ app, page }) => {
  await app.blank();
  await app.type('first');
  await waitForSaved(page);
  const first = await page.title();
  await app.menu('File', 'New');
  await expect(page).not.toHaveTitle(first);
  await app.type('second');
  await waitForSaved(page);
  const second = await page.title();
  await slowReads(page, 800);
  await app.menu('File', 'Go Back');
  await expect(page.locator('.wm-loading')).toBeVisible();
  await page.keyboard.type('stray');
  await page.keyboard.press('Backspace');
  await expect(page).toHaveTitle(second); // still on its way, or this test shows nothing
  await expect(page).toHaveTitle(reopened(first), { timeout: 20_000 });
  await expect(page.locator('.wm-loading')).toBeHidden({ timeout: 20_000 });
  await app.idle();
  expect((await app.outline())!.map((p) => p.text)).toEqual(['first']);
  await app.menu('File', 'Go Forward');
  await expect(page).toHaveTitle(reopened(second), { timeout: 20_000 });
  await expect(page.locator('.wm-loading')).toBeHidden({ timeout: 20_000 });
  await app.idle();
  expect((await app.outline())!.map((p) => p.text)).toEqual(['second']);
});

/** Gives a document pane the keyboard as a person does: a click in it. */
async function clickPane(page: Page, id: string): Promise<void> {
  const r = await page.evaluate((pane) => window.golem.panes.list().find((p) => p.id === pane)!.rect!, id);
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
  await expect.poll(() => page.evaluate(() => window.golem.panes.active())).toBe(id);
}

/** The document panes' titles, the first pane's first. */
const paneTitles = (page: Page): Promise<string[]> => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document').map((p) => p.title));

/** Two panes side by side, a document in each ("before" and "side"), the first with the keyboard: their ids. */
async function twoPanes(app: App, page: Page): Promise<[string, string]> {
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  const first = (await page.evaluate(() => window.golem.panes.active()))!;
  const other = (await page.evaluate((id) => window.golem.panes.split(id), first))!;
  await app.idle();
  await clickPane(page, other);
  await app.menu('File', 'New');
  await expect.poll(async () => (await paneTitles(page))[1]).toMatch(/^Document2/);
  await app.idle();
  await app.type('side');
  await waitForSaved(page);
  await clickPane(page, first);
  return [first, other];
}

test('going to another pane before the new document opens: typing there is that pane’s', async ({ app, page }) => {
  const [, other] = await twoPanes(app, page);
  await slowStore(page, 1500);
  await app.menu('File', 'New');
  await clickPane(page, other);
  await page.keyboard.press('End');
  await page.keyboard.type(' mine');
  // At once, while the new document is still on its way.
  await expect.poll(async () => (await app.outline())?.map((p) => p.text).join(' '), { timeout: 1000 }).toBe('side mine');
  // The new document opens where it was asked for, and doesn't take the keyboard from the other pane.
  await expect.poll(async () => (await paneTitles(page))[0]).toMatch(/^Document3/);
  await page.keyboard.type(' still');
  await app.idle();
  await expect.poll(async () => (await app.outline())?.map((p) => p.text).join(' '), { timeout: 3000 }).toBe('side mine still');
  await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
});

test('a text editor that can’t be fetched gives the open document its keys back', async ({ app, page }) => {
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  await page.route(/textEditor\/view\.ts/, (route) => route.abort());
  await newOfType(page, 'txt', 'Plain Text (.txt)');
  await page.keyboard.type('lost');
  await page.waitForTimeout(1500);
  await app.type(' after');
  await app.idle();
  const words = (await app.outline())!.map((p) => p.text).join(' ');
  expect(words).toContain('after');
  expect(words).not.toContain('lost');
});

test('going to another pane while a text editor is fetched: the file opens in its own pane, and nothing stays covered', async ({ app, page }) => {
  const [, other] = await twoPanes(app, page);
  await page.route(/textEditor\/view\.ts/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await newOfType(page, 'txt', 'Plain Text (.txt)');
  await page.waitForTimeout(300);
  await clickPane(page, other);
  await expect.poll(async () => (await paneTitles(page))[0], { timeout: 15_000 }).toMatch(/\.txt$/);
  expect((await paneTitles(page))[1]).not.toMatch(/\.txt$/);
  await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
  expect(await page.evaluate(() => window.golem.panes.active())).toBe(other);
});

test('asking for the document already open gives up a New still on its way', async ({ app, page }) => {
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  const old = await page.title();
  await page.evaluate(() => window.golem.panes.show('files'));
  const row = page.locator('.wm-files .wm-files-file', { hasText: old.replace(' - Golem Docs', '') }).first();
  await expect(row).toBeVisible();
  await app.focus();
  await slowOnce(page, 2000);
  await app.run('file.new');
  await row.click();
  await page.waitForTimeout(2800);
  await app.idle();
  await expect(page).toHaveTitle(reopened(old));
  await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
  expect((await app.outline())!.map((p) => p.text)).toEqual(['before']);
});

test('Go Back from the keyboard works while a new document is on its way, and is not kept for it', async ({ app, page }) => {
  await app.blank();
  await app.type('first');
  await waitForSaved(page);
  const first = await page.title();
  await app.menu('File', 'New');
  await expect(page).not.toHaveTitle(first);
  await app.type('second');
  await waitForSaved(page);
  await slowOnce(page, 2500);
  await app.run('file.new');
  await page.keyboard.press((await page.evaluate(() => /Mac/.test(navigator.platform))) ? 'Control+-' : 'Alt+ArrowLeft');
  await expect(page).toHaveTitle(reopened(first), { timeout: 2000 });
  await page.waitForTimeout(2800);
  await app.idle();
  await expect(page).toHaveTitle(reopened(first));
});

test('a file slow to read doesn’t open over a New pressed after it', async ({ app, page }) => {
  await app.blank();
  await app.type('before');
  await waitForSaved(page);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return read.call(this);
    };
  });
  const chooser = page.waitForEvent('filechooser');
  await app.menu('File', 'Import…');
  await (await chooser).setFiles({ name: 'slow.md', mimeType: 'text/markdown', buffer: Buffer.from('# Slow') });
  await expect(page.locator('.wm-loading')).toContainText('slow.md');
  await app.run('file.new');
  await page.keyboard.type('Hello');
  await page.waitForTimeout(2200);
  await app.idle();
  await expect(page).toHaveTitle(/^Document2/);
  expect((await app.outline())!.map((p) => p.text)).toEqual(['Hello']);
});

for (const [search, option, ext] of [
  ['png', 'PNG Image (.png)', '.png'],
  ['svg', 'SVG Drawing (.svg)', '.svg'],
] as const)
  test(`New › ${ext}, then on to another pane: it never takes the keyboard, and is finished on coming back`, async ({ app, page }) => {
    const [first, other] = await twoPanes(app, page);
    await slowStore(page, 1000);
    await newOfType(page, search, option);
    await clickPane(page, other);
    await page.keyboard.press('End');
    await page.keyboard.type(' typed the whole time it was made', { delay: 80 });
    await app.idle();
    await expect.poll(async () => (await app.outline())?.map((p) => p.text)).toEqual(['side typed the whole time it was made']);
    await clickPane(page, first);
    await expect.poll(async () => (await paneTitles(page))[0], { timeout: 15_000 }).toMatch(new RegExp(`\\${ext}$`));
    await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
    // The drawing's own editor has started, not just its picture.
    if (ext === '.svg') await expect.poll(() => page.evaluate(() => window.golem.commands.list().some((c) => c.id.startsWith('vector.') && c.enabled)), { timeout: 10_000 }).toBe(true);
  });

test('a file being read, then on to another pane: it opens where it was asked for, and leaves the keyboard alone', async ({ app, page }) => {
  const [, other] = await twoPanes(app, page);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return read.call(this);
    };
  });
  const chooser = page.waitForEvent('filechooser');
  await app.menu('File', 'Import…');
  await (await chooser).setFiles({ name: 'slow.md', mimeType: 'text/markdown', buffer: Buffer.from('# Slow') });
  await expect(page.locator('.wm-loading:visible')).toContainText('slow.md');
  await clickPane(page, other);
  await page.keyboard.press('End');
  await page.keyboard.type(' typed the whole time it was read', { delay: 80 });
  await expect.poll(async () => (await paneTitles(page))[0]).toMatch(/^slow/);
  await app.idle();
  await expect.poll(async () => (await app.outline())?.map((p) => p.text)).toEqual(['side typed the whole time it was read']);
  await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
});

test('New › .png, on to another pane, and that pane closed: the picture is still made', async ({ app, page }) => {
  const [, other] = await twoPanes(app, page);
  await slowStore(page, 1000);
  await newOfType(page, 'png', 'PNG Image (.png)');
  await clickPane(page, other);
  await expect.poll(async () => (await paneTitles(page))[0]).toMatch(/^Document3/);
  await app.idle();
  await app.menu('Window', 'Close Pane');
  await expect.poll(async () => paneTitles(page), { timeout: 15_000 }).toEqual([expect.stringMatching(/\.png$/)]);
  await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
});

for (const [search, option] of [
  ['docx', 'Word Document (.docx)'],
  ['png', 'PNG Image (.png)'],
] as const)
  test(`${option} asked for in a pane that is then closed: the pane that is left takes typing at once`, async ({ app, page }) => {
    const [, other] = await twoPanes(app, page);
    await clickPane(page, other);
    await slowStore(page, 1500);
    await newOfType(page, search, option);
    await page.keyboard.type('lost');
    await app.menu('Window', 'Close Pane');
    await expect.poll(async () => (await paneTitles(page)).length).toBe(1);
    await page.keyboard.press('End');
    await page.keyboard.type(' and more');
    await expect.poll(async () => (await app.outline())?.map((p) => p.text), { timeout: 5000 }).toEqual([expect.stringMatching(/^\w+ and more$/)]);
  });
