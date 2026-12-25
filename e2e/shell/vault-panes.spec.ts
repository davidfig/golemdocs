// A file in the vault folder changed by another program while its document is open in a pane without the keyboard: the pane shows the
// change, and what is typed there next goes on from it.

import type { Browser, Page } from '@playwright/test';
import { cloudDocs, makeDocx, roomOf, uploadDoc } from '../collab/helpers';
import { stored } from '../files/helpers';
import { clickPane, inner, panes } from '../panes/helpers';
import { expect, test, type App } from '../fixtures';
import { vaultShell } from './vaultShell';

for (const [name, kind] of [['Note.md', 'a document'], ['List.txt', 'a text file']] as const)
  test(`${kind} changed in the vault folder, open in the pane without the keyboard, takes the change and the next edit keeps it`, async ({ page, app }) => {
    await vaultShell(page, { [name]: 'First line\n\nLast line\n' });
    await app.goto('?doc=welcome');
    const file = page.locator('.wm-files .wm-files-file', { hasText: name.split('.')[0] });
    if (!(await page.locator('.wm-files').isVisible())) await app.menu('Window', 'Files Sidebar');
    await expect(file).toHaveCount(1, { timeout: 30_000 });
    await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
    await expect.poll(async () => (await panes(page)).length).toBe(2);
    await app.idle();
    await clickPane(page, 0);
    await file.click();
    await expect.poll(async () => (await panes(page))[0]!.title, { timeout: 15_000 }).toContain(name.split('.')[0]);
    await app.idle();
    await page.waitForTimeout(3000); // any save of its opening is done
    await clickPane(page, 1);
    await page.evaluate((path) => void (window.__vault[path] = btoa('First line, changed by an agent\n\nLast line\n')), name);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
// What the account has of it, which the folder follows.
    const docs = async () => (await cloudDocs(page)).filter((d) => d.name.startsWith(name.split('.')[0]!));
    const read = async () => {
      const bytes = Buffer.from(await (await page.request.get(`/api/documents/${(await docs()).find((d) => d.name === name)!.id}`)).body());
      return bytes.toString('latin1', 0, 2) === 'PK' ? inner(bytes) : bytes.toString('utf8');
    };
    await page.waitForTimeout(12_000); // longer than the folder is looked at after
    expect((await panes(page))[1]!.active, 'the keyboard stays where the person went').toBe(true);
    await clickPane(page, 0);
    await app.idle();
    await page.waitForTimeout(500);
    await app.press('ControlOrMeta+End');
    await app.type('Mine');
    await expect.poll(read, { timeout: 30_000 }).toContain('Mine');
    expect(await read()).toContain('changed by an agent');
    expect((await docs()).map((d) => d.name)).toEqual([name]); // no conflicted copy
  });

test('a text file changed in the vault folder, and renamed in Files before its pane is gone back to, is that file under its new name', async ({ page, app }) => {
  await vaultShell(page, { 'List.txt': 'First line\n\nLast line\n' });
  await app.goto('?doc=welcome');
  const file = (name: string) => page.locator('.wm-files .wm-files-file', { hasText: name });
  if (!(await page.locator('.wm-files').isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(file('List')).toHaveCount(1, { timeout: 30_000 });
  await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await app.idle();
  await clickPane(page, 0);
  await file('List').click();
  await expect.poll(async () => (await panes(page))[0]!.title, { timeout: 15_000 }).toContain('List');
  await app.idle();
  await page.waitForTimeout(3000); // any save of its opening is done
  await clickPane(page, 1);
  await page.evaluate(() => void (window.__vault['List.txt'] = btoa('First line, changed by an agent\n\nLast line\n')));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const mine = async () => (await cloudDocs(page)).filter((d) => /List|Tasks/.test(d.name));
  const read = async () => {
    const bytes = Buffer.from(await (await page.request.get(`/api/documents/${(await mine())[0]!.id}`)).body());
    return bytes.toString('latin1', 0, 2) === 'PK' ? inner(bytes) : bytes.toString('utf8');
  };
  await expect.poll(read, { timeout: 30_000 }).toContain('changed by an agent');
  await page.waitForTimeout(1500);
  await file('List').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.locator('.wm-files-rename').fill('Tasks.txt');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await mine()).map((d) => d.name), { timeout: 20_000 }).toEqual(['Tasks.txt']);
  await page.waitForTimeout(6000); // longer than a save waits for
  expect((await mine()).map((d) => d.name)).toEqual(['Tasks.txt']); // no conflicted copy
  expect(await read()).toContain('changed by an agent');
  // Gone back to: the change, under the new name, and the next edit is kept there.
  await clickPane(page, 0);
  await app.idle();
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('changed by an agent');
  expect((await panes(page))[0]!.title).toBe('Tasks.txt');
  await app.press('ControlOrMeta+End');
  await app.type('Mine');
  await expect.poll(read, { timeout: 30_000 }).toContain('Mine');
  expect((await mine()).map((d) => d.name)).toEqual(['Tasks.txt']);
});

