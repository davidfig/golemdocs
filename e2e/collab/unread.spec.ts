// What changed since the person last looked (docs/unread.md): a document saved to the account from outside the app (an agent in the
// vault folder, played here by saves straight to the document API) is marked in the Files sidebar until it is opened, on every device of
// the account. Mark as Read and Mark as Unread change it by hand, and a move leaves it as it was.

import type { Locator, Page } from '@playwright/test';
import { test, expect, App, MOD } from '../fixtures';
import { makeDocx, newPerson, openCloud, roomOf, signInAs, uploadDoc } from './helpers';
import { CLIENT_ORIGIN } from '../ports.ts';

const panel = (page: Page) => page.locator('.wm-files');
const fileRow = (page: Page, name: string): Locator => panel(page).getByRole('treeitem', { name: new RegExp(`^${name}`) });

/** The app looks for changes when it comes back to the front: this plays that, until `check` passes. */
async function untilLooked(page: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await check();
  }).toPass({ timeout: 20_000, intervals: [500, 1000] });
}

async function filesSidebar(app: App): Promise<void> {
  // Signed in, it may be showing already: the menu item would close it.
  await app.ready();
  if (!(await panel(app.page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(panel(app.page)).toBeVisible();
}

test('a document saved from outside is unread on every device until it is opened on one', async ({ browser }) => {
  const person = await newPerson(browser, 'unread');
  await person.app.blank();
  // What was there before counts as read: the account starts keeping marks now.
  await expect.poll(async () => ((await (await person.page.request.get('/api/seen')).json()) as { kept: boolean }).kept, { timeout: 15_000 }).toBe(true);
  const doc = await uploadDoc(person.page, 'Digest.docx', await makeDocx(browser, ['Today in AI.']));
  await filesSidebar(person.app);
  await untilLooked(person.page, async () => expect(fileRow(person.page, 'Digest')).toHaveAttribute('aria-description', 'Unread'));
  await expect(panel(person.page).getByRole('button', { name: 'Unread (1)' })).toBeVisible();

  const other = await browser.newContext();
  await signInAs(other, person.email);
  const second = new App(await other.newPage());
  await second.blank();
  await filesSidebar(second);
  await untilLooked(second.page, async () => expect(fileRow(second.page, 'Digest')).toHaveAttribute('aria-description', 'Unread'));

  // Opened from the Unread list: it stays listed, no longer marked, until the list is left.
  await panel(person.page).getByRole('button', { name: 'Unread (1)' }).click();
  await fileRow(person.page, 'Digest').click();
  await expect.poll(() => person.app.text()).toContain('Today in AI.');
  await expect(fileRow(person.page, 'Digest')).toBeVisible();
  await expect(fileRow(person.page, 'Digest')).not.toHaveAttribute('aria-description', /Unread/);
  await person.page.getByRole('button', { name: 'Back to Files' }).click();
  await expect(fileRow(person.page, 'Digest')).not.toHaveAttribute('aria-description', /Unread/);
  await expect(panel(person.page).getByRole('button', { name: /^Unread/ })).toBeHidden();
  await expect.poll(async () => ((await (await person.page.request.get('/api/seen')).json()) as { marks: Record<string, number> }).marks[doc.id], { timeout: 15_000 }).toBe(doc.updatedAt);

  // The other device hears of it when it comes back to the front.
  await untilLooked(second.page, async () => expect(fileRow(second.page, 'Digest')).not.toHaveAttribute('aria-description', /Unread/));
  await other.close();
  await person.context.close();
});

test('Mark as Read and Mark as Unread, the Unread list, and a move that leaves it read', async ({ browser }) => {
  const person = await newPerson(browser, 'unread-marks');
  const { page, app } = person;
  await app.blank();
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { kept: boolean }).kept, { timeout: 15_000 }).toBe(true);
  const doc = await uploadDoc(page, 'Notes.docx', await makeDocx(browser, ['A note.']));
  await filesSidebar(app);
  await untilLooked(page, async () => expect(fileRow(page, 'Notes')).toHaveAttribute('aria-description', 'Unread'));

  // The Unread list: the document, and back with Escape.
  await panel(page).getByRole('button', { name: 'Unread (1)' }).click();
  await expect(panel(page).getByRole('treeitem')).toHaveCount(1);
  await expect(fileRow(page, 'Notes')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel(page).getByRole('button', { name: 'Unread (1)' })).toBeFocused();

  await fileRow(page, 'Notes').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Mark as Read' }).click();
  await expect(fileRow(page, 'Notes')).not.toHaveAttribute('aria-description', /Unread/);

  // Moved (by another computer, say) into a folder: still read, and the folder isn't marked.
  const folder = crypto.randomUUID();
  const origin = { origin: CLIENT_ORIGIN };
  expect((await page.request.put(`/api/folders/${folder}`, { data: { name: 'Archive', parentId: null }, headers: origin })).ok()).toBe(true);
  expect((await page.request.patch(`/api/documents/${doc.id}`, { data: { folderId: folder }, headers: origin })).ok()).toBe(true);
  const archive = panel(page).getByRole('treeitem', { name: 'Archive' });
  await untilLooked(page, async () => expect(archive).toBeVisible());
  await expect(archive).not.toHaveAttribute('aria-description', /unread/);

  await archive.click();
  await fileRow(page, 'Notes').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Mark as Unread' }).click();
  await expect(fileRow(page, 'Notes')).toHaveAttribute('aria-description', 'Unread');
  await expect(archive).toHaveAttribute('aria-description', 'Has unread documents');
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { marks: Record<string, number> }).marks[doc.id], { timeout: 15_000 }).toBeLessThan(0); // unread, keeping what was seen as its opposite

  // Opened, it is read; marked unread while open, it stays unread until it is opened again.
  await fileRow(page, 'Notes').click();
  await expect.poll(() => app.text()).toContain('A note.');
  await expect(fileRow(page, 'Notes')).not.toHaveAttribute('aria-description', /Unread/);
  await fileRow(page, 'Notes').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Mark as Unread' }).click();
  await expect(fileRow(page, 'Notes')).toHaveAttribute('aria-description', 'Unread');
  await page.waitForTimeout(2000);
  await expect(fileRow(page, 'Notes')).toHaveAttribute('aria-description', 'Unread');
  expect(((await (await page.request.get('/api/seen')).json()) as { marks: Record<string, number> }).marks[doc.id]).toBeLessThan(0);
  // A click on it, open as it is, reads it.
  await fileRow(page, 'Notes').click();
  await expect(fileRow(page, 'Notes')).not.toHaveAttribute('aria-description', /Unread/);
  await person.context.close();
});

