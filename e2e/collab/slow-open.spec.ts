// Opening a document whose copy is in this browser never waits long for the account (client/src/main.ts, "A newer version on its way"):
// the copy shows after about half a second at most, and what the account has is put in once it is heard from. What was typed meanwhile is
// merged with that, and gives way to it (kept in Version History) where the two changed the same place.

import type { Browser, Page } from '@playwright/test';
import { test, expect, App } from '../fixtures';
import { accountBytes, cloudDocs, makeDocx, newPerson, others, shareWith, uploadDoc, unzip, roomOf, type Person } from './helpers';
import { buildZip } from '../files/helpers';
import { fileRow, openTimed, slowPerson, SlowNetwork } from './slowNetwork';
import { CLIENT_ORIGIN } from '../ports.ts';

/** What a person would call at once, with room for a busy computer. (Waiting for the room used to take 3 s, and for a download as long as it took.) */
const SOON = 2000;

let slow: SlowNetwork;
let me: Person;
test.beforeEach(async ({ browser }) => {
  slow = await SlowNetwork.start();
  me = await slowPerson(browser, slow);
});
test.afterEach(async () => {
  slow.fast();
  await me.context.close();
  slow.close();
});

const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

/** Puts `bytes` in the account as `name`, opens it here once so that this browser has a copy, and goes to another document. */
async function openedBefore(name: string, bytes: Buffer): Promise<string> {
  const { page, app } = me;
  const target = await uploadDoc(page, name, bytes);
  await uploadDoc(page, 'Elsewhere.md', Buffer.from('Another note.\n'));
  await page.goto(`/?doc=cloud:${target.id}`);
  await app.ready();
  if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
  await fileRow(page, name).waitFor();
  await expect.poll(() => copyVersion(page, target.id), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(2500); // its thumbnail and listing
  await openTimed(page, 'Elsewhere.md', 15_000);
  await page.waitForTimeout(1500);
  return target.id;
}

/** The account's version this browser's copy is. */
const copyVersion = (page: Page, cloudId: string) =>
  page.evaluate(
    (id) =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('word');
        open.onsuccess = () => {
          const all = open.result.transaction('meta').objectStore('meta').getAll();
          all.onsuccess = () => {
            open.result.close();
            resolve((all.result as { cloudId?: string; cloudUpdatedAt?: number }[]).find((d) => d.cloudId === id)?.cloudUpdatedAt ?? 0);
          };
        };
      }),
    cloudId,
  );

/** Another computer saves `bytes`, and the list here hears of it. */
async function savedElsewhere(id: string, bytes: Buffer): Promise<void> {
  const { page } = me;
  const base = (await cloudDocs(page)).find((d) => d.id === id)!.updatedAt;
  const response = await page.request.put(`/api/documents/${id}?base=${base}`, { data: bytes, headers: { origin: CLIENT_ORIGIN } });
  expect(response.status(), await response.text()).toBe(200);
  await page.waitForTimeout(3200); // a listing just made isn't made again at once
  slow.asked = [];
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => slow.asked.some((r) => r === 'GET /api/documents'), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(800);
}

const names = async () => (await cloudDocs(me.page)).map((d) => d.name).sort();

async function accountText(id: string): Promise<string> {
  const parts = unzip(await accountBytes(me.page, id));
  const xml = (parts['document.docx'] ? unzip(parts['document.docx']) : parts)['word/document.xml']!.toString('utf8');
  return [...xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((p) => [...p[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((x) => x[1]).join('')).join('\n');
}

/** The names of the versions kept here of the document. */
const versionNames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<(string | null)[]>((resolve) => {
        const open = indexedDB.open('word');
        open.onsuccess = () => {
          const all = open.result.transaction('history').objectStore('history').getAll();
          all.onsuccess = () => {
            open.result.close();
            resolve((all.result as { name: string | null }[][]).flat().map((v) => v.name));
          };
        };
      }),
  );

test('a document that is up to date opens at once while the account does not answer, and can be typed in', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.md', Buffer.from('First line.\n\nSecond line.\n'));
  slow.http = slow.ws = 'stall';
  expect(await openTimed(page, 'Target.md', 30_000)).toBeLessThan(SOON);
  expect(await app.text()).toContain('Second line.');
  await app.press('ControlOrMeta+End');
  await app.type(' Typed here.');
  await expect.poll(() => app.text()).toContain('Second line. Typed here.');
  // The account answers again: what was typed gets there, and nothing else is made of it.
  await page.waitForTimeout(2500);
  slow.fast();
  await expect.poll(async () => accountText(id).catch(() => ''), { timeout: 60_000 }).toContain('Typed here.');
  expect((await names()).filter((n) => n.includes('conflicted'))).toEqual([]);
});

test('a document changed elsewhere shows as it was here at once, then as it is', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(me.context.browser()!, ['First line.', 'Second line.']));
  await savedElsewhere(id, await makeDocx(me.context.browser()!, ['First line.', 'Second line.', 'Added elsewhere.']));
  slow.file = 5000;
  expect(await openTimed(page, 'Target.docx', 30_000)).toBeLessThan(SOON);
  expect(await app.text()).not.toContain('Added elsewhere.');
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Added elsewhere.');
  // Its room is joined once it is up to date, and what is typed then goes on from there.
  await expect.poll(async () => ((await roomOf(page)) as { mode?: string } | null)?.mode ?? null, { timeout: 15_000 }).toBe('solo');
  await app.press('ControlOrMeta+End');
  await app.type(' And typed here.');
  await expect.poll(() => accountText(id), { timeout: 30_000 }).toContain('Added elsewhere. And typed here.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
  // How long it took, and what for, is kept.
  const last = await page.evaluate(() => (window as unknown as { golem: { openTimes(): { from: string; shown: number; waits: { download?: number } }[] } }).golem.openTimes().at(-1)!);
  expect(last.from).toBe('copy, newer on its way');
  expect(last.waits.download).toBeGreaterThan(400);
});

