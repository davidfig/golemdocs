// Clicks on a document's name in the Files sidebar: a click on the open one leaves it as it is, and a double-click renames it there. The
// double-click runs in WebKit too, the engine of the Mac app.

import { test as plain, webkit, type Browser, type Page } from '@playwright/test';
import { App, expect, test } from './fixtures';
import { readFileSync } from 'node:fs';
import { buildDocx, buildPng, fixture, importFile, text, waitForSaved, type Upload } from './helpers';

const panel = (page: Page) => page.locator('.wm-files');
const row = (page: Page, name: string) => panel(page).locator('.wm-files-file').filter({ hasText: name });
const names = async (page: Page) => (await panel(page).locator('.wm-files-file .wm-files-name').allTextContents()).sort();
const field = (page: Page) => panel(page).locator('.wm-files-rename');
/** The name in the title bar (the field in the sidebar has the same label). */
const title = (page: Page) => page.locator('.wm-doctitle').getByLabel('Document name');

/** Presses a document's row as a hand does, holding the button a moment; `times` 2: a double-click. */
async function click(page: Page, name: string, times = 1): Promise<void> {
  const box = (await row(page, name).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  for (let clickCount = 1; clickCount <= times; clickCount++) {
    await page.mouse.down({ clickCount });
    await page.waitForTimeout(60);
    await page.mouse.up({ clickCount });
    await page.waitForTimeout(60);
  }
}

type Watched = { opened: number; hold: boolean; holdWorkers: boolean; held: (() => void)[]; workers: Worker[] };

/** Counts the times a document begins to open (its loading screen is asked for), and lets a test hold an opening back and reach the workers. */
async function watchOpening(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const watched: Watched = { opened: 0, hold: false, holdWorkers: false, held: [], workers: [] };
    (window as unknown as { watched: Watched }).watched = watched;
    const get = IDBObjectStore.prototype.get;
    const success = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!;
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      if (watched.hold) Object.defineProperty(request, 'onsuccess', { set: (f: (e: Event) => void) => success.set!.call(request, (e: Event) => void (watched.hold ? watched.held.push(() => f.call(request, e)) : f.call(request, e))) });
      return request;
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      if (!watched.workers.includes(this)) watched.workers.push(this);
      const send = () => (post as (...a: unknown[]) => void).apply(this, args);
      if (watched.holdWorkers) watched.held.push(send);
      else send();
    } as typeof post;
    new MutationObserver((changes) => {
      for (const { target } of changes) if (target instanceof HTMLElement && target.classList.contains('wm-loading') && !target.hidden) watched.opened++;
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  });
}
const opened = (page: Page) => page.evaluate(() => (window as unknown as { watched: Watched }).watched.opened);
const hold = (page: Page) => page.evaluate(() => void ((window as unknown as { watched: Watched }).watched.hold = true));
/** What the workers are asked waits too: a document begins to open, and doesn't get to its first page. */
const holdWorkers = (page: Page) => page.evaluate(() => void ((window as unknown as { watched: Watched }).watched.holdWorkers = true));
const heldBack = (page: Page) => page.evaluate(() => (window as unknown as { watched: Watched }).watched.held.length);
const release = (page: Page) =>
  page.evaluate(() => {
    const { watched } = window as unknown as { watched: Watched };
    watched.hold = watched.holdWorkers = false;
    for (const go of watched.held.splice(0)) go();
  });

