// A document shared with the person, edited by them alone, has no copy in their browser: every edit is sent to its owner's account, also
// one made while an earlier one is still on its way, and one made while a new document is still being made in a shared folder.

import type { Browser, Page } from '@playwright/test';
import { clickPane, inner, panes } from '../panes/helpers';
import { expect, test } from '../fixtures';
import { CLIENT_ORIGIN } from '../ports.ts';
import { currentPicture, makePng } from '../layout/helpers';
import { accountBytes, makeDocx, newPerson, openCloud, sharedAlone } from './helpers';

const headers = { origin: CLIENT_ORIGIN };

/** Holds back every save of the document until `go`; `first` answers the first of them with an error. */
async function slowSaves(page: Page, id: string, first?: number) {
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  let asked = 0;
  await page.route(`**/api/documents/${id}*`, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const n = ++asked;
    await held;
    if (n === 1 && first) await route.fulfill({ status: first, json: { error: 'no' } });
    else await route.fallback();
  });
  return { go, asked: () => asked };
}

/** Someone else's document, with one edit on its way to the account (held back) and more typed since. */
async function editedWhileSending(browser: Browser, first?: number) {
  const { owner, bob, id } = await sharedAlone(browser, 'Plan.docx', await makeDocx(browser, ['Start.']));
  const { page, app } = bob;
  const saves = await slowSaves(page, id, first);
  await app.press('ControlOrMeta+End');
  await app.type(' One.');
  await expect.poll(saves.asked, { timeout: 15_000 }).toBe(1);
  for (const typed of [' Two.', ' Three.', ' Four.']) {
    await app.type(typed);
    await page.waitForTimeout(2500); // longer than a save waits for
  }
  expect(saves.asked(), 'one at a time').toBe(1);
  const account = async () => inner(await accountBytes(owner.page, id));
  const close = async () => {
    await bob.context.close();
    await owner.context.close();
  };
  return { page, app, saves, account, close };
}

for (const [what, first] of [['', undefined], [', and that upload refused', 500]] as const)
  test(`typed in a shared document while an upload of it runs, and another document opened${what}: all of it reaches the account`, async ({ browser }) => {
    const { page, saves, account, close } = await editedWhileSending(browser, first);
    await page.evaluate(() => window.golem.doc.open('welcome'));
    await expect(page.getByLabel('Document name')).toHaveValue(/Welcome/);
    saves.go();
    await expect.poll(account, { timeout: 20_000 }).toMatch(/Start\. One\. Two\. Three\. Four\./);
    expect(saves.asked(), 'the edits made meanwhile went together').toBe(2);
    await close();
  });

test('typed in a shared document while an upload of it runs, and left there: all of it reaches the account once that upload ends', async ({ browser }) => {
  const { page, saves, account, close } = await editedWhileSending(browser);
  // The page goes to the background, as before it is closed.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  saves.go();
  await expect.poll(account, { timeout: 20_000 }).toMatch(/Start\. One\. Two\. Three\. Four\./);
  expect(saves.asked()).toBe(2);
  await close();
});

test('a shared picture changed while an upload of it runs, and taken over by its owner: the owner gets it with every change', async ({ browser }) => {
  const { owner, bob, id } = await sharedAlone(browser, 'Plan.png', makePng(400, 300));
  const saves = await slowSaves(bob.page, id);
  await bob.app.menu('Picture', 'Rotate and Flip', 'Flip Horizontal');
  await expect.poll(saves.asked, { timeout: 15_000 }).toBe(1);
  await bob.app.menu('Picture', 'Rotate and Flip', 'Rotate Right');
  await expect.poll(async () => (await currentPicture(bob.app)).width).toBe(300);
  const theirs = await openCloud(owner.page, id);
  await owner.page.getByRole('button', { name: 'Take over', exact: true }).click();
  await owner.page.waitForTimeout(3000);
  saves.go();
  await expect(owner.page.getByRole('button', { name: 'Take over', exact: true })).toBeHidden({ timeout: 30_000 });
  await expect.poll(async () => (await currentPicture(theirs)).width, { timeout: 15_000 }).toBe(300);
  await bob.context.close();
  await owner.context.close();
});

/** New in a folder shared with the person, with two panes open: held back (until `go`) as the document is being made there. */
async function newInTeam(browser: Browser, kind: 'Word' | 'Markdown') {
  const owner = await newPerson(browser, 'owner');
  await owner.page.goto('/?doc=welcome');
  await owner.app.ready();
  const folderId = crypto.randomUUID();
  expect((await owner.page.request.put(`/api/folders/${folderId}`, { data: { name: 'Team', parentId: null }, headers })).status()).toBe(201);
  const { page, app, email, context } = await newPerson(browser, 'editor');
  await page.goto('/?doc=welcome');
  await app.ready();
  expect((await owner.page.request.put(`/api/folders/${folderId}/shares`, { data: { email, role: 'editor' }, headers })).ok()).toBe(true);
  await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await clickPane(page, 0);

  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  let making = false;
  await page.route(/\/api\/documents\?.*owner=/, async (route) => {
    making = true;
    await held;
    await route.fallback();
  });
  await page.evaluate((k) => localStorage.setItem('golem.newKinds', JSON.stringify([k])), { Word: 'docx', Markdown: 'md' }[kind]);
  await app.menu('File', 'Open…');
  const dashboard = page.locator('.wm-dashboard');
  await dashboard.getByRole('button', { name: 'Open folder Team' }).click();
  await expect(dashboard.getByText('This folder is empty.')).toBeVisible();
  await dashboard.getByRole('button', { name: /^New/ }).first().click();
  await expect.poll(() => making, { timeout: 40_000 }).toBe(true);
  const listed = async () => ((await (await owner.page.request.get('/api/documents')).json()) as { id: string; folderId?: string | null }[]).find((d) => d.folderId === folderId)?.id;
  return { owner, page, app, context, go, listed };
}

for (const kind of ['Word', 'Markdown'] as const)
  test(`New ${kind} in a shared folder, with a click in another pane while it is made there: what is typed in it later reaches the account`, async ({ browser }) => {
    const { owner, page, app, context, go, listed } = await newInTeam(browser, kind);
    await clickPane(page, 1);
    go();
    await expect.poll(listed, { timeout: 20_000 }).toBeTruthy();
    const id = (await listed())!;
    await page.waitForTimeout(1500);
    await clickPane(page, 0);
    await app.type('Typed later');
    const account = async () => inner(await accountBytes(owner.page, id));
    await expect.poll(account, { timeout: 20_000 }).toContain('Typed later');
    // Opened again as itself.
    await page.reload();
    await app.ready();
    expect(new URL(page.url()).searchParams.get('doc')).toBe(`shared:${id}`);
    await expect.poll(() => app.text()).toContain('Typed later');
    await context.close();
    await owner.context.close();
  });

test('New in a shared folder, typed in and left while it is made there: what was typed reaches the account', async ({ browser }) => {
  const { owner, page, app, context, go, listed } = await newInTeam(browser, 'Word');
  await app.type('Typed early');
  await page.evaluate(() => window.golem.doc.open('welcome'));
  await expect(page.getByLabel('Document name')).toHaveValue(/Welcome/);
  go();
  await expect.poll(listed, { timeout: 20_000 }).toBeTruthy();
  const id = (await listed())!;
  await expect.poll(async () => inner(await accountBytes(owner.page, id)), { timeout: 20_000 }).toContain('Typed early');
  await context.close();
  await owner.context.close();
});