test('clicked again in the sidebar, a document isn’t opened again: not while its newer version is on its way, nor once that is in', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.md', Buffer.from('First line.\n\nSecond line.\n'));
  await savedElsewhere(id, Buffer.from('First line.\n\nSecond line.\n\nFrom elsewhere.\n'));
  slow.file = 'stall';
  await openTimed(page, 'Target.md', 30_000);
  expect(await app.text()).not.toContain('From elsewhere.');
  // Each time a document is opened, the page hands it to the layout worker.
  await page.evaluate(() => {
    const watched = window as unknown as { opens: number };
    watched.opens = 0;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      if ((args[0] as { type?: string } | undefined)?.type === 'open') watched.opens++;
      return (post as (...a: unknown[]) => void).apply(this, args);
    } as typeof post;
  });
  const opens = () => page.evaluate(() => (window as unknown as { opens: number }).opens);
  await fileRow(page, 'Target.md').click();
  await page.waitForTimeout(1500);
  expect(await opens()).toBe(0);
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('From elsewhere.');
  await page.waitForTimeout(1500);
  const before = await opens(); // (put in place, it wasn't opened for that either)
  expect(before).toBe(0);
  await fileRow(page, 'Target.md').click();
  await page.waitForTimeout(1500);
  expect(await opens()).toBe(0);
  // (What is counted is an opening.)
  await openTimed(page, 'Elsewhere.md', 15_000);
  expect(await opens()).toBeGreaterThan(0);
});

test('what is typed before the newer version comes is merged with it', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(me.context.browser()!, ['First line.', 'Middle line.', 'Last line.']));
  await savedElsewhere(id, await makeDocx(me.context.browser()!, ['First line, changed elsewhere.', 'Middle line.', 'Last line.']));
  slow.file = 6000;
  await openTimed(page, 'Target.docx', 4000);
  await app.press('ControlOrMeta+End');
  await app.type(' Typed here.');
  await expect.poll(() => app.text()).toContain('Last line. Typed here.');
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('First line, changed elsewhere.');
  expect(await app.text()).toContain('Last line. Typed here.');
  slow.fast();
  await expect.poll(() => accountText(id), { timeout: 30_000 }).toBe('First line, changed elsewhere.\nMiddle line.\nLast line. Typed here.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
});

for (const pause of [0, 2500]) {
  test(`what is typed in the place the newer version changed gives way to it, and stays in Version History (${pause ? 'saved before it comes' : 'not saved yet'})`, async () => {
    const { page, app } = me;
    const id = await openedBefore('Target.docx', await makeDocx(me.context.browser()!, ['Only line.']));
    await savedElsewhere(id, await makeDocx(me.context.browser()!, ['Only line, changed elsewhere.']));
    slow.file = 'stall';
    await openTimed(page, 'Target.docx', 4000);
    await app.press('ControlOrMeta+End');
    await app.type(' Typed here.');
    await expect.poll(() => app.text()).toContain('Only line. Typed here.');
    await page.waitForTimeout(pause);
    slow.fast();
    await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Only line, changed elsewhere.');
    expect(await app.text()).not.toContain('Typed here.');
    await expect(page.getByText('What you typed is in Version History.').first()).toBeVisible();
    await expect.poll(() => versionNames(page)).toContain('Replaced by a newer version');
    await page.waitForTimeout(5000); // anything it would send
    expect(await accountText(id)).toBe('Only line, changed elsewhere.');
    expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
  });
}

test('left before the newer version comes, a document has what was typed and the newer version', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(me.context.browser()!, ['First line.', 'Middle line.', 'Last line.']));
  await savedElsewhere(id, await makeDocx(me.context.browser()!, ['First line, changed elsewhere.', 'Middle line.', 'Last line.']));
  slow.file = 'stall';
  await openTimed(page, 'Target.docx', 4000);
  await app.press('ControlOrMeta+End');
  await app.type(' Typed here.');
  await expect.poll(() => app.text()).toContain('Typed here.');
  slow.file = 0;
  await openTimed(page, 'Elsewhere.md', 4000);
  slow.fast();
  await expect.poll(() => accountText(id), { timeout: 30_000 }).toBe('First line, changed elsewhere.\nMiddle line.\nLast line. Typed here.');
  await openTimed(page, 'Target.docx', 15_000);
  await expect.poll(() => app.text()).toContain('Last line. Typed here.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
});

test('a text file changed elsewhere shows at once, and takes no typing until the newer version is in', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.txt', Buffer.from('As it was.\n'));
  await savedElsewhere(id, Buffer.from('Changed elsewhere.\n'));
  slow.file = 'stall';
  expect(await openTimed(page, 'Target.txt', 30_000)).toBeLessThan(SOON);
  expect(await app.text()).toContain('As it was.');
  await app.press('ControlOrMeta+End');
  await app.type('Too early.');
  await page.waitForTimeout(500);
  expect(await app.text()).not.toContain('Too early.');
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Changed elsewhere.');
  await app.press('ControlOrMeta+End');
  await app.type('Typed after.');
  await expect.poll(async () => (await accountBytes(page, id)).toString(), { timeout: 30_000 }).toBe('Changed elsewhere.\nTyped after.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.txt']);
});

test('a text file whose newer version never comes can be edited after a while', async () => {
  test.setTimeout(120_000);
  const { page, app } = me;
  const id = await openedBefore('Target.txt', Buffer.from('As it was.\n'));
  await savedElsewhere(id, Buffer.from('Changed elsewhere.\n'));
  slow.file = 'stall';
  await openTimed(page, 'Target.txt', 4000);
  await expect
    .poll(
      async () => {
        await app.press('ControlOrMeta+End');
        await app.type('x');
        return app.text();
      },
      { timeout: 40_000, intervals: [1000] },
    )
    .toContain('x');
});

test('a PDF opens at once while its room does not answer', async () => {
  const { page } = me;
  await openedBefore('Target.pdf', pdf);
  slow.http = slow.ws = 'stall';
  expect(await openTimed(page, 'Target.pdf', 30_000)).toBeLessThan(SOON);
});

/** The document open on another device of the same person, with a fast connection. */
async function onAnotherDevice(browser: Browser, id: string): Promise<{ page: Page; app: App; close(): Promise<void> }> {
  const context = await browser.newContext({ baseURL: CLIENT_ORIGIN });
  await context.request.get(`/api/auth/start/dev?as=${encodeURIComponent(me.email)}`, { maxRedirects: 0 });
  const page = await context.newPage();
  const app = new App(page);
  await page.goto(`/?doc=cloud:${id}`);
  await app.ready();
  await expect.poll(async () => ((await roomOf(page)) as { mode?: string } | null)?.mode ?? null, { timeout: 15_000 }).toBe('solo');
  return { page, app, close: () => context.close() };
}