const plain = (bytes: Buffer): string => (bytes.toString('latin1', 0, 2) === 'PK' ? inner(bytes) : bytes.toString('utf8'));
type Local = { id: string; name: string; cloudId?: string };
const locals = (page: Page) => page.evaluate(() => (window as unknown as { library: { local: Local[] } }).library.local.filter((d) => /^(List|Note)/.test(d.name)).map(({ id, name, cloudId }) => ({ id, name, cloudId })));
/** What each copy here of the vault's file, or of what was kept apart from it, says. */
const copies = async (page: Page) => Promise.all((await locals(page)).map(async ({ id, name }) => ({ id, name, text: plain((await stored(page, id)).bytes) })));

/** The vault folder's file (`name`; `docx`: one the account has already) open in the first pane, with the keyboard, beside the welcome document: its ids here and in the account. */
async function openFile(app: App, page: Page, name: string, docx?: Buffer): Promise<{ id: string; cloudId: string }> {
  await vaultShell(page, docx ? {} : { [name]: 'First line\n\nLast line\n' });
  if (docx) await uploadDoc(page, name, docx);
  await app.goto('?doc=welcome');
  const file = page.locator('.wm-files .wm-files-file', { hasText: name.split('.')[0] });
  if (!(await page.locator('.wm-files').isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(file).toHaveCount(1, { timeout: 30_000 });
  await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await app.idle();
  await page.evaluate((id) => window.golem.doc.in(id).open('welcome'), (await panes(page))[1]!.id);
  await expect.poll(async () => (await panes(page))[1]!.title).toContain('Welcome');
  await app.idle();
  await clickPane(page, 0);
  await file.click();
  await expect.poll(async () => (await panes(page))[0]!.title, { timeout: 15_000 }).toBe(name);
  await app.idle();
  await page.waitForTimeout(3000); // any save of its opening is done
  await expect.poll(async () => (await locals(page))[0]?.cloudId).toBeTruthy();
  const { id, cloudId } = (await locals(page))[0]!;
  return { id, cloudId: cloudId! };
}

/** Changes the text file in the folder, and keeps this browser's storage busy for `ms` once the file has been read to be opened again (its undo steps, asked for last, wait). */
async function changedWithStorageBusy(page: Page, ms: number): Promise<void> {
  await page.evaluate((ms) => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<typeof transaction>) {
      if ([args[0]].flat().join() === 'undo,undoData') {
        IDBDatabase.prototype.transaction = transaction;
        (window as unknown as { busy: boolean }).busy = true;
        const until = Date.now() + ms;
        const store = this.transaction([...this.objectStoreNames], 'readwrite').objectStore('meta');
        const again = () => void (Date.now() < until && (store.get('none').onsuccess = again));
        again();
      }
      return transaction.apply(this, args);
    };
  }, ms);
  await page.evaluate(() => void (window.__vault['List.txt'] = btoa('First line, changed by an agent\n\nLast line\n')));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(() => (window as unknown as { busy?: boolean }).busy, null, { timeout: 30_000, polling: 20 });
  await page.waitForTimeout(500);
}

