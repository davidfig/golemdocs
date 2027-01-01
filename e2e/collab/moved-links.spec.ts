// Moving and renaming documents and folders in the Files sidebar and on the Documents screen keeps the links to them working
// (client/src/linkRename.ts), and what is dragged into an encrypted folder, or moved and then encrypted, leaves none of its text in the
// closed ordinary notes that name it with its folder (docs/encrypted-folders.md).

import type { Browser, Page } from '@playwright/test';
import { dragOnto, expect, test, type App } from '../fixtures';
import { moveTo } from '../files/helpers';
import { CLIENT_ORIGIN } from '../ports.ts';
import { append, block, encrypt, inAccount, leaked, open } from './encryptedLive';
import { cloudDocs, newPerson, saveNewKey, type Person } from './helpers';

const headers = { origin: CLIENT_ORIGIN };
async function folder(page: Page, name: string, parentId: string | null = null): Promise<string> {
  const id = crypto.randomUUID();
  expect((await page.request.put(`/api/folders/${id}`, { data: { name, parentId }, headers })).status()).toBe(201);
  return id;
}
async function add(page: Page, name: string, text: string, inside: string | null = null): Promise<string> {
  const response = await page.request.post(`/api/documents?name=${encodeURIComponent(name)}${inside ? `&folder=${inside}` : ''}`, { data: Buffer.from(text), headers });
  expect(response.status(), await response.text()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}
const row = (page: Page, name: string) => page.locator('.wm-files .wm-files-file').filter({ hasText: name });
const folderRow = (page: Page, name: string) => page.locator('.wm-files .wm-files-folder').filter({ hasText: name });

async function start(browser: Browser, name: string): Promise<Person> {
  const person = await newPerson(browser, name);
  await person.page.goto(CLIENT_ORIGIN);
  return person;
}
async function showSidebar(page: Page, app: App, ...expanded: string[]): Promise<void> {
  await app.goto('?doc=welcome');
  if (!(await page.locator('.wm-files').isVisible())) await app.menu('Window', 'Files Sidebar');
  for (const name of expanded) if ((await folderRow(page, name).getAttribute('aria-expanded')) !== 'true') await folderRow(page, name).click();
}
const has = async (page: Page, id: string, ...words: string[]): Promise<boolean> => {
  const text = await inAccount(page, id);
  return words.every((word) => text.includes(word));
};

test('links follow a document dragged in the Files sidebar, which shows it moved at once', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await start(browser, 'links-pane');
  const work = await folder(page, 'Work');
  await folder(page, 'Archive');
  await add(page, 'Plan.md', 'plan\n', work);
  await add(page, 'Budget.md', 'budget\n', work);
  const note = await add(page, 'Note.md', 'See [[Work/Plan]] and [[/Work/Budget]].\n');
  await showSidebar(page, app, 'Work');

  // Shown where it was dropped before the account has answered.
  let answer = (): void => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/**', async (route) => {
    if (!/^(GET|HEAD)$/.test(route.request().method()) && /folder/i.test(route.request().url() + (route.request().postData() ?? ''))) await held;
    await route.continue();
  });
  await dragOnto(row(page, 'Plan'), folderRow(page, 'Archive'));
  await expect(row(page, 'Plan')).toHaveCount(0, { timeout: 2000 }); // (Archive isn't open)
  answer();
  await expect.poll(() => has(page, note, 'Archive/Plan', '/Work/Budget'), { timeout: 30_000 }).toBe(true);
  await context.close();
});

test('links follow documents and a folder dragged together in the Files sidebar', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await start(browser, 'links-several');
  const work = await folder(page, 'Work');
  await folder(page, 'Archive');
  const deep = await folder(page, 'Deep');
  await add(page, 'Plan.md', 'plan\n', work);
  await add(page, 'Budget.md', 'budget\n', work);
  await add(page, 'Inner.md', 'inner\n', deep);
  const note = await add(page, 'Note.md', 'See [[Work/Plan]], [[/Work/Budget]] and [[/Deep/Inner]].\n');
  await showSidebar(page, app, 'Work');
  await row(page, 'Plan').click({ modifiers: ['ControlOrMeta'] });
  await row(page, 'Budget').click({ modifiers: ['ControlOrMeta'] });
  await folderRow(page, 'Deep').click({ modifiers: ['ControlOrMeta'] });
  await folderRow(page, 'Work').click({ modifiers: ['ControlOrMeta'] }); // (picked since it was clicked: not this one)
  await dragOnto(row(page, 'Budget'), folderRow(page, 'Archive'));
  await expect.poll(() => has(page, note, 'Archive/Plan', '/Archive/Budget', '/Archive/Deep/Inner'), { timeout: 30_000 }).toBe(true);
  await context.close();
});

test('links follow a document and a folder renamed in the Files sidebar', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await start(browser, 'links-renamed');
  await add(page, 'Inner.md', 'inner\n', await folder(page, 'Deep'));
  await add(page, 'Plan.md', 'plan\n');
  const note = await add(page, 'Note.md', 'See [[Plan]] and [[/Deep/Inner]].\n');
  await showSidebar(page, app);
  await folderRow(page, 'Deep').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.locator('.wm-files-rename').fill('Shallow');
  await page.keyboard.press('Enter');
  await expect.poll(() => has(page, note, '/Shallow/Inner'), { timeout: 30_000 }).toBe(true);
  await row(page, 'Plan').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.locator('.wm-files-rename').fill('Roadmap');
  await page.keyboard.press('Enter');
  await expect.poll(() => has(page, note, 'Roadmap'), { timeout: 30_000 }).toBe(true);
  await context.close();
});

test('a move the account refuses goes back in the Files sidebar, and no link is changed for it', async ({ browser }) => {
  const { page, app, context } = await start(browser, 'links-refused');
  const work = await folder(page, 'Work');
  await folder(page, 'Archive');
  await add(page, 'Plan.md', 'plan\n', work);
  const note = await add(page, 'Note.md', 'See [[Work/Plan]].\n');
  await showSidebar(page, app, 'Work');
  let refused = 0;
  await page.route('**/api/documents**', (route) => (/^(GET|HEAD)$/.test(route.request().method()) ? route.continue() : (refused++, route.fulfill({ status: 503, json: { error: 'not now' } }))));
  await dragOnto(row(page, 'Plan'), folderRow(page, 'Archive'));
  await expect.poll(() => refused).toBeGreaterThan(0);
  await expect(page.locator('.wm-files')).toContainText('not now');
  await expect.poll(() => page.evaluate(() => (window as unknown as { library: { entries: { name: string; folderId: string | null }[] } }).library.entries.find((e) => e.name === 'Plan.md')?.folderId)).toBe(work);
  await page.unrouteAll();
  await page.waitForTimeout(3000);
  expect(await inAccount(page, note)).toContain('Work/Plan');
  await context.close();
});