test('what is typed before the room answers goes to the others who are editing', async ({ browser }) => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(browser, ['First line.', 'Middle line.', 'Last line.']));
  const other = await onAnotherDevice(browser, id);
  slow.ws = 2500;
  expect(await openTimed(page, 'Target.docx', 30_000)).toBeLessThan(SOON);
  await app.press('ControlOrMeta+End');
  await app.type(' Typed early.');
  await expect.poll(() => app.text()).toContain('Last line. Typed early.');
  await expect.poll(() => other.app.text(), { timeout: 30_000 }).toContain('Last line. Typed early.');
  await expect.poll(() => app.text()).toContain('Last line. Typed early.');
  // And they go on together.
  await other.app.press('ControlOrMeta+Home');
  await other.app.type('Hello. ');
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('Hello. First line.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
  await other.close();
});

test('what is typed before the room answers gives way to what the others typed in the same place', async ({ browser }) => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(browser, ['Only line.']));
  const other = await onAnotherDevice(browser, id);
  slow.ws = 'stall';
  await openTimed(page, 'Target.docx', 4000);
  await app.press('ControlOrMeta+End');
  await app.type(' Typed early.');
  await other.app.press('ControlOrMeta+End');
  await other.app.type(' Theirs.');
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('Only line. Theirs.');
  await expect.poll(() => versionNames(page)).toContain('Replaced by a newer version');
  expect(await app.text()).not.toContain('Typed early.');
  expect(await other.app.text()).not.toContain('Typed early.');
  await page.waitForTimeout(4000);
  expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
  await other.close();
});

// --- What a review of the above found could go wrong ---

/** Holds back a module of the page until the function it answers with is called. */
async function heldModule(page: Page, module: RegExp): Promise<{ asked: () => boolean; go: () => void }> {
  let go = () => {};
  let asked = false;
  const held = new Promise<void>((resolve) => (go = resolve));
  await page.route(module, async (route) => {
    asked = true;
    await held;
    await route.fallback();
  });
  return { asked: () => asked, go: () => go() };
}

test('a table whose editor is still being fetched when the newer version comes opens as that version', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.csv', Buffer.from('Name,Count\nPears,1\n'));
  await savedElsewhere(id, Buffer.from('Name,Count\nPears,2\n'));
  await page.reload(); // the editor isn't loaded yet
  await app.ready();
  await fileRow(page, 'Target.csv').waitFor();
  if (!page.url().includes('Elsewhere')) await openTimed(page, 'Elsewhere.md', 15_000);
  const editor = await heldModule(page, /\/src\/sheet\/view\.ts/);
  slow.file = 2000;
  await fileRow(page, 'Target.csv').click();
  await expect.poll(editor.asked, { timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(4000); // the newer version is here, and stored
  editor.go();
  const cell = () => page.evaluate(() => (window as unknown as { sheetEditor?: { state(): { loaded: boolean; content: { input: string } } } }).sheetEditor?.state());
  await expect.poll(async () => (await cell())?.loaded ?? false, { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(1500);
  await page.keyboard.press('ControlOrMeta+Home');
  for (const key of ['ArrowDown', 'ArrowRight']) await page.keyboard.press(key);
  await expect.poll(async () => (await cell())?.content.input).toBe('2');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await accountBytes(page, id)).toString(), { timeout: 30_000 }).toContain('7');
  expect((await accountBytes(page, id)).toString()).toContain('Pears,2');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.csv']);
});

test('another tab stores the newer version while this one is typed in: both sets of changes are kept', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(me.context.browser()!, ['First line.', 'Middle line.', 'Last line.']));
  await savedElsewhere(id, await makeDocx(me.context.browser()!, ['First line, changed elsewhere.', 'Middle line.', 'Last line.']));
  slow.file = 'stall';
  await openTimed(page, 'Target.docx', 4000);
  slow.file = 0; // for the other tab: the one asked for here is still held
  const before = await copyVersion(page, id);
  const tab = await me.context.newPage();
  // (The browser would have it wait for the same request still held in the first tab.)
  const newest = await accountBytes(page, id);
  await tab.route(`**/api/documents/${id}`, (route) => (route.request().method() === 'GET' ? route.fulfill({ body: newest }) : route.fallback()));
  await tab.goto(`/?doc=cloud:${id}`);
  await new App(tab).ready();
  await expect.poll(() => copyVersion(page, id), { timeout: 15_000 }).toBeGreaterThan(before);
  await tab.close();
  await app.press('ControlOrMeta+End');
  await app.type(' Typed here.');
  await page.waitForTimeout(2500); // it would have been saved over the newer version
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('First line, changed elsewhere.');
  await expect.poll(() => accountText(id), { timeout: 30_000 }).toBe('First line, changed elsewhere.\nMiddle line.\nLast line. Typed here.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
});

test('a text file renamed while its newer version is on its way gets both, and no copy is made', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.txt', Buffer.from('As it was.\n'));
  await savedElsewhere(id, Buffer.from('Changed elsewhere.\n'));
  slow.file = 'stall';
  await openTimed(page, 'Target.txt', 4000);
  const title = page.getByLabel('Document name');
  await title.fill('Renamed');
  await title.press('Enter');
  await page.waitForTimeout(2000);
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Changed elsewhere.');
  await expect.poll(names, { timeout: 30_000 }).toEqual(['Elsewhere.md', 'Renamed.txt']);
  await page.waitForTimeout(3000);
  expect(await names()).toEqual(['Elsewhere.md', 'Renamed.txt']);
  expect((await accountBytes(page, id)).toString()).toBe('Changed elsewhere.\n');
});

test('a text file typed in and saved here before its room answers: what was typed is in Version History', async ({ browser }) => {
  const { page, app } = me;
  const id = await openedBefore('Target.txt', Buffer.from('As it was.\n'));
  const other = await onAnotherDevice(browser, id);
  await other.app.press('ControlOrMeta+End');
  await other.app.type('Theirs.');
  slow.ws = 'stall';
  slow.http = 'stall'; // nor does what is typed get to the account meanwhile
  await openTimed(page, 'Target.txt', 4000);
  await app.press('ControlOrMeta+End');
  await app.type('Typed early.');
  await page.waitForTimeout(2500); // saved in this browser
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('Theirs.');
  // Whichever way it went (merged by an upload that got there first, or given way), nothing typed is gone.
  if (!(await app.text()).includes('Typed early.')) await expect.poll(() => versionNames(page)).toContain('Replaced by a newer version');
  await other.close();
});