/** These files, kept in this browser (the last is open), with the sidebar showing. */
async function begin(app: App, page: Page, files: Upload[]): Promise<void> {
  await watchOpening(page);
  await app.goto('?doc=welcome');
  for (const file of files) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  // (A page of the test's own starts with it open, the fixture's with it closed.)
  if (!(await panel(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(row(page, files.at(-1)!.name.split('.')[0]!)).toHaveClass(/wm-files-current/);
  await app.idle();
}

for (const file of [{ name: 'Plan.docx', buffer: buildDocx(['the plan']) }, text('Plan.md', 'the plan'), text('Plan.txt', 'the plan'), { name: 'Plan.xlsx', buffer: fixture('sheets/charts-excel.xlsx').buffer }] as Upload[])
  test(`a click on the open document does not open it again, and gives it the keyboard: ${file.name}`, async ({ app, page }) => {
    await begin(app, page, [file]);
    const before = await opened(page);
    await row(page, 'Plan').click();
    await page.waitForTimeout(400);
    await row(page, 'Plan').click();
    await page.waitForTimeout(800);
    expect(await opened(page)).toBe(before);
    expect(await panel(page).evaluate((el) => el.contains(document.activeElement))).toBe(false);
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA');
    // The document's menu has Open too: the same.
    await row(page, 'Plan').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
    await page.waitForTimeout(400);
    expect(await opened(page)).toBe(before);
  });

test('what was typed can still be undone after a click on the open document’s name', async ({ app, page }) => {
  await begin(app, page, [{ name: 'Plan.docx', buffer: buildDocx(['the plan']) }]);
  await app.type('more ');
  await waitForSaved(page, 'Plan.docx');
  await row(page, 'Plan').click();
  await app.idle();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => app.text()).not.toContain('more');
});

test('the document still showing is opened again when another is on its way in its place', async ({ app, page }) => {
  await begin(app, page, [text('Other.md', 'the other'), text('Plan.md', 'the plan')]);
  await hold(page);
  await row(page, 'Other').click();
  await expect.poll(() => heldBack(page)).toBeGreaterThan(0);
  await row(page, 'Plan').click();
  await release(page);
  await app.idle();
  await expect(title(page)).toHaveValue('Plan');
  await expect(row(page, 'Plan')).toHaveClass(/wm-files-current/);
  await expect.poll(() => app.text()).toContain('the plan');
  await expect(page.locator('.wm-loading')).toBeHidden();
});

test('a click opens the document again when it has failed', async ({ app, page }) => {
  await begin(app, page, [text('Plan.md', 'the plan')]);
  const before = await opened(page);
  await page.evaluate(() => {
    for (const worker of (window as unknown as { watched: Watched }).watched.workers) worker.dispatchEvent(new ErrorEvent('error', { message: 'gone' }));
  });
  await expect(page.locator('.wm-toast')).toBeVisible();
  await row(page, 'Plan').click();
  await expect.poll(() => opened(page)).toBeGreaterThan(before);
  await expect.poll(() => app.text()).toContain('the plan');
});

test('what was changed in another tab of this browser shows after a click', async ({ app, page }) => {
  await begin(app, page, [text('Plan.md', 'the plan')]);
  const before = await opened(page);
  const other = await page.context().newPage();
  await other.route('**/api/auth/me', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ user: null }) }));
  const there = new App(other);
  await there.goto(new URL(page.url()).search);
  await there.type('more ');
  await waitForSaved(other, 'Plan.md');
  await row(page, 'Plan').click();
  await expect.poll(() => app.text()).toContain('more');
  // It is that version now: another click leaves it.
  const after = await opened(page);
  expect(after).toBeGreaterThan(before);
  await row(page, 'Plan').click();
  await page.waitForTimeout(500);
  expect(await opened(page)).toBe(after);
});

test('a text file shown as a document for printing goes back to the text editor with a click, also once it was edited and saved', async ({ app, page }) => {
  await page.addInitScript(() => void (window.open = () => ({ closed: false }) as Window));
  await begin(app, page, [text('Plan.txt', 'the plan')]);
  await app.menu('File', 'Print Preview');
  await expect.poll(() => app.inTextEditor()).toBe(false);
  await app.idle();
  await app.type('more ');
  await waitForSaved(page, 'Plan.txt');
  await row(page, 'Plan').click();
  await expect.poll(() => app.inTextEditor()).toBe(true);
  await expect.poll(() => app.text()).toContain('more');
});

for (const [view, file, command] of [
  ['its Markdown source', text('Plan.md', 'the *plan*'), 'view.markdownSource'],
  ['a web page as a document', text('Plan.html', '<!doctype html><title>Plan</title><script>1</script><p>the plan</p>'), 'view.html.document'],
] as [string, Upload, string][])
  test(`a click on the open document leaves a view it doesn’t open in by itself: ${view}`, async ({ app, page }) => {
    await begin(app, page, [file]);
    const checked = () => page.evaluate((id) => !!window.golem.commands.list(id).find((c) => c.id === id)?.checked, command);
    await expect.poll(checked).toBe(false);
    await app.run(command);
    await expect.poll(checked).toBe(true);
    await app.idle();
    await row(page, 'Plan').click();
    await expect.poll(checked).toBe(false);
  });