for (const [what, link, moved] of [
  ['document', '/Plan', '/Archive/Plan'],
  ['folder', '/Work/Inner', '/Archive/Work/Inner'],
] as const)
  test(`links follow a ${what} dragged on the Documents screen`, async ({ browser }) => {
    test.setTimeout(120_000);
    const { page, app, context } = await start(browser, `links-screen-${what}`);
    await folder(page, 'Archive');
    await add(page, 'Inner.md', 'inner\n', await folder(page, 'Work'));
    await add(page, 'Plan.md', 'plan\n');
    const note = await add(page, 'Note.md', `See [[${link}]].\n`);
    await app.goto('?doc=welcome');
    await app.menu('File', 'Open…');
    const screen = page.locator('.wm-dashboard');
    const card = what === 'document' ? screen.locator('article.wm-card:not(.wm-folder)').filter({ hasText: 'Plan' }) : screen.locator('article.wm-folder').filter({ hasText: 'Work' });
    await dragOnto(card, screen.locator('article.wm-folder').filter({ hasText: 'Archive' }));
    await expect(card).toHaveCount(0);
    await expect.poll(() => has(page, note, moved), { timeout: 30_000 }).toBe(true);
    await context.close();
  });

for (const how of ['dragged', 'moved with Move…'] as const)
  test(`a document ${how} into an encrypted folder leaves none of its text in closed notes that name it with its folder`, async ({ browser }) => {
    test.setTimeout(150_000);
    const { page, app, context } = await start(browser, 'links-into');
    const work = await folder(page, 'Work');
    const other = await folder(page, 'Other');
    await folder(page, 'Private');
    const secret = await add(page, 'Secret.md', '# Plan\n\nhush-one\n', work);
    const sources = ['Work/Secret.md#Plan', '/Work/Secret.md', 'work/secret'];
    const hosts = [];
    for (const [k, source] of sources.entries()) hosts.push(await add(page, `Host${k}.md`, `Shows:\n\n${block(source)}\nEnd.\n`));
    hosts.push(await add(page, 'Beside.md', `Shows:\n\n${block('../Work/Secret.md')}\nEnd.\n`, other));
    const last = await add(page, 'Last.md', 'last\n');
    await showSidebar(page, app, 'Work');
    await folderRow(page, 'Private').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
    await page.getByRole('dialog', { name: 'Encrypt “Private”?' }).getByRole('button', { name: 'Encrypt' }).click();
    await saveNewKey(page);
    for (const id of hosts) {
      await open(page, app, id);
      await expect.poll(async () => leaked(await inAccount(page, id)), { timeout: 30_000 }).toEqual(['hush-one']);
    }
    await open(page, app, last);
    await page.waitForTimeout(2000);
    if (how === 'dragged') await dragOnto(row(page, 'Secret'), folderRow(page, 'Private'));
    else {
      await row(page, 'Secret').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move…' }).click();
      await moveTo(page, 'Private');
    }
    await expect.poll(async () => (await cloudDocs(page)).find((d) => d.id === secret)!.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
    for (const [k, id] of hosts.entries()) await expect.poll(async () => leaked(await inAccount(page, id)), { timeout: 30_000, message: sources[k] ?? '../Work/Secret.md' }).toEqual([]);
    await page.waitForTimeout(5000);
    for (const id of hosts) {
      const text = await inAccount(page, id);
      expect(leaked(text)).toEqual([]);
      expect(text, 'an encrypted folder’s name isn’t written in a readable note').not.toContain('Private');
    }
    await context.close();
  });

test('a document dragged to another folder and then encrypted leaves none of its text in a closed note', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await start(browser, 'links-then');
  const work = await folder(page, 'Work');
  await folder(page, 'Archive');
  const secret = await add(page, 'Secret.md', '# Plan\n\nhush-one\n', work);
  const host = await add(page, 'Host.md', `Shows:\n\n${block('/Work/Secret.md#Plan')}\nEnd.\n`);
  const last = await add(page, 'Last.md', 'last\n');
  await showSidebar(page, app, 'Work');
  await open(page, app, host);
  await expect.poll(async () => leaked(await inAccount(page, host)), { timeout: 30_000 }).toEqual(['hush-one']);
  await open(page, app, last);
  await dragOnto(row(page, 'Secret'), folderRow(page, 'Archive'));
  await expect.poll(() => has(page, host, '/Archive/Secret.md#Plan'), { timeout: 30_000 }).toBe(true);
  // Loaded again: nothing is remembered of where it was.
  await page.goto(`${CLIENT_ORIGIN}/?doc=cloud:${last}`);
  await app.ready();
  await encrypt(page, app, secret, true);
  await expect.poll(async () => leaked(await inAccount(page, host)), { timeout: 30_000 }).toEqual([]);
  await context.close();
});