for (const what of ['deleted', 'moved'] as const)
  test(`a line ${what} in a text file before its room answers is in Version History, and the person is told`, async ({ browser }) => {
    const { page, app } = me;
    const id = await openedBefore('Target.txt', Buffer.from('one\ntwo\nthree\n'));
    const other = await onAnotherDevice(browser, id);
    slow.ws = 'stall';
    // What is changed here doesn't get to the account before the room answers.
    let send = () => {};
    const held = new Promise<void>((resolve) => (send = resolve));
    await page.route(new RegExp(`/api/documents/${id}`), async (route) => {
      if (route.request().method() !== 'GET') await held;
      await route.fallback();
    });
    await openTimed(page, 'Target.txt', 4000);
    await app.press('ControlOrMeta+Home');
    await app.press('Shift+ArrowDown');
    await app.press('ControlOrMeta+x');
    await expect.poll(() => app.text()).toBe('two\nthree\n');
    if (what === 'moved') {
      await app.press('ControlOrMeta+End');
      await app.press('ControlOrMeta+v');
      await expect.poll(() => app.text()).toBe('two\nthree\none\n');
    }
    await other.app.press('ControlOrMeta+End');
    await other.app.type('Theirs.');
    slow.fast();
    await expect.poll(() => app.text(), { timeout: 30_000 }).toBe('one\ntwo\nthree\nTheirs.');
    await expect.poll(() => versionNames(page)).toContain('Replaced by a newer version');
    await expect(page.getByText(/had a newer version, changed in the same place/).first()).toBeVisible();
    send();
    await page.waitForTimeout(3000);
    expect(await names()).toEqual(['Elsewhere.md', 'Target.txt']);
    expect(await other.app.text()).toBe('one\ntwo\nthree\nTheirs.');
    await other.close();
  });

for (const how of ['sent', 'sent, the answer still to come', 'sent, in a file too big to keep the version sent'] as const)
  test(`a deletion undone in a text file before its room answers, once it had been ${how}, is in Version History`, async ({ browser }) => {
    const { page, app } = me;
    const rest = how.includes('too big') ? `${'A line of a long file, like the others.\n'.repeat(60_000)}` : '';
    const id = (await uploadDoc(page, 'Target.txt', Buffer.from(`one\ntwo\n${rest}three\n`))).id;
    slow.ws = 'stall';
    // The deletion gets to the account (its answer may not come back); undoing it doesn't.
    let hold: 'nothing' | 'answers' | 'all' = how.includes('answer') ? 'answers' : 'nothing';
    await page.route(new RegExp(`/api/documents/${id}`), async (route) => {
      if (route.request().method() === 'GET' || hold === 'nothing') return route.fallback();
      if (hold === 'answers') await route.fetch();
    });
    await page.goto(`/?doc=cloud:${id}`);
    await app.ready();
    await expect.poll(async () => (await app.text())?.startsWith('one\ntwo\n')).toBe(true);
    await app.press('ControlOrMeta+Home');
    await app.press('Shift+ArrowDown');
    await app.press('ControlOrMeta+x');
    await expect.poll(async () => (await app.text())?.startsWith('two\n')).toBe(true);
    await expect.poll(async () => (await accountBytes(page, id)).toString().startsWith('two\n'), { timeout: 20_000 }).toBe(true);
    const other = await onAnotherDevice(browser, id);
    await expect.poll(async () => (await other.app.text())?.startsWith('two\n'), { timeout: 15_000 }).toBe(true);
    hold = 'all';
    await app.press('ControlOrMeta+z');
    await expect.poll(async () => (await app.text())?.startsWith('one\ntwo\n')).toBe(true);
    await other.app.press('ControlOrMeta+End');
    await other.app.type('Theirs.');
    slow.fast();
    await expect.poll(async () => (await app.text()) === `two\n${rest}three\nTheirs.`, { timeout: 30_000 }).toBe(true);
    await expect.poll(() => versionNames(page)).toContain('Replaced by a newer version');
    await expect(page.getByText(/had a newer version, changed in the same place/).first()).toBeVisible();
    await other.close();
  });

test('a deletion undone in a document before its room answers, once it had been sent, is undone for the others too', async ({ browser }) => {
  const { page, app } = me;
  const id = (await uploadDoc(page, 'Target.docx', await makeDocx(browser, ['First line.', 'Middle line.', 'Last line.']))).id;
  slow.ws = 'stall';
  let hold = false;
  await page.route(new RegExp(`/api/documents/${id}`), async (route) => {
    if (route.request().method() === 'GET' || !hold) await route.fallback();
  });
  await page.goto(`/?doc=cloud:${id}`);
  await app.ready();
  await app.press('ControlOrMeta+Home');
  await app.press('Shift+ArrowDown');
  await app.press('Delete');
  await expect.poll(() => app.text()).not.toContain('First line.');
  await expect.poll(() => accountText(id), { timeout: 20_000 }).not.toContain('First line.');
  const other = await onAnotherDevice(browser, id);
  await expect.poll(() => other.app.text(), { timeout: 15_000 }).not.toContain('First line.');
  hold = true;
  await app.press('ControlOrMeta+z');
  await expect.poll(() => app.text()).toContain('First line.');
  await other.app.press('ControlOrMeta+End');
  await other.app.type(' Theirs.');
  slow.fast();
  for (const one of [app, other.app]) {
    await expect.poll(() => one.text(), { timeout: 30_000 }).toContain('Last line. Theirs.');
    await expect.poll(() => one.text(), { timeout: 10_000 }).toContain('First line.');
  }
  await other.close();
});

test('a paragraph typed and sent before the room answers, and more typed since, is there once for everyone', async ({ browser }) => {
  const { page, app } = me;
  const id = (await uploadDoc(page, 'Target.docx', await makeDocx(browser, ['First.', 'Second.', 'Third.', 'Fourth.']))).id;
  slow.ws = 'stall';
  let hold = false;
  await page.route(new RegExp(`/api/documents/${id}`), async (route) => {
    if (route.request().method() === 'GET' || !hold) await route.fallback();
  });
  await page.goto(`/?doc=cloud:${id}`);
  await app.ready();
  await app.press('ControlOrMeta+Home');
  await app.press('End');
  await app.press('Enter');
  await app.type('Added.');
  await expect.poll(() => accountText(id), { timeout: 20_000 }).toContain('Added.');
  hold = true;
  const other = await onAnotherDevice(browser, id);
  await expect.poll(() => other.app.text(), { timeout: 15_000 }).toContain('Added.');
  await app.press('ControlOrMeta+End');
  await app.type(' More.');
  await other.app.press('ControlOrMeta+Home');
  await other.app.press('ArrowDown');
  await other.app.press('ArrowDown');
  await other.app.press('End');
  await other.app.type(' Theirs.');
  await expect.poll(() => other.app.text()).toContain('Second. Theirs.');
  slow.fast();
  for (const one of [app, other.app]) await expect.poll(async () => (await one.text())?.split(/\n+/).filter(Boolean), { timeout: 30_000 }).toEqual(['First.', 'Added.', 'Second. Theirs.', 'Third.', 'Fourth. More.']);
  await other.close();
});