test('in a second pane, the document asked for last is the one that opens, though it had begun to open before', async ({ app, page }) => {
  await begin(app, page, [{ name: 'alpha.docx', buffer: buildDocx(['first']) }, { name: 'beta.docx', buffer: buildDocx(['second']) }]);
  const panes = () => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document'));
  await page.evaluate((id) => window.golem.panes.split(id), (await panes())[0]!.id);
  await expect.poll(async () => (await panes()).length).toBe(2);
  await app.idle();
  const { x, y, width, height } = (await panes())[1]!.rect!;
  await page.mouse.click(x + width / 2, y + height - 60);
  await expect.poll(async () => (await panes())[1]!.active).toBe(true);
  await holdWorkers(page);
  await row(page, 'alpha').click();
  await expect.poll(async () => (await panes())[1]!.title).toContain('alpha');
  await hold(page);
  await row(page, 'beta').click();
  await page.waitForTimeout(300);
  await row(page, 'alpha').click();
  await page.waitForTimeout(300);
  await release(page);
  await app.idle();
  await page.waitForTimeout(500);
  expect((await panes())[1]!.title).toContain('alpha');
  await expect.poll(() => app.text()).toContain('first');
});

for (const [where, second] of [['the first pane', false], ['a second pane', true]] as const)
  test(`in ${where}, a locked PDF whose password was not given is asked for again from the command palette`, async ({ app, page }) => {
    await begin(app, page, [text('Plan.md', 'the plan')]);
    const dialog = page.getByRole('dialog', { name: 'Password Required' });
    const locked = readFileSync(new URL('../../pdf/test/fixtures/aes-128.pdf', import.meta.url));
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), app.menu('File', 'Import…')]);
    await chooser.setFiles({ name: 'locked.pdf', mimeType: 'application/pdf', buffer: locked });
    await dialog.getByLabel('Password').fill('user');
    await dialog.getByLabel('Password').press('Enter');
    await expect(row(page, 'locked')).toHaveClass(/wm-files-current/);
    await app.idle();
    await row(page, 'Plan').click();
    await expect(title(page)).toHaveValue('Plan');
    await app.idle();
    if (second) {
      const panes = () => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document'));
      await page.evaluate((id) => window.golem.panes.split(id), (await panes())[0]!.id);
      await expect.poll(async () => (await panes()).length).toBe(2);
      await app.idle();
      const { x, y, width, height } = (await panes())[1]!.rect!;
      await page.mouse.click(x + width / 2, y + height - 60);
      await expect.poll(async () => (await panes())[1]!.active).toBe(true);
    }
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'Command palette' }).click();
      const palette = page.getByRole('dialog', { name: 'Command palette' });
      await palette.getByRole('combobox').fill('locked');
      await palette.getByRole('option').filter({ hasText: 'locked.pdf' }).click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
    }
  });

test('a document just converted to another format is not opened again by a click', async ({ app, page }) => {
  await begin(app, page, [text('Plan.md', 'the plan')]);
  await app.menu('File', 'Convert To', 'Word Document (.docx)');
  await expect(row(page, 'Plan.docx')).toHaveClass(/wm-files-current/);
  await app.idle();
  await page.waitForTimeout(500);
  const before = await opened(page);
  await row(page, 'Plan').click();
  await page.waitForTimeout(800);
  expect(await opened(page)).toBe(before);
});