test('what the person writes in the app is read on their other devices', async ({ browser }) => {
  const person = await newPerson(browser, 'unread-own');
  const { page, app } = person;
  await app.blank();
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { kept: boolean }).kept, { timeout: 15_000 }).toBe(true);
  await app.type('Written here.');
  await expect.poll(async () => ((await (await page.request.get('/api/documents')).json()) as unknown[]).length, { timeout: 30_000 }).toBe(1);
  const [doc] = (await (await page.request.get('/api/documents')).json()) as { id: string; name: string; updatedAt: number }[];
  // Its last save is marked seen too, not only the first.
  await app.type(' And more.');
  await expect
    .poll(async () => {
      const now = ((await (await page.request.get('/api/documents')).json()) as { id: string; updatedAt: number }[]).find((d) => d.id === doc!.id)!.updatedAt;
      const seen = ((await (await page.request.get('/api/seen')).json()) as { marks: Record<string, number> }).marks[doc!.id];
      return now > doc!.updatedAt && seen === now;
    }, { timeout: 30_000 })
    .toBe(true);

  const other = await browser.newContext();
  await signInAs(other, person.email);
  const second = new App(await other.newPage());
  await second.blank();
  await filesSidebar(second);
  const name = doc!.name.replace(/\.[^.]+$/, '');
  await expect(fileRow(second.page, name)).toBeVisible();
  await expect(fileRow(second.page, name)).not.toHaveAttribute('aria-description', /Unread/);
  await other.close();
  await person.context.close();
});