for (const kind of ['docx', 'txt'])
  test(`edits made offline before in a .${kind} since a version not known here, tried again before the room answers, are a conflicted copy`, async ({ browser }) => {
    const { page, app } = me;
    const id = await openedBefore(`Target.${kind}`, kind === 'docx' ? await makeDocx(browser, ['First.', 'Last.']) : Buffer.from('First.\nLast.\n'));
    // Nothing sent gets there from the start: what the stall holds would be let through with the rest below. Held too, and refused then:
    // refused at once, it would be a while until the next try.
    let tried = 0;
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route(new RegExp(`/api/documents/${id}`), async (route) => {
      if (route.request().method() === 'GET') return route.fallback();
      await answered;
      if (new URL(route.request().url()).pathname.endsWith(id)) tried++; // (not its thumbnail)
      await route.abort();
    });
    slow.http = slow.ws = 'stall';
    await openTimed(page, `Target.${kind}`, 4000);
    await app.press('ControlOrMeta+Home');
    await app.type('Offline. ');
    await page.waitForTimeout(2500);
    await openTimed(page, 'Elsewhere.md', 4000);
    // As it is after a document was edited together (`resumeAfterRoom`): it goes on from a version the account has, which isn't kept here.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const open = indexedDB.open('word');
          open.onsuccess = () => {
            const tx = open.result.transaction('bases', 'readwrite');
            tx.objectStore('bases').clear();
            tx.oncomplete = () => {
              open.result.close();
              resolve();
            };
          };
        }),
    );
    const other = await onAnotherDevice(browser, id);
    await other.app.press('ControlOrMeta+End');
    await other.app.type('Theirs.');
    // The account answers, but nothing sent gets there; the room answers only after that was tried.
    slow.http = 0;
    answer();
    slow.release();
    await openTimed(page, `Target.${kind}`, 15_000);
    await expect.poll(() => tried, { timeout: 40_000 }).toBeGreaterThan(0);
    slow.fast();
    await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('Theirs.');
    // (Here at once; it goes to the account when sending is next tried.)
    await openTimed(page, `Target (conflicted copy).${kind}`, 15_000);
    await expect.poll(() => app.text()).toContain('Offline. First.');
    await other.close();
  });

test('what is typed in a big document (2 MB or more) before its room answers is merged with what the others have', async ({ browser }) => {
  const { page, app } = me;
  // Letters that hardly compress, as photos don't.
  const word = () => Math.random().toString(36).slice(2, 10);
  const long = Array.from({ length: 200 }, () => `<w:p><w:r><w:t>${Array.from({ length: 2200 }, word).join(' ')}</w:t></w:r></w:p>`).join('');
  const parts = unzip(await makeDocx(browser, ['First line.', 'Last line.']));
  const xml = parts['word/document.xml']!.toString();
  const second = xml.indexOf('<w:p', xml.indexOf('</w:p>'));
  parts['word/document.xml'] = Buffer.from(xml.slice(0, second) + long + xml.slice(second));
  const bytes = buildZip(Object.entries(parts).map(([name, data]) => ({ name, data })));
  expect(bytes.length).toBeGreaterThan(2 * 1024 * 1024);
  const id = await openedBefore('Target.docx', bytes);
  const other = await onAnotherDevice(browser, id);
  await other.app.press('ControlOrMeta+End');
  slow.ws = 'stall';
  await openTimed(page, 'Target.docx', 30_000);
  await app.press('ControlOrMeta+Home');
  await app.type('Typed early. ');
  await page.waitForTimeout(3000); // kept here, and perhaps on its way
  slow.fast();
  await expect.poll(async () => (await other.app.text())?.startsWith('Typed early. First line.'), { timeout: 60_000 }).toBe(true);
  expect((await app.text())?.startsWith('Typed early. First line.')).toBe(true);
  expect(await versionNames(page)).not.toContain('Replaced by a newer version');
  await other.close();
});

for (const where of ['elsewhere', 'in the same place', 'when no merge can be tried'] as const)
  test(`someone else’s document: what is typed and sent before its room answers, the others changing it ${where}, ${{ elsewhere: 'is merged', 'in the same place': 'gives way, and the person is told', 'when no merge can be tried': 'is a copy of one’s own' }[where]}`, async ({ browser }) => {
    const owner = await newPerson(browser, 'owner');
    await owner.page.goto('/?doc=welcome');
    await owner.app.ready();
    const { id } = await uploadDoc(owner.page, 'Theirs.docx', await makeDocx(browser, ['First line.', 'Middle line.', 'Last line.']));
    await shareWith(owner.page, id, me.email, 'editor');
    await owner.page.goto(`/?doc=cloud:${id}`);
    await owner.app.ready();
    await expect.poll(async () => ((await roomOf(owner.page)) as { mode?: string } | null)?.mode ?? null, { timeout: 15_000 }).toBe('solo');
    const { page, app } = me;
    await page.goto('/?doc=welcome');
    await app.ready();
    slow.ws = 'stall';
    let tried = 0;
    await page.route(new RegExp(`/api/documents/${id}`), async (route) => {
      if (route.request().method() === 'GET') return route.fallback();
      if (new URL(route.request().url()).pathname.endsWith(id)) tried++; // (not its thumbnail)
      await route.abort();
    });
    if (where === 'when no merge can be tried') await page.route(/\/src\/formats\/merge\.ts/, (route) => route.abort());
    await page.goto(`/?doc=shared:${id}`);
    await app.ready();
    await app.press('ControlOrMeta+End');
    // (The page stops waiting for the room's answer after 20 s.)
    for (let i = 1; i <= (where === 'elsewhere' ? 5 : 1); i++) {
      await app.type(` Early ${i}.`);
      await expect.poll(() => tried, { timeout: 15_000 }).toBeGreaterThanOrEqual(i);
    }
    await owner.app.press(where === 'elsewhere' ? 'ControlOrMeta+Home' : 'ControlOrMeta+End');
    await owner.app.type(' Owner. ');
    await expect.poll(() => owner.app.text()).toContain('Owner.');
    slow.fast();
    await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('Owner.');
    if (where === 'elsewhere') {
      await expect.poll(() => owner.app.text(), { timeout: 30_000 }).toContain('Last line. Early 1. Early 2.');
      await expect.poll(() => owner.app.text()).toContain('Early 5.');
      expect((await names()).filter((n) => n.includes('conflicted copy'))).toEqual([]);
    } else if (where === 'in the same place') {
      await expect(page.getByText(/was being edited by someone else in the same place/).first()).toBeVisible();
      await page.waitForTimeout(3000);
      expect(await app.text()).not.toContain('Early');
      expect(await owner.app.text()).not.toContain('Early');
      expect((await names()).filter((n) => n.includes('conflicted copy'))).toEqual([]);
    } else {
      // There is no Version History of it here: a copy of one's own.
      await expect.poll(async () => (await names()).filter((n) => n.includes('conflicted copy')).length, { timeout: 30_000 }).toBe(1);
      const copy = (await cloudDocs(page)).find((d) => d.name.includes('conflicted copy'))!;
      expect(await accountText(copy.id)).toContain('Last line. Early 1.');
      expect(await owner.app.text()).not.toContain('Early');
    }
    await owner.context.close();
  });

