// A document renamed before it has finished opening keeps the new name, and is saved under it.

import type { Page } from '@playwright/test';
import { expect, test, type App } from './fixtures';
import { buildDocx, buildPng, fixture, importFile, waitForSaved } from './helpers';

/** What the page asks its workers, what it reads from this browser's store, and what it fetches. */
type What = 'worker' | 'store' | 'fetch';
type Held = { holding: boolean; held: (() => void)[] };

/** Lets a test hold back what the page asks its workers, and what it reads from this browser's store, so an opening takes as long as the test needs. */
async function canHold(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const hold = { worker: { holding: false, held: [] }, store: { holding: false, held: [] }, fetch: { holding: false, held: [] } } as Record<What, Held>;
    (window as unknown as { hold: typeof hold }).hold = hold;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const send = () => (post as (...a: unknown[]) => void).apply(this, args);
      if (hold.worker.holding) hold.worker.held.push(send);
      else send();
    } as typeof post;
    const fetched = window.fetch;
    window.fetch = async (...args) => {
      if (hold.fetch.holding) await new Promise<void>((resolve) => hold.fetch.held.push(resolve));
      return fetched(...args);
    };
    const get = IDBObjectStore.prototype.get;
    const success = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!;
    IDBObjectStore.prototype.get = function (...args) {
      const request = get.apply(this, args);
      if (hold.store.holding) Object.defineProperty(request, 'onsuccess', { set: (f: (e: Event) => void) => success.set!.call(request, (e: Event) => void hold.store.held.push(() => f.call(request, e))) });
      return request;
    };
  });
}

const holdBack = (page: Page, what: What) => page.evaluate((w) => void ((window as unknown as { hold: Record<string, Held> }).hold[w]!.holding = true), what);
/** From now on nothing more is held; what was stays so until `release`. */
const holdNoMore = (page: Page, what: What) => page.evaluate((w) => void ((window as unknown as { hold: Record<string, Held> }).hold[w]!.holding = false), what);
const release = (page: Page, what: What) =>
  page.evaluate((w) => {
    const held = (window as unknown as { hold: Record<string, Held> }).hold[w]!;
    held.holding = false;
    for (const go of held.held.splice(0)) go();
  }, what);

const title = (page: Page) => page.getByLabel('Document name');

/** The names of the documents saved in this browser. */
const saved = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const request = indexedDB.open('word');
        request.onsuccess = () => {
          const all = request.result.transaction('meta').objectStore('meta').getAll();
          all.onsuccess = () => {
            request.result.close();
            resolve((all.result as { name: string }[]).map((d) => d.name).sort());
          };
        };
      }),
  );

/** Saves files in this browser, leaving the welcome document open; their ids. */
async function store(app: App, page: Page, files: [string, Buffer | string][]): Promise<string[]> {
  const ids: string[] = [];
  for (const [name, bytes] of files) {
    await importFile(app, { name, buffer: Buffer.from(bytes) });
    await waitForSaved(page, name);
    ids.push(new URL(page.url()).searchParams.get('doc')!.replace(/^local:/, ''));
  }
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await expect(title(page)).toHaveValue(/Welcome/);
  return ids;
}

const startOpening = (page: Page, id: string) => page.evaluate((i) => void window.golem.doc.open(`local:${i}`), id);

async function rename(page: Page, typed: string): Promise<void> {
  await title(page).click();
  await title(page).fill(typed);
  await page.keyboard.press('Enter');
}

