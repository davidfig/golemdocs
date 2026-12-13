// Recent follows the account (docs/recent.md): a document opened on one device is at the top of Recent on another, and Remove from
// Recent on one takes it off the other's list too.

import type { Locator, Page } from '@playwright/test';
import { test, expect, App } from '../fixtures';
import { makeDocx, newPerson, openCloud, shareWith, signInAs, uploadDoc } from './helpers';

const panel = (page: Page) => page.locator('.wm-files');
const recentButton = (page: Page) => panel(page).getByRole('button', { name: 'Recent', exact: true });
/** What Recent lists, of the two documents opened here. */
const names = async (page: Page) => (await panel(page).getByRole('treeitem').locator('.wm-files-name').allTextContents()).map((n) => n.trim()).filter((n) => /^(First|Second)\.docx$/.test(n));
const fileRow = (page: Page, name: string): Locator => panel(page).getByRole('treeitem', { name: new RegExp(`^${name}`) });

/** The account's list, as /api/recent answers it, of `ids` (the blank document each device starts on is opened too, and listed). */
const accountList = async (page: Page, ids: string[]) => ((await (await page.request.get('/api/recent')).json()) as { opened: { id: string }[] }).opened.map((o) => o.id).filter((id) => ids.includes(id));

async function recentOf(app: App): Promise<void> {
  if (!(await panel(app.page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await recentButton(app.page).click();
}

test('opened on one device, it is at the top of Recent on another; removed on one, it goes from both', async ({ browser }) => {
  const person = await newPerson(browser, 'recent');
  await person.app.blank();
  const first = await uploadDoc(person.page, 'First.docx', await makeDocx(browser, ['One.']));
  const second = await uploadDoc(person.page, 'Second.docx', await makeDocx(browser, ['Two.']));
  const both = [first.id, second.id];
  await openCloud(person.page, first.id);
  await expect.poll(() => person.app.text()).toContain('One.');
  await openCloud(person.page, second.id);
  await expect.poll(() => person.app.text()).toContain('Two.');
  await expect.poll(() => accountList(person.page, both), { timeout: 15_000 }).toEqual([second.id, first.id]);

  // Another device of the account: its Recent shows what was opened on the first, newest first.
  const other = await browser.newContext();
  await signInAs(other, person.email);
  const laptop = new App(await other.newPage());
  await laptop.blank();
  await recentOf(laptop);
  await expect.poll(() => names(laptop.page), { timeout: 15_000 }).toEqual(['Second.docx', 'First.docx']);

  // Opened here: at the top of the account's list, and of the first device's when it looks again (on coming back to the front).
  await fileRow(laptop.page, 'First').click();
  await expect.poll(() => laptop.text()).toContain('One.');
  await expect.poll(() => accountList(person.page, both), { timeout: 15_000 }).toEqual([first.id, second.id]);
  await recentOf(person.app);
  await expect.poll(() => names(person.page), { timeout: 15_000 }).toEqual(['First.docx', 'Second.docx']);

  // Removed on the first device: gone from the account, and from the other's list the next time it opens Recent.
  await fileRow(person.page, 'Second').click({ button: 'right' });
  await person.page.getByRole('menuitem', { name: 'Remove from Recent' }).click();
  await expect.poll(() => accountList(person.page, both), { timeout: 15_000 }).toEqual([first.id]);
  await laptop.page.getByRole('button', { name: 'Back to Files' }).click();
  await recentButton(laptop.page).click();
  await expect.poll(() => names(laptop.page), { timeout: 15_000 }).toEqual(['First.docx']);

  await other.close();
  await person.context.close();
});

test('a document someone shared is listed in Recent too, opened from there, and only taken off the list', async ({ browser }) => {
  const owner = await newPerson(browser, 'recent-owner');
  const reader = await newPerson(browser, 'recent-reader');
  await owner.app.blank();
  const doc = await uploadDoc(owner.page, 'Theirs.docx', await makeDocx(browser, ['Shared text.']));
  await shareWith(owner.page, doc.id, reader.email, 'editor');

  await reader.page.goto(`/?doc=shared:${doc.id}`);
  await reader.app.ready();
  await expect.poll(() => reader.app.text()).toContain('Shared text.');
  await expect.poll(() => accountList(reader.page, [doc.id]), { timeout: 15_000 }).toEqual([doc.id]);

  // Another document opened, then the shared one opened again from Recent.
  await reader.app.blank();
  await recentOf(reader.app);
  const row = fileRow(reader.page, 'Theirs');
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click({ button: 'right' });
  const menu = reader.page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'Remove from Recent' })).toBeVisible();
  // Renaming, moving, deleting and sharing it are the owner's.
  for (const name of [/^Rename/, /^Move/, /^Delete/, /^Share/]) await expect(menu.getByRole('menuitem', { name })).toHaveCount(0);
  await reader.page.keyboard.press('Escape');
  await row.click();
  await expect.poll(() => reader.app.text()).toContain('Shared text.');

  await owner.context.close();
  await reader.context.close();
});