for (const how of ['a move with no button down', 'the window losing the focus'])
  test(`a name field left by a press whose release never came goes at ${how}`, async ({ app, page }) => {
    await begin(app, page, [text('alpha.md', 'first'), text('beta.md', 'second')]);
    await row(page, 'beta').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await expect(field(page)).toBeFocused();
    const box = (await row(page, 'alpha').boundingBox())!;
    await page.mouse.move(box.x + 60, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(300);
    await expect(field(page)).toHaveCount(1);
    await page.evaluate((move) => window.dispatchEvent(move ? new PointerEvent('pointermove', { buttons: 0 }) : new FocusEvent('blur')), how.startsWith('a move'));
    await expect(field(page)).toHaveCount(0);
  });

test('on a narrow window, a click on the open document brings it forward from the Files pane', async ({ app, page }) => {
  await begin(app, page, [text('Plan.md', 'the plan')]);
  await page.setViewportSize({ width: 600, height: 800 });
  await page.evaluate(() => window.golem.panes.show('files'));
  await expect(row(page, 'Plan')).toBeVisible();
  const before = await opened(page);
  await row(page, 'Plan').click();
  await expect(panel(page)).toBeHidden();
  expect(await opened(page)).toBe(before);
});

test('in Recent, where opening a document moves it to the top, a double-click renames the one that was clicked', async ({ app, page }) => {
  await begin(app, page, [text('alpha.txt', 'first'), text('beta.txt', 'second'), text('gamma.txt', 'third')]);
  await panel(page).getByRole('button', { name: 'Recent', exact: true }).click();
  await row(page, 'alpha').dblclick({ delay: 60 });
  await expect(field(page)).toHaveValue('alpha');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('delta');
  await page.keyboard.press('Enter');
  await expect.poll(() => names(page)).toEqual(['beta.txt', 'delta.txt', 'gamma.txt']);
});

test('a double-click with Ctrl or Cmd picks, and one on a folder opens and closes it, as before', async ({ app, page }) => {
  await begin(app, page, [text('alpha.txt', 'first'), text('beta.txt', 'second')]);
  await page.getByRole('button', { name: 'New folder' }).click();
  await field(page).fill('Notes');
  await page.keyboard.press('Enter');
  const folder = panel(page).locator('.wm-files-folder', { hasText: 'Notes' });
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await folder.dblclick();
  await expect(folder).toHaveAttribute('aria-expanded', 'false');
  await expect(field(page)).toHaveCount(0);
  await row(page, 'alpha').dblclick({ modifiers: ['ControlOrMeta'] });
  await expect(field(page)).toHaveCount(0);
  await expect(row(page, 'beta')).toHaveClass(/wm-files-current/);
});

test.describe('with a finger', () => {
  test.use({ hasTouch: true });

  test('a tap in the document leaves the name being typed, and keeps it', async ({ app, page }) => {
    await begin(app, page, [text('Plan.md', 'the plan')]);
    await row(page, 'Plan').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('Trip');
    await page.touchscreen.tap(700, 500);
    await expect(field(page)).toHaveCount(0);
    await expect.poll(() => names(page)).toEqual(['Trip.md']);
  });

  test('a double tap on the open document’s name renames it, as a double-click does, without opening it again', async ({ app, page }) => {
    await begin(app, page, [text('Plan.md', 'the plan')]);
    const before = await opened(page);
    const box = (await row(page, 'Plan').boundingBox())!;
    for (let i = 0; i < 2; i++) await page.touchscreen.tap(box.x + 40, box.y + box.height / 2);
    await page.waitForTimeout(800);
    expect(await opened(page)).toBe(before);
    await expect(field(page)).toBeFocused();
  });
});

// --- In both engines ------------------------------------------------------------------------

plain.describe('double-click', () => {
  let close: (() => Promise<void>) | null = null;
  plain.afterEach(async () => {
    await close?.();
    close = null;
  });

  async function start(engine: 'chromium' | 'webkit', chromium: Browser, baseURL: string | undefined, files: Upload[]): Promise<{ app: App; page: Page }> {
    let own: Browser | null = null;
    if (engine === 'webkit') {
      try {
        own = await webkit.launch({ channel: undefined, args: [] });
      } catch {
        plain.skip(true, 'WebKit is not installed (pnpm exec playwright install webkit)');
      }
    }
    const context = await (own ?? chromium).newContext({ viewport: { width: 1280, height: 800 }, baseURL, permissions: [] });
    close = async () => {
      await context.close();
      await own?.close();
    };
    const page = await context.newPage();
    await page.route('**/api/auth/me', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ user: null }) }));
    const app = new App(page);
    await begin(app, page, files);
    return { app, page };
  }

  for (const engine of ['chromium', 'webkit'] as const) {
    plain(`${engine}: on the open document, its name is typed over, Enter keeps it with its extension, Escape does not`, async ({ browser, baseURL }) => {
      const { app, page } = await start(engine, browser, baseURL, [text('Plan.md', 'the plan')]);
      const before = await opened(page);
      await row(page, 'Plan').dblclick({ delay: 40 });
      await expect(field(page)).toHaveValue('Plan');
      await expect(field(page)).toBeFocused();
      // All of it is selected: typing replaces it.
      await page.keyboard.type('Trip');
      await page.keyboard.press('Escape');
      await expect(field(page)).toHaveCount(0);
      expect(await names(page)).toEqual(['Plan.md']);
      await row(page, 'Plan').dblclick({ delay: 40 });
      await page.keyboard.type('Trip');
      await page.keyboard.press('Enter');
      await expect.poll(() => names(page)).toEqual(['Trip.md']);
      await expect(title(page)).toHaveValue('Trip');
      expect(await opened(page)).toBe(before);
      await expect.poll(() => app.text()).toBe('the plan');
    });

    const files: Upload[] = [{ name: 'Plan.docx', buffer: buildDocx(['the plan']) }, text('Plan.txt', 'the plan'), { name: 'Plan.xlsx', buffer: fixture('sheets/charts-excel.xlsx').buffer }];
    // The other editors, which take the keyboard in their own ways.
    if (engine === 'chromium')
      files.push({ name: 'Plan.pptx', buffer: fixture('slides/review.pptx').buffer }, text('Plan.html', '<!doctype html><title>Plan</title><p>the plan</p>'), text('Plan.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="20" height="20"/></svg>'), { name: 'Plan.png', buffer: buildPng(40, 30) });
    for (const file of files)
      plain(`${engine}: on ${file.name}, not open yet, the name keeps the keyboard while the document opens`, async ({ browser, baseURL }) => {
        const { app, page } = await start(engine, browser, baseURL, [file, text('Other.md', 'the other')]);
        await hold(page);
        await row(page, 'Plan').dblclick({ delay: 40 });
        await expect(field(page)).toBeFocused();
        await page.keyboard.type('Tr');
        await expect.poll(() => heldBack(page)).toBeGreaterThan(0);
        await release(page);
        await expect(row(page, '')).toHaveCount(2);
        await expect(title(page)).toHaveValue('Plan');
        await expect(page.locator('.wm-loading')).toBeHidden();
        await app.idle();
        await page.waitForTimeout(500);
        await expect(field(page)).toBeFocused();
        await page.keyboard.type('ip');
        await expect(field(page)).toHaveValue('Trip');
        await page.keyboard.press('Enter');
        const extension = file.name.slice(file.name.indexOf('.'));
        await expect.poll(() => names(page)).toEqual(['Other.md', `Trip${extension}`]);
        await expect(title(page)).toHaveValue('Trip');
      });

    plain(`${engine}: a click in the document leaves the name being typed, and keeps it`, async ({ browser, baseURL }) => {
      const { app, page } = await start(engine, browser, baseURL, [text('Plan.md', 'the plan'), text('Other.md', 'the other')]);
      await row(page, 'Plan').dblclick({ delay: 40 });
      await expect.poll(() => title(page).inputValue()).toBe('Plan');
      await app.idle();
      await expect(field(page)).toBeFocused();
      await page.keyboard.type('Trip');
      await page.mouse.click(700, 500);
      await expect(field(page)).toHaveCount(0);
      await expect.poll(() => names(page)).toEqual(['Other.md', 'Trip.md']);
      await page.keyboard.type('X');
      await expect.poll(() => app.text()).toContain('X');
      // So does F6, which goes on to another part of the window.
      await row(page, 'Trip').dblclick({ delay: 40 });
      await expect(field(page)).toBeFocused();
      await page.keyboard.type('Tour');
      await page.keyboard.press('F6');
      await expect(field(page)).toHaveCount(0);
      await expect.poll(() => names(page)).toEqual(['Other.md', 'Tour.md']);
    });

    plain(`${engine}: with a name field up, a press on another document opens it, and a double-click renames that one`, async ({ browser, baseURL }) => {
      const { app, page } = await start(engine, browser, baseURL, [text('alpha.txt', 'first'), text('beta.txt', 'second'), text('gamma.txt', 'third')]);
      await row(page, 'gamma').dblclick({ delay: 40 });
      await expect(field(page)).toBeFocused();
      await click(page, 'alpha');
      await expect(title(page)).toHaveValue('alpha');
      await expect(field(page)).toHaveCount(0);
      // From the menu's Rename too, with something typed.
      await row(page, 'gamma').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      await expect(field(page)).toBeFocused();
      await page.keyboard.type('delta');
      await click(page, 'beta');
      await expect(title(page)).toHaveValue('beta');
      await expect.poll(() => names(page)).toEqual(['alpha.txt', 'beta.txt', 'delta.txt']);
      await app.idle();
      await row(page, 'beta').dblclick({ delay: 40 });
      await expect(field(page)).toHaveValue('beta');
      await click(page, 'alpha', 2);
      await expect(field(page)).toHaveValue('alpha');
      await expect(field(page)).toBeFocused();
    });

    plain(`${engine}: a document gone to without the mouse has the keyboard, not the name field`, async ({ browser, baseURL }) => {
      const { app, page } = await start(engine, browser, baseURL, [text('alpha.md', 'first'), text('beta.md', 'second')]);
      await row(page, 'alpha').dblclick({ delay: 40 });
      await expect(title(page)).toHaveValue('alpha');
      await app.idle();
      await expect(field(page)).toBeFocused();
      await app.run('file.back');
      await expect(title(page)).toHaveValue('beta');
      await app.idle();
      await page.keyboard.type('X');
      await expect.poll(() => app.text()).toContain('X');
      await expect(field(page)).toHaveCount(0);
      expect(await names(page)).toEqual(['alpha.md', 'beta.md']);
      await row(page, 'beta').dblclick({ delay: 40 });
      await expect(field(page)).toBeFocused();
      await app.run('file.new');
      await expect(title(page)).not.toHaveValue('beta');
      await app.idle();
      await page.keyboard.type('Y');
      await expect.poll(() => app.text()).toBe('Y');
      await expect(field(page)).toHaveCount(0);
      await expect(row(page, 'beta')).toHaveCount(1);
    });

    plain(`${engine}: two quick clicks on neighbouring names open the second, and a press let go off the name renames nothing`, async ({ browser, baseURL }) => {
      const { page } = await start(engine, browser, baseURL, [text('alpha.txt', 'first'), text('beta.txt', 'second'), text('gamma.txt', 'third')]);
      const alpha = (await row(page, 'alpha').boundingBox())!;
      const beta = (await row(page, 'beta').boundingBox())!;
      const edge = [alpha.y + alpha.height - 2, beta.y + 2] as const;
      await page.mouse.move(alpha.x + 60, edge[0]);
      await page.mouse.down();
      await page.mouse.up();
      await page.mouse.move(alpha.x + 60, edge[1]);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      await expect(title(page)).toHaveValue('beta');
      await page.waitForTimeout(400);
      await expect(field(page)).toHaveCount(0);
      await page.waitForTimeout(600);
      await page.mouse.move(alpha.x + 60, edge[0]);
      await page.mouse.down();
      await page.mouse.up();
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.move(alpha.x + 60, edge[1]);
      await page.mouse.up({ clickCount: 2 });
      await expect(title(page)).toHaveValue('alpha');
      await page.waitForTimeout(400);
      await expect(field(page)).toHaveCount(0);
    });

    plain(`${engine}: after Enter or Escape in the name field, its row has the keyboard`, async ({ browser, baseURL }) => {
      const { app, page } = await start(engine, browser, baseURL, [text('Plan.md', 'the plan')]);
      const focused = () => page.evaluate(() => (document.activeElement as HTMLElement).closest('.wm-files-row')?.textContent ?? document.activeElement?.tagName);
      await row(page, 'Plan').dblclick({ delay: 40 });
      await expect(field(page)).toBeFocused();
      await page.keyboard.press('Escape');
      await expect.poll(focused).toBe('Plan.md');
      await row(page, 'Plan').dblclick({ delay: 40 });
      await expect(field(page)).toBeFocused();
      await page.keyboard.type('Trip');
      await page.keyboard.press('Enter');
      await expect.poll(focused).toBe('Trip.md');
      await row(page, 'Trip').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      await expect(field(page)).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(focused).toBe('Trip.md');
      await app.idle();
      await page.waitForTimeout(500);
      expect(await focused()).toBe('Trip.md');
    });
  }
});