/** A document open in the first pane, shown as a page grid, whose change in the vault folder came in while its last save is merged with it: it waits to be opened again until the merge ends (`go`). */
async function changedDuringMerge(app: App, page: Page, browser: Browser): Promise<{ id: string; go: () => void }> {
  const { id, cloudId } = await openFile(app, page, 'Note.docx', await makeDocx(browser, ['First line', 'Second line', 'Last line']));
  await expect.poll(() => page.evaluate(() => 'Note.docx' in window.__vault), { timeout: 60_000 }).toBe(true);
  await page.waitForTimeout(3000); // the folder's sync is done
  await app.press('ControlOrMeta+End');
  // The sync sends the file's change to the account just before what is typed here is sent, which is then merged with it. The merge waits
  // for the account (until `go`), and the sync ends meanwhile.
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  let sending = false;
  let typed = () => {};
  const typing = new Promise<void>((resolve) => (typed = resolve));
  let merging = () => {};
  const merge = new Promise<void>((resolve) => (merging = resolve));
  await page.route(`**/api/documents/${cloudId}*`, async (route) => {
    if (route.request().method() !== 'PUT' || sending) return route.fallback();
    sending = true;
    await typing;
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await merge;
    await page.waitForTimeout(1000);
    await route.fulfill({ response });
  });
  await page.route(`**/api/documents/${cloudId}/versions*`, async (route) => {
    if (route.request().method() === 'POST') {
      merging();
      await held;
    }
    await route.fallback();
  });
  const theirs = await makeDocx(browser, ['First line, theirs', 'Second line', 'Last line']);
  await page.evaluate((bytes) => void (window.__vault['Note.docx'] = bytes), theirs.toString('base64'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => sending, { timeout: 30_000, intervals: [50] }).toBe(true);
  await app.type(' Mine.');
  typed();
  await merge;
  // Nothing goes into it in place while it is shown so.
  await page.evaluate(() => window.golem.commands.run('view.grid'));
  await page.waitForTimeout(2500);
  return { id, go };
}

const both = /First line, theirs[\s\S]*Mine\./;

test('a document changed in the vault folder during a merge, shown as a page grid, and another pane clicked before it is opened again: that pane keeps its document', async ({ page, app, browser }) => {
  const { id, go } = await changedDuringMerge(app, page, browser);
  await clickPane(page, 1);
  await page.waitForTimeout(500);
  go();
  await expect.poll(async () => (await copies(page)).find((d) => d.id === id)!.text, { timeout: 20_000 }).toMatch(both);
  await page.waitForTimeout(6000); // longer than it is waited for
  expect((await panes(page)).map((p) => p.title)).toEqual(['Note.docx', expect.stringContaining('Welcome')]);
  expect((await panes(page))[1]!.active, 'the keyboard stays where the person went').toBe(true);
  await clickPane(page, 0);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toMatch(both);
  expect((await locals(page)).map((d) => d.name)).toEqual(['Note.docx']); // no conflicted copy
});

test('a document changed in the vault folder during a merge, and put in place after all when the merge ends: it is in its room again', async ({ page, app, browser }) => {
  const { id, go } = await changedDuringMerge(app, page, browser);
  const mode = async () => ((await roomOf(page)) as { mode?: string } | null)?.mode ?? null;
  expect(await mode(), 'out of its room while it waits').toBeNull();
  await page.evaluate(() => window.golem.commands.run('view.grid')); // back to the pages, where it can go in in place
  go();
  await expect.poll(() => app.text(), { timeout: 15_000 }).toMatch(both);
  await expect.poll(mode, { timeout: 15_000 }).toBe('solo');
  await app.press('ControlOrMeta+End');
  await app.type(' More.');
  await expect.poll(async () => (await copies(page)).find((d) => d.id === id)!.text, { timeout: 20_000 }).toMatch(/theirs[\s\S]*Mine\.[\s\S]*More\./);
  expect((await locals(page)).map((d) => d.name)).toEqual(['Note.docx']); // no conflicted copy
});

test('a text file changed in the vault folder, and another pane clicked while the change is read to be shown: that pane keeps its document', async ({ page, app }) => {
  await openFile(app, page, 'List.txt');
  await changedWithStorageBusy(page, 3000);
  await clickPane(page, 1);
  await page.waitForTimeout(5000);
  expect((await panes(page)).map((p) => p.title)).toEqual(['List.txt', expect.stringContaining('Welcome')]);
  await clickPane(page, 0);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('changed by an agent');
  await app.press('ControlOrMeta+End');
  await app.type('Mine.');
  await expect.poll(async () => (await copies(page)).map((d) => d.text), { timeout: 15_000 }).toEqual(['First line, changed by an agent\n\nLast line\nMine.']); // no conflicted copy
});

test('typed in a text file while its change from the vault folder is read to be shown: the change stays, and the typing is in a conflicted copy', async ({ page, app }) => {
  const { id } = await openFile(app, page, 'List.txt');
  await changedWithStorageBusy(page, 4000);
  await app.press('ControlOrMeta+End');
  await app.type('Typed.');
  await expect.poll(async () => (await copies(page)).length, { timeout: 15_000 }).toBe(2);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('changed by an agent');
  expect(new URL(page.url()).searchParams.get('doc')).toBe(`local:${id}`);
  await app.press('ControlOrMeta+End');
  await app.type('Later.');
  await page.waitForTimeout(3000);
  const all = await copies(page);
  expect(all.find((d) => d.id === id)).toMatchObject({ name: 'List.txt', text: 'First line, changed by an agent\n\nLast line\nLater.' });
  expect(all.find((d) => d.id !== id)).toMatchObject({ name: 'List (conflicted copy).txt', text: 'First line\n\nLast line\nTyped.' });
  expect(all).toHaveLength(2);
});