test('a change from elsewhere that arrives in the open document stays unread', async ({ browser }) => {
  const person = await newPerson(browser, 'unread-open');
  const { page } = person;
  const doc = await uploadDoc(page, 'Request.docx', await makeDocx(browser, ['Please look into this.']));
  const app = await openCloud(page, doc.id);
  await expect.poll(() => app.text()).toContain('Please look into this.');
  await filesSidebar(app);
  await untilLooked(page, async () => expect(fileRow(page, 'Request')).not.toHaveAttribute('aria-description', /Unread/));
  // Alone in its room, the open document hears of the other computer's save (an agent's answer, written in the vault folder).
  await expect.poll(async () => ((await roomOf(page)) as { mode?: string } | null)?.mode ?? null, { timeout: 15_000 }).toBe('solo');
  const base = ((await (await page.request.get('/api/documents')).json()) as { id: string; updatedAt: number }[]).find((d) => d.id === doc.id)!.updatedAt;
  const saved = await page.request.put(`/api/documents/${doc.id}?base=${base}`, { data: await makeDocx(browser, ['Please look into this.', 'Done: see the note.']), headers: { origin: CLIENT_ORIGIN } });
  expect(saved.status()).toBe(200);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('Done: see the note.');
  await untilLooked(page, async () => expect(fileRow(page, 'Request')).toHaveAttribute('aria-description', 'Unread'));
  await person.context.close();
});

test('File › Mark as Unread and Mark as Read, and Shift+Mod+U, on the open document; Mark Folder as Read only where something is unread', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'unread-file-menu');
  const { page } = person;
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { kept: boolean }).kept, { timeout: 15_000 }).toBe(true);
  const doc = await uploadDoc(page, 'Letter.docx', await makeDocx(browser, ['Dear reader.']));
  const app = await openCloud(page, doc.id);
  await expect.poll(() => app.text()).toContain('Dear reader.');
  await filesSidebar(app);
  await untilLooked(page, async () => expect(fileRow(page, 'Letter')).not.toHaveAttribute('aria-description', /Unread/));

  await app.menu('File', 'Mark as Unread');
  await expect(fileRow(page, 'Letter')).toHaveAttribute('aria-description', 'Unread');
  // The same item now reads Mark as Read.
  await app.menubar.getByRole('menuitem', { name: /^File$/ }).click();
  await expect(page.getByRole('menuitem', { name: /^Mark as Read/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Mark as Unread/ })).toBeHidden();
  await page.keyboard.press('Escape');

  // The key does the same, as in Mail.
  await app.canvas.click();
  await page.keyboard.press(`${MOD}+Shift+U`);
  await expect(fileRow(page, 'Letter')).not.toHaveAttribute('aria-description', /Unread/);
  await page.keyboard.press(`${MOD}+Shift+U`);
  await expect(fileRow(page, 'Letter')).toHaveAttribute('aria-description', 'Unread');
  expect(await app.text()).toContain('Dear reader.');

  // A folder with nothing unread doesn't offer Mark Folder as Read. The empty part of the list offers Mark All as Read while something is unread.
  const origin = { origin: CLIENT_ORIGIN };
  expect((await page.request.put(`/api/folders/${crypto.randomUUID()}`, { data: { name: 'Quiet', parentId: null }, headers: origin })).ok()).toBe(true);
  const quiet = panel(page).getByRole('treeitem', { name: 'Quiet' });
  await untilLooked(page, async () => expect(quiet).toBeVisible());
  await quiet.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Mark Folder as Read' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  const emptyPart = () => panel(page).getByRole('tree').click({ button: 'right', position: { x: 20, y: 300 } });
  await emptyPart();
  await expect(page.getByRole('menuitem', { name: 'Collapse All' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Mark All as Read' }).click();
  await expect(fileRow(page, 'Letter')).not.toHaveAttribute('aria-description', /Unread/);
  await emptyPart();
  await expect(page.getByRole('menuitem', { name: 'Collapse All' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Mark All as Read' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await person.context.close();
});

test('several picked documents are marked read, and unread again, together', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'unread-group');
  const { page, app } = person;
  await app.blank();
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { kept: boolean }).kept, { timeout: 15_000 }).toBe(true);
  await uploadDoc(page, 'One.docx', await makeDocx(browser, ['First.']));
  await uploadDoc(page, 'Two.docx', await makeDocx(browser, ['Second.']));
  await filesSidebar(app);
  await untilLooked(page, async () => {
    await expect(fileRow(page, 'One')).toHaveAttribute('aria-description', 'Unread');
    await expect(fileRow(page, 'Two')).toHaveAttribute('aria-description', 'Unread');
  });
  await fileRow(page, 'One').click({ modifiers: ['ControlOrMeta'] });
  await fileRow(page, 'Two').click({ modifiers: ['ControlOrMeta'] });
  await fileRow(page, 'Two').click({ button: 'right' });
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Mark as Read', 'Move…', 'Delete']);
  await page.getByRole('menu').getByRole('menuitem', { name: 'Mark as Read' }).click();
  for (const name of ['One', 'Two']) await expect(fileRow(page, name)).not.toHaveAttribute('aria-description', /Unread/);
  // Still picked: the menu now offers the other way.
  await fileRow(page, 'One').click({ button: 'right' });
  await page.getByRole('menu').getByRole('menuitem', { name: 'Mark as Unread' }).click();
  for (const name of ['One', 'Two']) await expect(fileRow(page, name)).toHaveAttribute('aria-description', 'Unread');
  await person.context.close();
});