const renameField = (page: Page) => page.locator('.wm-files-rename');
for (const [where, inFolder] of [
  ['in the Files sidebar', false],
  ['in the Files sidebar, in an encrypted folder', true],
  ['on the Documents screen', false],
  ['by its title, while it is open', false],
] as const)
  test(`renaming an encrypted document ${where} leaves its new name out of readable notes`, async ({ browser }) => {
    test.setTimeout(150_000);
    const { page, app, context } = await start(browser, 'links-sealed');
    const inside = inFolder ? await folder(page, 'Private') : null;
    const secret = await add(page, 'Secret.md', 'hidden\n', inside);
    await add(page, 'Plan.md', 'plan\n');
    const note = await add(page, 'Note.md', 'See [[Secret]] and [[Plan]].\n');
    await showSidebar(page, app, ...(inFolder ? ['Private'] : []));
    if (inFolder) {
      await folderRow(page, 'Private').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
      await page.getByRole('dialog', { name: 'Encrypt “Private”?' }).getByRole('button', { name: 'Encrypt' }).click();
      await saveNewKey(page);
    } else await encrypt(page, app, secret, true);
    await expect.poll(async () => (await cloudDocs(page)).filter((d) => d.name.startsWith('gde1.')).length, { timeout: 30_000 }).toBe(1);
    const sealed = async () => (await cloudDocs(page)).find((d) => d.id === secret)!.name;
    const was = await sealed();
    if (where.startsWith('by its title')) {
      await open(page, app, secret);
      await page.getByLabel('Document name').click();
      await page.getByLabel('Document name').fill('Divorce');
      await page.keyboard.press('Enter');
    } else if (where.startsWith('on the')) {
      await app.menu('File', 'Open…');
      const card = page.locator('.wm-dashboard article.wm-card:not(.wm-folder)').filter({ hasText: 'Secret' });
      await card.hover();
      await card.getByRole('button', { name: 'Rename' }).click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type('Divorce');
      await page.keyboard.press('Enter');
      await expect(card).toHaveCount(0);
      await page.keyboard.press('Escape');
    } else {
      await row(page, 'Secret').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      await renameField(page).fill('Divorce');
      await page.keyboard.press('Enter');
    }
    await expect.poll(sealed, { timeout: 30_000 }).not.toBe(was);
    // An ordinary rename after it: its links are written, so those of the first have been seen to.
    await row(page, 'Plan').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await renameField(page).fill('Roadmap');
    await page.keyboard.press('Enter');
    await expect.poll(() => has(page, note, 'Roadmap'), { timeout: 30_000 }).toBe(true);
    const text = await inAccount(page, note);
    expect(text).toContain('Secret');
    expect(text).not.toContain('Divorce');
    await context.close();
  });