test('edits made offline before, in the place the others changed, are a conflicted copy and not given up', async ({ browser }) => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(browser, ['Only line.']));
  // Made with no connection, and left.
  slow.http = slow.ws = 'stall';
  await openTimed(page, 'Target.docx', 4000);
  await app.press('ControlOrMeta+End');
  await app.type(' Offline.');
  await page.waitForTimeout(2500);
  await openTimed(page, 'Elsewhere.md', 4000);
  const other = await onAnotherDevice(browser, id);
  await other.app.press('ControlOrMeta+End');
  await other.app.type(' Theirs.');
  await other.page.waitForTimeout(1000);
  await openTimed(page, 'Target.docx', 4000);
  slow.fast();
  await expect.poll(async () => (await names()).filter((n) => n.includes('conflicted copy')).length, { timeout: 40_000 }).toBe(1);
  await page.waitForTimeout(4000);
  expect((await names()).filter((n) => n.includes('conflicted copy')).length, 'one, not one for each way it is noticed').toBe(1);
  const copy = (await cloudDocs(page)).find((d) => d.name.includes('conflicted copy'))!;
  expect(await accountText(copy.id)).toContain('Offline.');
  await other.close();
});

test('edits made offline before go into what the others have when the room answers at once', async ({ browser }) => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(browser, ['First line.', 'Middle line.', 'Last line.']));
  slow.http = slow.ws = 'stall';
  await openTimed(page, 'Target.docx', 4000);
  await app.press('ControlOrMeta+End');
  await app.type(' Offline.');
  await page.waitForTimeout(2500);
  await openTimed(page, 'Elsewhere.md', 4000);
  const other = await onAnotherDevice(browser, id);
  await other.app.press('ControlOrMeta+Home');
  await other.app.type('Theirs. ');
  slow.fast();
  await openTimed(page, 'Target.docx', 15_000);
  await expect.poll(() => other.app.text(), { timeout: 30_000 }).toContain('Last line. Offline.');
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('Theirs. First line.');
  expect(await app.text()).toContain('Last line. Offline.');
  slow.fast();
  await page.waitForTimeout(4000);
  expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
  await other.close();
});

test('a caret put in the text before the room answers is seen by whoever comes there later', async ({ browser }) => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(browser, ['Hello']));
  slow.ws = 2500;
  await openTimed(page, 'Target.docx', 4000);
  await app.press('ControlOrMeta+End');
  await expect.poll(async () => ((await roomOf(page)) as { mode?: string } | null)?.mode ?? null, { timeout: 15_000 }).toBe('solo');
  slow.fast();
  const context = await browser.newContext({ baseURL: CLIENT_ORIGIN });
  await context.request.get(`/api/auth/start/dev?as=${encodeURIComponent(me.email)}`, { maxRedirects: 0 });
  const other = await context.newPage();
  await other.goto(`/?doc=cloud:${id}`);
  await new App(other).ready();
  await expect.poll(async () => (await others(other)).length, { timeout: 15_000 }).toBe(1);
  await context.close();
});

for (const late of [false, true])
  test(`reloaded just after typing, a document edited together has it once, and is opened only from its copy and from its room (which answers ${late ? 'late' : 'at once'})`, async ({ browser }) => {
    const { page, app } = me;
    const id = await openedBefore('Target.docx', await makeDocx(browser, ['Hello']));
    const other = await onAnotherDevice(browser, id);
    await openTimed(page, 'Target.docx', 15_000);
    await expect.poll(async () => ((await roomOf(page)) as { mode?: string } | null)?.mode, { timeout: 15_000 }).toBe('shared');
    // Each time a document is opened, the page hands it to the layout worker.
    await page.addInitScript(() => {
      const watched = window as unknown as { opens: number };
      watched.opens = 0;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
        if ((args[0] as { type?: string } | undefined)?.type === 'open') watched.opens++;
        return (post as (...a: unknown[]) => void).apply(this, args);
      } as typeof post;
    });
    await app.press('ControlOrMeta+End');
    await app.type(' shared');
    await expect.poll(() => other.app.text()).toBe('Hello shared');
    // The room says only later what was typed since the copy of the document it gives, which is what was just typed.
    slow.after = 2500;
    if (late) slow.ws = 2000;
    await page.reload();
    await app.ready();
    await expect.poll(() => app.text(), { timeout: 20_000 }).toBe('Hello shared');
    await page.waitForTimeout(5000); // the account has a newer version than the copy here by now, which the document must not be given
    expect([await app.text(), await other.app.text()]).toEqual(['Hello shared', 'Hello shared']);
    expect(await page.evaluate(() => (window as unknown as { opens: number }).opens)).toBeLessThanOrEqual(2);
    expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
    await other.close();
  });

test('someone else’s text file, which they have open and don’t change: what is typed before its room answers is a copy of one’s own', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const { id } = await uploadDoc(owner.page, 'Theirs.txt', Buffer.from('one\ntwo\nthree\n'));
  await shareWith(owner.page, id, me.email, 'editor');
  await owner.page.goto(`/?doc=cloud:${id}`);
  await owner.app.ready();
  await expect.poll(async () => ((await roomOf(owner.page)) as { mode?: string } | null)?.mode ?? null, { timeout: 15_000 }).toBe('solo');
  const { page, app } = me;
  await page.goto('/?doc=welcome');
  await app.ready();
  slow.ws = 'stall';
  await page.goto(`/?doc=shared:${id}`);
  await app.ready();
  await expect.poll(() => app.text()).toBe('one\ntwo\nthree\n');
  await app.press('ControlOrMeta+Home');
  await app.type('Mine ');
  await expect.poll(() => app.text()).toBe('Mine one\ntwo\nthree\n');
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 30_000 }).toBe('one\ntwo\nthree\n');
  await expect.poll(async () => (await names()).filter((n) => n.includes('conflicted copy')).length, { timeout: 30_000 }).toBe(1);
  const copy = (await cloudDocs(page)).find((d) => d.name.includes('conflicted copy'))!;
  expect((await accountBytes(page, copy.id)).toString()).toBe('Mine one\ntwo\nthree\n');
  expect(await page.getByText(/in the same place/).count()).toBe(0);
  await owner.context.close();
});