test('Don’t Track Updates on a document or a folder: nothing in it shows as unread until it is turned on again', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'unread-off');
  const { page, app } = person;
  await app.blank();
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { kept: boolean }).kept, { timeout: 15_000 }).toBe(true);
  const origin = { origin: CLIENT_ORIGIN };
  const folder = crypto.randomUUID();
  expect((await page.request.put(`/api/folders/${folder}`, { data: { name: 'Logs', parentId: null }, headers: origin })).ok()).toBe(true);
  const inside = await uploadDoc(page, 'Daily.docx', await makeDocx(browser, ['Log.']));
  expect((await page.request.patch(`/api/documents/${inside.id}`, { data: { folderId: folder }, headers: origin })).ok()).toBe(true);
  const doc = await uploadDoc(page, 'Digest.docx', await makeDocx(browser, ['News.']));
  await filesSidebar(app);
  const logs = panel(page).getByRole('treeitem', { name: 'Logs' });
  await untilLooked(page, async () => {
    await expect(logs).toHaveAttribute('aria-description', 'Has unread documents');
    await expect(fileRow(page, 'Digest')).toHaveAttribute('aria-description', 'Unread');
  });
  const pick = async (row: Locator, name: string) => {
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name, exact: true }).click();
  };

  // A document, from the keyboard.
  await fileRow(page, 'Digest').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Don’t Track Updates' }).press('Enter');
  await expect(fileRow(page, 'Digest')).not.toHaveAttribute('aria-description', /Unread/);
  // A folder, and what is in it.
  await pick(logs, 'Don’t Track Updates');
  await expect(logs).not.toHaveAttribute('aria-description', /unread/);
  await expect(panel(page).getByRole('button', { name: /^Unread/ })).toBeHidden();
  await logs.click();
  await fileRow(page, 'Daily').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Updates Not Tracked in “Logs”' })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('menuitem', { name: 'Mark as Read' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Kept in the account.
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { muted: string[] }).muted.sort(), { timeout: 15_000 }).toEqual([doc.id, folder].sort());

  // On again: what changed meanwhile isn't unread, what changes next is.
  await pick(fileRow(page, 'Digest'), 'Track Updates');
  await pick(logs, 'Track Updates');
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { muted: string[] }).muted, { timeout: 15_000 }).toEqual([]);
  await expect(fileRow(page, 'Digest')).not.toHaveAttribute('aria-description', /Unread/);
  await expect(logs).not.toHaveAttribute('aria-description', /unread/);
  expect((await page.request.put(`/api/documents/${doc.id}?base=${doc.updatedAt}`, { data: await makeDocx(browser, ['More news.']), headers: origin })).ok()).toBe(true);
  await untilLooked(page, async () => expect(fileRow(page, 'Digest')).toHaveAttribute('aria-description', 'Unread'));

  // The Documents screen has it too.
  await app.menu('File', 'Open…');
  const card = page.locator('.wm-dashboard article.wm-card:not(.wm-folder)').filter({ hasText: 'Digest' });
  await expect(card.locator('.wm-badge-unread')).toBeVisible();
  await pick(card, 'Don’t Track Updates');
  await expect(card.locator('.wm-badge-unread')).toHaveCount(0);
  await pick(page.locator('.wm-dashboard article.wm-folder').filter({ hasText: 'Logs' }), 'Don’t Track Updates');
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { muted: string[] }).muted.sort(), { timeout: 15_000 }).toEqual([doc.id, folder].sort());
  await person.context.close();
});