test('links that can’t be written, as their note never arrives, don’t keep an encrypted document’s text in another', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context } = await start(browser, 'links-stuck');
  const work = await folder(page, 'Work');
  await folder(page, 'Archive');
  const secret = await add(page, 'Secret.md', '# Plan\n\nhush-one\n', work);
  const host = await add(page, 'Host.md', `Shows:\n\n${block('Secret.md#Plan')}\nEnd.\n`);
  const stuck = await add(page, 'Stuck.md', 'See [[/Work/Secret]].\n');
  const last = await add(page, 'Last.md', 'last\n');
  await showSidebar(page, app, 'Work');
  await open(page, app, host);
  await expect.poll(async () => leaked(await inAccount(page, host)), { timeout: 30_000 }).toEqual(['hush-one']);
  await open(page, app, last);
  let asked = false;
  await page.route(new RegExp(`/api/documents/${stuck}(\\?.*)?$`), (route) => void (route.request().method() === 'GET' ? (asked = true) : void route.continue()));
  await dragOnto(row(page, 'Secret'), folderRow(page, 'Archive'));
  await expect.poll(() => asked, { timeout: 30_000 }).toBe(true);
  await encrypt(page, app, secret, true);
  await expect.poll(async () => leaked(await inAccount(page, host)), { timeout: 60_000 }).toEqual([]);
  await context.close();
});

/** Holds what the page compresses, as a link update does to write a note it has changed, until `go`. */
async function holdWriting(page: Page): Promise<{ held: () => Promise<boolean>; go: () => Promise<void> }> {
  await page.evaluate(() => {
    const w = window as unknown as { CompressionStream: typeof CompressionStream; __held: boolean; __go: () => void };
    const Real = w.CompressionStream;
    const gate = new Promise<void>((resolve) => (w.__go = resolve));
    w.CompressionStream = class {
      readable: ReadableStream;
      writable: WritableStream;
      constructor(format: CompressionFormat) {
        const wait = new TransformStream<BufferSource, BufferSource>({ async transform(chunk, out) { w.__held = true; await gate; out.enqueue(chunk); } });
        this.writable = wait.writable;
        this.readable = wait.readable.pipeThrough(new Real(format));
      }
    } as unknown as typeof CompressionStream;
  });
  return { held: () => page.evaluate(() => !!(window as unknown as { __held?: boolean }).__held), go: () => page.evaluate(() => (window as unknown as { __go: () => void }).__go()) };
}
const documentPanes = (page: Page) => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document').map((p) => ({ id: p.id, title: p.title, rect: p.rect! })));