test('someone else’s document: what is typed before its room answers gets there without another download', async ({ browser }) => {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const { id } = await uploadDoc(owner.page, 'Theirs.docx', await makeDocx(browser, ['First line.', 'Middle line.', 'Last line.']));
  await shareWith(owner.page, id, me.email, 'editor');
  await owner.page.goto(`/?doc=cloud:${id}`);
  await owner.app.ready();
  await expect.poll(async () => ((await roomOf(owner.page)) as { mode?: string } | null)?.mode ?? null, { timeout: 15_000 }).toBe('solo');
  const { page, app } = me;
  await page.goto('/?doc=welcome');
  await app.ready();
  slow.ws = 'stall';
  await page.goto(`/?doc=shared:${id}`);
  await app.ready();
  await app.press('ControlOrMeta+End');
  await app.type(' Typed early.');
  await expect.poll(() => app.text()).toContain('Last line. Typed early.');
  slow.file = 'stall'; // a second download would never come
  slow.ws = 0;
  const held = slow.release();
  expect(held).toBeGreaterThan(0);
  await expect.poll(() => owner.app.text(), { timeout: 30_000 }).toContain('Last line. Typed early.');
  await expect.poll(() => app.text()).toContain('Last line. Typed early.');
  await owner.context.close();
});

test('left after giving way to what the others typed, a document makes no copy later', async ({ browser }) => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(browser, ['Only line.']));
  const other = await onAnotherDevice(browser, id);
  slow.ws = 'stall';
  await openTimed(page, 'Target.docx', 4000);
  await app.press('ControlOrMeta+End');
  await app.type(' Typed early.');
  await other.app.press('ControlOrMeta+End');
  await other.app.type(' Theirs.');
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('Only line. Theirs.');
  await expect.poll(() => versionNames(page)).toContain('Replaced by a newer version');
  await openTimed(page, 'Elsewhere.md', 15_000);
  await other.close();
  await page.reload();
  await app.ready();
  await page.waitForTimeout(6000); // what is unsent is sent when the page starts
  expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
  expect(await accountText(id)).toBe('Only line. Theirs.');
});

test('another document opened while what was typed early is being put in keeps its own text, and so does the first', async ({ browser }) => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(browser, ['First line.', 'Last line.']));
  const merging = await heldModule(page, /\/src\/formats\/merge\.ts/);
  await page.reload(); // what merges isn't loaded yet, and is asked for as the page is idle
  await app.ready();
  await openTimed(page, 'Elsewhere.md', 15_000);
  const other = await onAnotherDevice(browser, id);
  slow.ws = 'stall';
  await openTimed(page, 'Target.docx', 4000);
  await app.press('ControlOrMeta+End');
  await app.type(' Typed early.');
  await expect.poll(() => app.text()).toContain('Typed early.');
  slow.fast();
  await expect.poll(async () => ((await roomOf(page)) as { mode?: string } | null)?.mode, { timeout: 20_000 }).toBe('shared');
  await page.waitForTimeout(500);
  expect(merging.asked()).toBe(true);
  await openTimed(page, 'Elsewhere.md', 15_000);
  merging.go();
  await page.waitForTimeout(6000); // a save, and its upload
  expect(await app.text()).toContain('Another note.');
  expect(await accountText(id)).not.toContain('Another note.');
  expect(await other.app.text()).toContain('First line.');
  // The copy here, with nothing coming from the account. What was typed is somewhere: in it, or in a version of it.
  slow.http = slow.ws = slow.file = 'stall';
  await openTimed(page, 'Target.docx', 15_000);
  expect(await app.text()).toContain('First line.');
  if (!(await app.text()).includes('Typed early.')) expect(await versionNames(page)).toContain('Replaced by a newer version');
  await other.close();
});

test('what is typed in the Markdown source before the newer version comes is merged with it', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.md', Buffer.from('First line.\n\nMiddle line.\n\nLast line.\n'));
  await savedElsewhere(id, Buffer.from('First line, changed elsewhere.\n\nMiddle line.\n\nLast line.\n'));
  slow.file = 'stall';
  await openTimed(page, 'Target.md', 4000);
  await app.menu('View', 'Markdown Source');
  await expect.poll(() => app.text(), { timeout: 10_000 }).toContain('Last line.');
  await page.waitForTimeout(500);
  await app.press('ControlOrMeta+End');
  await app.type('Typed in the source.');
  await page.waitForTimeout(300);
  slow.fast();
  await expect.poll(() => accountText(id).catch(() => ''), { timeout: 30_000 }).toContain('Typed in the source.');
  expect(await accountText(id)).toContain('First line, changed elsewhere.');
  await expect.poll(() => app.text()).toContain('Typed in the source.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.md']);
});

test('a document asked for opens, though the one shown gets its newer version meanwhile', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.txt', Buffer.from('As it was.\n'));
  const next = await uploadDoc(page, 'Next.txt', Buffer.from('The next one.\n'));
  await savedElsewhere(id, Buffer.from('Changed elsewhere.\n'));
  slow.file = 3000;
  await openTimed(page, 'Target.txt', 4000);
  await page.waitForTimeout(1500);
  await fileRow(page, 'Next.txt').click(); // it has no copy here: it comes after the newer version does
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('The next one.');
  await page.waitForTimeout(1500);
  expect(await app.text()).toContain('The next one.');
  expect(next.id).not.toBe(id);
  await openTimed(page, 'Target.txt', 15_000);
  await expect.poll(() => app.text()).toContain('Changed elsewhere.');
});