async function renameInSidebar(page: Page, name: string, typed: string): Promise<void> {
  await page.locator('.wm-files .wm-files-file').filter({ hasText: name }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.locator('.wm-files-rename').fill(typed);
  await page.keyboard.press('Enter');
}

async function begin(app: App, page: Page): Promise<void> {
  await canHold(page);
  await app.goto('?doc=welcome');
}

for (const [name, bytes, renamed] of [
  ['Plan.docx', buildDocx(['the plan']), 'Plan B.docx'],
  ['Plan.md', 'the plan', 'Plan B.md'],
] as const)
  test(`${name} renamed in its title while it opens keeps the new name`, async ({ app, page }) => {
    await begin(app, page);
    const [id] = await store(app, page, [[name, bytes]]);
    await holdBack(page, 'worker');
    await startOpening(page, id!);
    await expect(title(page)).toHaveValue('Plan');
    await rename(page, 'Plan B');
    await expect(title(page)).toHaveValue('Plan B');
    await release(page, 'worker');
    await expect(page.locator('.wm-loading')).toBeHidden();
    await app.ready();
    await expect.poll(() => saved(page)).toEqual([renamed]);
    await expect(title(page)).toHaveValue('Plan B');
    expect(await app.text()).toContain('the plan');
    await page.reload();
    await app.ready();
    await expect(title(page)).toHaveValue('Plan B');
  });

test('renamed in the Files sidebar while it opens', async ({ app, page }) => {
  await begin(app, page);
  const [id] = await store(app, page, [['Plan.docx', buildDocx(['the plan'])]]);
  await app.menu('Window', 'Files Sidebar');
  await holdBack(page, 'worker');
  await startOpening(page, id!);
  await expect(title(page)).toHaveValue('Plan');
  await renameInSidebar(page, 'Plan', 'Plan B');
  await release(page, 'worker');
  await expect.poll(() => app.text()).toContain('the plan');
  await expect.poll(() => saved(page)).toEqual(['Plan B.docx']);
  await expect(title(page)).toHaveValue('Plan B');
});

test('renamed while it opens, then another document opened straight away: each keeps its own name', async ({ app, page }) => {
  await begin(app, page);
  const [plan, other] = await store(app, page, [
    ['Plan.docx', buildDocx(['the plan'])],
    ['Other.docx', buildDocx(['the other'])],
  ]);
  await holdBack(page, 'worker');
  await startOpening(page, plan!);
  await expect(title(page)).toHaveValue('Plan');
  await rename(page, 'Plan B');
  await startOpening(page, other!);
  await expect(title(page)).toHaveValue('Other');
  // Kept without waiting for the first document, which is never read now.
  await expect.poll(() => saved(page)).toEqual(['Other.docx', 'Plan B.docx']);
  await release(page, 'worker');
  await expect.poll(() => app.text()).toContain('the other');
  await expect.poll(() => saved(page)).toEqual(['Other.docx', 'Plan B.docx']);
  await expect(title(page)).toHaveValue('Other');
  await page.evaluate((i) => window.golem.doc.open(`local:${i}`), plan!);
  await expect(title(page)).toHaveValue('Plan B');
  await expect.poll(() => app.text()).toContain('the plan');
});

for (const [name, bytes, renamed] of [
  ['Plan.docx', buildDocx(['the plan']), 'Plan B.docx'],
  ['main.py', 'print("hello")', 'Plan B.py'],
  ['Table.xlsx', fixture('sheets/charts-excel.xlsx').buffer, 'Plan B.xlsx'],
] as const)
  test(`${name} renamed in the Files sidebar while it is still being read`, async ({ app, page }) => {
    await begin(app, page);
    const [id] = await store(app, page, [[name, bytes]]);
    await app.menu('Window', 'Files Sidebar');
    await holdBack(page, 'store');
    await startOpening(page, id!);
    await expect.poll(() => page.evaluate(() => (window as unknown as { hold: Record<string, Held> }).hold.store!.held.length)).toBeGreaterThan(0);
    await holdNoMore(page, 'store');
    await renameInSidebar(page, name.split('.')[0]!, 'Plan B');
    await expect.poll(() => saved(page)).toEqual([renamed]);
    await release(page, 'store');
    await expect(title(page)).toHaveValue('Plan B');
    // Changed and saved again, it is still called that.
    await expect(page.locator('.wm-loading')).toBeHidden();
    await expect.poll(() => saved(page)).toEqual([renamed]);
  });

test('a picture named as another format still opens under its own, and a name given while it opens is kept', async ({ app, page }) => {
  await begin(app, page);
  await importFile(app, { name: 'Photo.pdf', buffer: buildPng(8, 8) });
  await waitForSaved(page, 'Photo.png');
  const id = new URL(page.url()).searchParams.get('doc')!.replace(/^local:/, '');
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await expect(title(page)).toHaveValue(/Welcome/);
  await holdBack(page, 'worker');
  await startOpening(page, id);
  await expect(title(page)).toHaveValue('Photo');
  await rename(page, 'Sunset');
  await release(page, 'worker');
  await expect.poll(() => saved(page)).toEqual(['Sunset.png']);
  await expect(page.locator('.wm-loading')).toBeHidden();
  await expect(title(page)).toHaveValue('Sunset');
});

test('a deck renamed while it is being read, and left before it has been, keeps the new name', async ({ app, page }) => {
  await begin(app, page);
  const [plan, other] = await store(app, page, [
    ['Plan.pptx', fixture('slides/review.pptx').buffer],
    ['Other.docx', buildDocx(['the other'])],
  ]);
  // The first deck a page opens waits for the slides' fonts.
  await page.reload();
  await app.ready();
  await holdBack(page, 'fetch');
  await startOpening(page, plan!);
  await expect(title(page)).toHaveValue('Plan');
  await rename(page, 'Plan B');
  await expect.poll(() => saved(page)).toEqual(['Other.docx', 'Plan B.pptx']);
  await startOpening(page, other!);
  await expect(title(page)).toHaveValue('Other');
  await release(page, 'fetch');
  await app.idle();
  await expect(title(page)).toHaveValue('Other');
  expect(await saved(page)).toEqual(['Other.docx', 'Plan B.pptx']);
});

for (const [name, bytes] of [
  ['Plan.docx', buildDocx(['the plan'])],
  ['Plan.txt', 'the plan'],
] as const)
  test(`${name} renamed in the Files sidebar while it is being read for a second pane, and again from the first pane`, async ({ app, page }) => {
    const extension = name.slice(name.indexOf('.'));
    const panes = () => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document'));
    const names = async () => (await panes()).map((p) => p.title);
    const clickPane = async (index: number) => {
      const { x, y, width, height } = (await panes())[index]!.rect!;
      await page.mouse.click(x + width / 2, y + height / 2);
      await expect.poll(async () => (await panes())[index]!.active).toBe(true);
    };
    await begin(app, page);
    await store(app, page, [[name, bytes]]);
    await app.menu('Window', 'Files Sidebar');
    await holdBack(page, 'store');
    await page.locator('.wm-files .wm-files-file').filter({ hasText: 'Plan' }).click({ modifiers: ['Alt'] });
    await expect.poll(() => page.evaluate(() => (window as unknown as { hold: Record<string, Held> }).hold.store!.held.length)).toBeGreaterThan(0);
    await holdNoMore(page, 'store');
    // Twice: what was read has the first of its names.
    await renameInSidebar(page, 'Plan', 'Draft');
    await expect.poll(() => saved(page)).toEqual([`Draft${extension}`]);
    await renameInSidebar(page, 'Draft', 'Trip');
    await expect.poll(() => saved(page)).toEqual([`Trip${extension}`]);
    await release(page, 'store');
    await expect.poll(async () => (await names())[1]).toContain('Trip');
    await app.idle();

    // Open there, with the keyboard in the first pane.
    await clickPane(0);
    await renameInSidebar(page, 'Trip', 'Tour');
    await expect.poll(() => saved(page)).toEqual([`Tour${extension}`]);
    await expect.poll(async () => (await names())[1]).toContain('Tour');
    // An edit there is saved under that name.
    await clickPane(1);
    await page.keyboard.type('more '); // the text editors of both panes are there: the one with the keyboard
    await waitForSaved(page, `Tour${extension}`);
    expect(await saved(page)).toEqual([`Tour${extension}`]);
  });

for (const [typed, kept] of [
  ['Plan B', 'Plan B.html'],
  ['Plan.md', 'Plan.md'],
] as const)
  test(`an HTML page renamed ${typed} while it is put together, and left before it is shown, keeps the new name`, async ({ app, page }) => {
    await begin(app, page);
    const [plan, other] = await store(app, page, [
      ['Plan.html', '<!doctype html><title>Plan</title><p>the plan</p><script>document.title = "Plan";</script>'],
      ['Other.docx', buildDocx(['the other'])],
    ]);
    // The first page shown waits for the code that shows pages.
    await page.reload();
    await app.ready();
    let arrive = () => {};
    const held = new Promise<void>((resolve) => (arrive = resolve));
    await page.route('**/src/pages/**', async (route) => {
      await held;
      await route.continue();
    });
    await startOpening(page, plan!);
    await expect(title(page)).toHaveValue('Plan');
    await rename(page, typed);
    await startOpening(page, other!);
    await expect(title(page)).toHaveValue('Other');
    await expect.poll(() => saved(page)).toEqual(['Other.docx', kept]);
    arrive();
    await app.idle();
    await expect(title(page)).toHaveValue('Other');
  });

test('a picture kept under another format’s name, renamed in the Files sidebar while it is still being read', async ({ app, page }) => {
  await begin(app, page);
  const [photo] = await store(app, page, [['Photo.png', buildPng(40, 30)]]);
  // As it was kept before pictures were named for what they are: the picture itself.
  await page.evaluate(
    ({ id, png }) =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('word');
        request.onsuccess = () => {
          const tx = request.result.transaction(['meta', 'bytes'], 'readwrite');
          const get = tx.objectStore('meta').get(id);
          get.onsuccess = () => tx.objectStore('meta').put({ ...(get.result as object), name: 'Photo.pdf' });
          tx.objectStore('bytes').put(new Uint8Array(png).buffer, id);
          tx.oncomplete = () => (request.result.close(), resolve());
        };
      }),
    { id: photo!, png: [...buildPng(40, 30)] },
  );
  await page.reload();
  await app.ready();
  await expect.poll(() => saved(page)).toEqual(['Photo.pdf']);
  await app.menu('Window', 'Files Sidebar');
  await holdBack(page, 'store');
  await startOpening(page, photo!);
  await expect.poll(() => page.evaluate(() => (window as unknown as { hold: Record<string, Held> }).hold.store!.held.length)).toBeGreaterThan(0);
  await holdNoMore(page, 'store');
  await renameInSidebar(page, 'Photo', 'Trip');
  await expect.poll(() => saved(page)).toEqual(['Trip.pdf']);
  await release(page, 'store');
  await expect(title(page)).toHaveValue('Trip');
  await app.idle();
  await page.waitForTimeout(1500); // past the autosave
  expect((await saved(page)).map((name) => name.replace(/\.\w+$/, ''))).toEqual(['Trip']);
});

test('renamed in the Files sidebar just after an edit and leaving it: the save on its way does not bring the old name back', async ({ app, page }) => {
  await begin(app, page);
  const [plan, other] = await store(app, page, [
    ['Plan.docx', buildDocx(['the plan'])],
    ['Other.txt', 'the other'],
  ]);
  await app.menu('Window', 'Files Sidebar');
  await page.evaluate((id) => window.golem.doc.open(`local:${id}`), plan!);
  await expect.poll(() => app.text()).toContain('the plan');
  await app.type('more ');
  await holdBack(page, 'worker');
  await startOpening(page, other!);
  await expect(title(page)).toHaveValue(/Other/);
  await renameInSidebar(page, 'Plan', 'Trip');
  await page.waitForTimeout(500);
  await release(page, 'worker');
  await expect.poll(() => saved(page)).toEqual(['Other.txt', 'Trip.docx']);
  await page.waitForTimeout(500);
  expect(await saved(page)).toEqual(['Other.txt', 'Trip.docx']);
  await page.evaluate((id) => window.golem.doc.open(`local:${id}`), plan!);
  await expect.poll(() => app.text()).toContain('more');
});