test('another document opened while the open note’s links are written stays open', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await start(browser, 'links-left');
  const work = await folder(page, 'Work');
  await folder(page, 'Archive');
  await add(page, 'Plan.md', 'plan\n', work);
  await add(page, 'Other.md', 'the other one\n');
  const note = await add(page, 'Note.md', `See [[Work/Plan]].\n\n${'Some more words here. '.repeat(400)}\n`);
  await showSidebar(page, app, 'Work');
  await open(page, app, note);
  await append(page, app, note, ' typed'); // (kept as a document of the app's own from here on)
  const writing = await holdWriting(page);
  await dragOnto(row(page, 'Plan'), folderRow(page, 'Archive'));
  await expect.poll(writing.held, { timeout: 30_000 }).toBe(true);
  await row(page, 'Other').click();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('the other one');
  await writing.go();
  await expect.poll(() => has(page, note, 'Archive/Plan'), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(2000);
  expect(await app.text()).toContain('the other one');
  await context.close();
});

test('links written in a note open in the other pane stay when it is typed in there', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await start(browser, 'links-beside');
  const work = await folder(page, 'Work');
  await folder(page, 'Archive');
  await add(page, 'Plan.md', 'plan\n', work);
  await add(page, 'Other.md', 'the other one\n');
  const note = await add(page, 'Note.md', 'See [[Work/Plan]].\n');
  await showSidebar(page, app, 'Work');
  await row(page, 'Other').click();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('the other one');
  await row(page, 'Note').click({ modifiers: ['Alt'] });
  await expect.poll(async () => (await documentPanes(page)).map((p) => p.title.replace('.md', '')), { timeout: 20_000 }).toEqual(['Other', 'Note']);
  const click = async (index: number) => {
    const { rect } = (await documentPanes(page))[index]!;
    await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  };
  await click(0);
  await dragOnto(row(page, 'Plan'), folderRow(page, 'Archive'));
  await expect.poll(() => has(page, note, 'Archive/Plan'), { timeout: 30_000 }).toBe(true);
  expect((await documentPanes(page)).map((p) => p.title.replace('.md', ''))).toEqual(['Other', 'Note']);
  await click(1);
  await append(page, app, note, ' typed');
  await expect.poll(() => has(page, note, 'typed'), { timeout: 30_000 }).toBe(true);
  expect(await has(page, note, 'Archive/Plan')).toBe(true);
  await context.close();
});

test('two quick moves of documents of one name leave a link on the one it meant, whichever is answered first', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await start(browser, 'links-order');
  const beta = await folder(page, 'Beta');
  await folder(page, 'Gamma');
  await folder(page, 'Deep', await folder(page, 'Zeta'));
  const first = await add(page, 'Plan.md', 'first\n');
  await add(page, 'Plan.md', 'second\n', beta);
  const note = await add(page, 'Note.md', 'See [[Plan]].\n');
  await showSidebar(page, app, 'Zeta');
  let answer = (): void => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/documents**', async (route) => {
    if (route.request().method() === 'PATCH' && (route.request().postData() ?? '').includes(first)) await held;
    await route.continue();
  });
  // Once the first is in Gamma, `Plan` alone finds the second: moved next, it would take the link along.
  await dragOnto(row(page, 'Plan'), folderRow(page, 'Gamma'));
  await expect(row(page, 'Plan')).toHaveCount(0);
  await folderRow(page, 'Beta').click();
  await dragOnto(row(page, 'Plan'), folderRow(page, 'Deep'));
  await page.waitForTimeout(4000);
  answer();
  await expect.poll(() => has(page, note, '/Plan'), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(3000);
  expect(await inAccount(page, note)).toContain('Gamma/Plan');
  await context.close();
});