test('typed early in a document the others go on changing: merged with the newer version, it stays merged when the room answers', async ({ browser }) => {
  const { page, app } = me;
  const id = await openedBefore('Target.docx', await makeDocx(browser, ['First line.', 'Middle line.', 'Last line.']));
  await savedElsewhere(id, await makeDocx(browser, ['First line, changed elsewhere.', 'Middle line.', 'Last line.']));
  const other = await onAnotherDevice(browser, id);
  slow.file = 'stall';
  await openTimed(page, 'Target.docx', 4000);
  await app.press('ControlOrMeta+End');
  await app.type(' Typed early.');
  await expect.poll(() => app.text()).toContain('Typed early.');
  // The newer version comes, but its room doesn't answer; the others change the paragraph again that it had changed.
  slow.ws = 'stall';
  slow.file = 0;
  slow.release();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('changed elsewhere.');
  await other.app.press('ControlOrMeta+Home');
  await other.app.press('Delete');
  await other.app.type('Again: f');
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('Again: first line, changed elsewhere.');
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('Last line. Typed early.');
  await expect.poll(() => other.app.text(), { timeout: 15_000 }).toContain('Last line. Typed early.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.docx']);
  await other.close();
});

test('a chat opened beside a document doesn’t keep the document from getting its newer version', async () => {
  const { page, app } = me;
  await page.addInitScript(() => localStorage.setItem('golem.debug', JSON.stringify({ ai: true })));
  const id = await openedBefore('Target.txt', Buffer.from('As it was.\n'));
  await uploadDoc(page, 'Talk.md', Buffer.from('---\nkind: conversation\n---\n\n## User\n\nHello there.\n'));
  await savedElsewhere(id, Buffer.from('Changed elsewhere.\n'));
  slow.file = 2500;
  await openTimed(page, 'Target.txt', 4000);
  await fileRow(page, 'Talk.md').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { chatView: { state(): { name: string | null } | null } }).chatView.state()?.name ?? null), { timeout: 20_000 }).toContain('Talk');
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Changed elsewhere.');
});

/** Another computer saves `bytes`, and this one hasn't heard of it: its list of the account's documents is slow to come. */
async function savedUnheard(id: string, bytes: Buffer): Promise<void> {
  const { page } = me;
  const base = (await cloudDocs(page)).find((d) => d.id === id)!.updatedAt;
  await page.waitForTimeout(3500); // the last list has come
  slow.list = 2500;
  const response = await page.request.put(`/api/documents/${id}?base=${base}`, { data: bytes, headers: { origin: CLIENT_ORIGIN } });
  expect(response.status(), await response.text()).toBe(200);
}

test('typed before the list of documents says there is a newer version: merged with it', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.md', Buffer.from('First line.\n\nMiddle line.\n\nLast line.\n'));
  await savedUnheard(id, Buffer.from('First line, changed elsewhere.\n\nMiddle line.\n\nLast line.\n'));
  await openTimed(page, 'Target.md', SOON);
  await app.press('ControlOrMeta+End');
  await app.type(' Typed early.');
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('changed elsewhere.');
  expect(await app.text()).toContain('Last line. Typed early.');
  await expect.poll(() => accountText(id).catch(() => ''), { timeout: 20_000 }).toContain('Typed early.');
  expect(await accountText(id)).toContain('changed elsewhere.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.md']);
});

test('typed in the same place before the list says there is a newer version: gives way to it, and no copy is made', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.md', Buffer.from('First line.\n\nMiddle line.\n\nLast line.\n'));
  await savedUnheard(id, Buffer.from('First line.\n\nMiddle line.\n\nLast line, changed elsewhere.\n'));
  slow.list = 6000; // later than the first upload would go
  await openTimed(page, 'Target.md', SOON);
  await app.press('ControlOrMeta+End');
  await app.type(' Typed early.');
  await expect.poll(() => app.text(), { timeout: 25_000 }).toContain('changed elsewhere.');
  await page.waitForTimeout(5000); // an upload, if there were one
  expect(await app.text()).not.toContain('Typed early.');
  expect(await versionNames(page)).toContain('Replaced by a newer version');
  expect(await accountText(id).catch(() => 'as it was sent')).not.toContain('Typed early.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.md']);
});

test('a text file opened before the list says there is a newer version becomes that version', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.txt', Buffer.from('As it was.\n'));
  await savedUnheard(id, Buffer.from('Changed elsewhere.\n'));
  await openTimed(page, 'Target.txt', SOON);
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Changed elsewhere.');
  expect(await names()).toEqual(['Elsewhere.md', 'Target.txt']);
});

test('a document doesn’t wait for its newer version because another one’s was just stored', async () => {
  const { page, app } = me;
  const id = await openedBefore('Target.md', Buffer.from('As it was.\n'));
  const elsewhere = (await cloudDocs(page)).find((d) => d.name === 'Elsewhere.md')!.id;
  await uploadDoc(page, 'Third.txt', Buffer.from('A third.\n'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await openTimed(page, 'Third.txt', 15_000);
  await page.waitForTimeout(2500);
  await savedElsewhere(elsewhere, Buffer.from('Another note, changed.\n'));
  await savedElsewhere(id, Buffer.from('Changed elsewhere.\n'));
  slow.file = 3000;
  const asked = Date.now();
  await openTimed(page, 'Elsewhere.md', 2500);
  // The other's newer version comes while this one, whose own doesn't, is being opened.
  slow.file = 'stall';
  await page.waitForTimeout(Math.max(0, asked + 2850 - Date.now()));
  await openTimed(page, 'Target.md', SOON);
  await expect.poll(() => app.text()).toContain('As it was.');
  slow.fast();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Changed elsewhere.');
});

test('a chat continued on another device waits for its newest turns, which what is said next is added to', async () => {
  const { page, app } = me;
  await page.addInitScript(() => localStorage.setItem('golem.debug', JSON.stringify({ ai: true })));
  await openedBefore('Target.txt', Buffer.from('As it was.\n'));
  const chat = (turns: string) => Buffer.from(`---\nkind: conversation\n---\n\n## User\n\nHello there.\n${turns}`);
  const talk = await uploadDoc(page, 'Talk.md', chat(''));
  const said = () => page.evaluate(() => JSON.stringify((window as unknown as { chatView: { state(): { turns: unknown } | null } }).chatView.state()?.turns ?? null));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await fileRow(page, 'Talk.md').click();
  await expect.poll(said, { timeout: 20_000 }).toContain('Hello there.');
  await expect.poll(() => copyVersion(page, talk.id), { timeout: 15_000 }).toBeGreaterThan(0);
  await app.menu('Window', 'Chat'); // closed: one that shows the chat isn't read again
  await expect.poll(said).toBe('null');
  await page.goto('/?doc=welcome');
  await app.ready();
  if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
  await fileRow(page, 'Talk').waitFor({ timeout: 10_000 });
  await savedElsewhere(talk.id, chat('\n## Assistant\n\nSaid on the other device.\n'));
  slow.file = 2500;
  await fileRow(page, 'Talk').click();
  await expect.poll(said, { timeout: 20_000 }).toContain('Said on the other device.');
});
