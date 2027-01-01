// Today's diary entry with an account: one entry a day whichever device asks, and none beside a locked one.

import type { Browser, BrowserContext, Page, Route } from '@playwright/test';
import { App, expect, test } from '../fixtures';
import { CLIENT_ORIGIN } from '../ports.ts';
import { cloudDocs, newPerson, saveNewKey, signInAs, signOutContext, uniqueEmail } from './helpers';

const headers = { origin: CLIENT_ORIGIN };
const setDiary = (page: Page): Promise<void> => page.evaluate(() => localStorage.setItem('golem.diary', JSON.stringify({ folder: 'Diary', file: 'YYYY-MM-DD.md' })));
const todayName = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });

test('an entry made on another device since this one last looked is opened, not made again', async ({ browser }) => {
  const a = await newPerson(browser, 'diary');
  await a.app.goto('?doc=welcome');
  const other = await browser.newContext();
  await signInAs(other, a.email);
  const b = new App(await other.newPage());
  await b.goto('?doc=welcome');
  await b.idle();
  const name = await todayName(a.page);
  await setDiary(a.page);
  await setDiary(b.page);

  await a.app.run('file.today');
  await expect(a.page).toHaveTitle(new RegExp(name));
  await a.app.idle();
  await a.page.keyboard.type('From the first');
  await expect.poll(async () => (await cloudDocs(a.page)).filter((d) => d.name === `${name}.md`).length, { timeout: 30_000 }).toBe(1);
  await expect(a.page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });

  await b.run('file.today');
  await expect(b.page).toHaveTitle(new RegExp(name));
  await expect.poll(() => b.text(), { timeout: 30_000 }).toBe('From the first');
  await b.page.waitForTimeout(3000);
  expect((await cloudDocs(a.page)).filter((d) => d.name.startsWith(name)).length).toBe(1);
  await a.context.close();
  await other.close();
});

test('offline, an entry in a folder already there is made here, and sent once back', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-offline');
  expect((await page.request.put(`/api/folders/${crypto.randomUUID()}`, { data: { name: 'Diary', parentId: null }, headers })).status()).toBe(201);
  await app.goto('?doc=welcome');
  await app.idle();
  await setDiary(page);
  const name = await todayName(page);
  await page.route('**/api/**', (route) => route.abort());
  await app.run('file.today');
  await expect(page).toHaveTitle(new RegExp(name));
  await app.idle();
  await page.keyboard.type('On a plane');
  await expect.poll(() => app.text()).toBe('On a plane');
  await page.unroute('**/api/**');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name), { timeout: 60_000 }).toEqual([`${name}.md`]);
  await context.close();
});

test('in a locked encrypted folder it asks for the key first, and a new entry there is encrypted', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await newPerson(browser, 'diary-locked');
  const folderId = crypto.randomUUID();
  expect((await page.request.put(`/api/folders/${folderId}`, { data: { name: 'Diary', parentId: null }, headers })).status()).toBe(201);
  expect((await page.request.post(`/api/documents?name=Old.md&folder=${folderId}`, { data: Buffer.from('old\n'), headers })).status()).toBe(201);
  await app.goto('?doc=welcome');
  await page.locator('.wm-files-folder', { hasText: 'Diary' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Diary”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const key = await saveNewKey(page);
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => d.name.startsWith('gde1.')).length, { timeout: 30_000 }).toBe(1);
  await setDiary(page);
  const name = await todayName(page);

  const unlock = page.getByRole('dialog', { name: 'Unlock Encrypted Documents' });
  for (const time of ['made', 'opened']) {
    await page.goto('/?doc=welcome');
    await app.ready();
    await app.idle();
    await app.run('file.today');
    await expect(unlock).toBeVisible();
    if (time === 'made') {
      // Given up, nothing is made.
      await page.keyboard.press('Escape');
      await expect(unlock).toHaveCount(0);
      expect((await cloudDocs(page)).length).toBe(1);
      await app.run('file.today');
    }
    await unlock.getByLabel('Encryption key').fill(key);
    await page.keyboard.press('Enter');
    await expect(page).toHaveTitle(new RegExp(name), { timeout: 30_000 });
    await app.idle();
    if (time === 'made') await page.keyboard.type('Secret');
    await expect.poll(() => app.text()).toBe('Secret');
    await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);
    await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  }
  expect((await cloudDocs(page)).every((d) => d.name.startsWith('gde1.'))).toBe(true);
  await context.close();
});

const SHORTCUT = process.platform === 'darwin' ? 'Control+Meta+J' : 'Alt+Shift+J';
/** The account's folder of an id, by its name. */
const cloudFolders = async (page: Page): Promise<{ id: string; name: string; parentId: string | null }[]> => (await (await page.request.get('/api/folders')).json()) as { id: string; name: string; parentId: string | null }[];
/** The list of the account's documents answers `ms` later (`null`: never). */
const slowList = (page: Page, ms: number | null): Promise<void> =>
  page.route(/\/api\/documents(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    if (ms === null) return;
    await new Promise((resolve) => setTimeout(resolve, ms));
    await route.continue().catch(() => undefined);
  });

test('offline, with its folder still to be made, the entry is made and filed once back', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-new-year');
  await app.goto('?doc=welcome');
  await app.idle();
  await page.evaluate(() => localStorage.setItem('golem.diary', JSON.stringify({ folder: 'Diary/YYYY', file: 'YYYY-MM-DD.md' })));
  const name = await todayName(page);
  await app.focus();
  await page.route('**/api/**', (route) => route.abort());
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Happy new year');
  await expect(page).toHaveTitle(new RegExp(name));
  await expect.poll(() => app.text()).toBe('Happy new year');
  // Pressed again, it is that one, though it isn't in its folder yet.
  await app.menu('File', 'New');
  await expect(page).not.toHaveTitle(new RegExp(name));
  await app.idle();
  await page.keyboard.press(SHORTCUT);
  await expect.poll(() => app.text()).toBe('Happy new year');
  await page.unroute('**/api/**');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect
    .poll(async () => {
      const [docs, folders] = await Promise.all([cloudDocs(page), cloudFolders(page)]);
      const path = (id: string | null | undefined): string => {
        const f = folders.find((x) => x.id === id);
        return f ? `${path(f.parentId)}${f.name}/` : '';
      };
      return docs.filter((d) => d.name.startsWith(name)).map((d) => path((d as { folderId?: string | null }).folderId) + d.name);
    }, { timeout: 60_000 })
    .toEqual([`Diary/${name.slice(0, 4)}/${name}.md`]);
  await context.close();
});

test('with an account that never answers, the entry is made in seconds, with what was typed', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-hanging');
  await app.goto('?doc=welcome');
  await app.idle();
  await setDiary(page);
  const name = await todayName(page);
  await app.focus();
  await page.route('**/api/**', () => undefined);
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Still here');
  await expect(page).toHaveTitle(new RegExp(name), { timeout: 10_000 });
  await expect.poll(() => app.text()).toBe('Still here');
  await context.close();
});

test('another pane clicked while the entry is looked for keeps its document and the keyboard; the words typed before go in the entry', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-panes');
  await app.goto('?doc=welcome');
  await app.idle();
  await setDiary(page);
  const name = await todayName(page);
  await app.menu('File', 'New');
  await app.idle();
  const first = (await page.evaluate(() => window.golem.panes.active()))!;
  const other = (await page.evaluate((id) => window.golem.panes.split(id), first))!;
  await app.idle();
  const click = async (id: string): Promise<void> => {
    const { x, y, width, height } = await page.evaluate((pane) => window.golem.panes.list().find((p) => p.id === pane)!.rect!, id);
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect.poll(() => page.evaluate(() => window.golem.panes.active())).toBe(id);
  };
  await click(other);
  await app.menu('File', 'New');
  await app.idle();
  await click(first);
  await page.waitForTimeout(2500);
  await slowList(page, 1500);
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Entry');
  await click(other);
  await page.keyboard.type('mine');
  const titles = () => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document').map((p) => p.title));
  await expect.poll(async () => (await titles())[0], { timeout: 10_000 }).toContain(name);
  await page.keyboard.type(' still');
  await expect.poll(() => page.evaluate(() => window.golem.panes.active())).toBe(other);
  await expect.poll(() => app.text()).toBe('mine still');
  await click(first);
  await expect.poll(() => app.text()).toBe('Entry');
  await context.close();
});

test('pressed twice, then something else opened: it stays', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-leave');
  await app.goto('?doc=welcome');
  await app.idle();
  await setDiary(page);
  await app.focus();
  await page.waitForTimeout(2500);
  await slowList(page, 1500);
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Lost?');
  await page.evaluate(() => void window.golem.doc.open('fonts'));
  // What was typed for the entry that isn't made now is offered.
  await expect(page.getByRole('dialog', { name: 'What You Typed' }).getByRole('textbox')).toHaveValue('Lost?');
  await expect(page.getByRole('dialog', { name: 'What You Typed' }).getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(4000);
  await expect(page).toHaveTitle(/^Fonts/);
  await context.close();
});

test('a new computer waits a moment for the setting instead of asking', async ({ browser }) => {
  const a = await newPerson(browser, 'diary-settings');
  await a.app.goto('?doc=welcome');
  await a.app.idle();
  expect((await a.page.request.put('/api/preferences', { data: { profile: 'desktop', prefs: { 'golem.diary': JSON.stringify({ folder: 'Journal', file: 'YYYY-MM-DD.md' }) } }, headers })).ok()).toBe(true);
  for (const phone of [false, true]) {
    const other = await browser.newContext(phone ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : {});
    await signInAs(other, a.email);
    const b = new App(await other.newPage());
    await b.page.route('**/api/preferences**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.continue().catch(() => undefined);
    });
    await b.page.goto('/?doc=welcome');
    await b.ready();
    await b.page.evaluate(() => void window.golem.commands.run('file.today'));
    await expect(b.page).toHaveTitle(new RegExp(await todayName(b.page)), { timeout: 15_000 });
    await expect(b.page.getByRole('dialog', { name: 'Diary' })).toHaveCount(0);
    await other.close();
  }
  await expect.poll(async () => (await cloudFolders(a.page)).map((f) => f.name)).toEqual(['Journal']);
  await a.context.close();
});

test('with the sign-in run out, an entry made outside the account says so, and keeps what was typed', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-lapsed');
  await app.goto('?doc=welcome');
  await app.idle();
  await context.clearCookies({ name: 'session' });
  await signOutContext(context);
  await app.goto('?doc=welcome');
  await app.idle();
  await setDiary(page);
  await app.focus();
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Dear diary');
  await expect(page.locator('.wm-toast', { hasText: 'outside your account' })).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(await todayName(page)));
  await expect.poll(() => app.text()).toBe('Dear diary');
  await context.close();
});

test('New asked for while the entry is looked for: what was typed for the entry is offered, not put in the new document', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-then-new');
  await app.goto('?doc=welcome');
  await app.idle();
  await setDiary(page);
  await app.focus();
  await page.waitForTimeout(2500);
  await slowList(page, 1500);
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('For the diary');
  await app.run('file.new');
  await expect(page.getByRole('dialog', { name: 'What You Typed' }).getByRole('textbox')).toHaveValue('For the diary');
  await expect(page.getByRole('dialog', { name: 'What You Typed' }).getByRole('textbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await app.idle();
  expect((await app.text()).trim()).toBe('');
  await context.close();
});

test('opened with an account that never answers, a second press finds the entry made in the nearest folder', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-hung');
  await app.goto('?doc=welcome');
  await app.idle();
  await page.evaluate(() => localStorage.setItem('golem.diary', JSON.stringify({ folder: 'Diary/YYYY', file: 'YYYY-MM-DD.md' })));
  await page.route('**/api/**', () => undefined);
  await app.goto('?doc=welcome');
  await app.focus();
  const name = await todayName(page);
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Once');
  await expect(page).toHaveTitle(new RegExp(name), { timeout: 15_000 });
  await expect.poll(() => app.text()).toBe('Once');
  await expect(page.locator('.wm-toast', { hasText: 'couldn’t be made in your account yet' })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(3000); // kept here
  await app.goto('?doc=welcome');
  await app.focus();
  await page.keyboard.press(SHORTCUT);
  await expect(page).toHaveTitle(new RegExp(name), { timeout: 15_000 });
  await expect.poll(() => app.text()).toBe('Once');
  await context.close();
});

test('a folder the account refuses while online isn’t put down to being offline, and the entry goes in it once it can', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-refused');
  await app.goto('?doc=welcome');
  await page.evaluate(() => localStorage.setItem('golem.diary', JSON.stringify({ folder: 'Diary/YYYY', file: 'YYYY-MM-DD.md' })));
  const refuse = (route: Route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 403, json: { error: 'bad origin' } }) : route.fallback());
  await page.route('**/api/folders', refuse);
  await app.goto('?doc=welcome');
  await app.focus();
  await page.keyboard.press(SHORTCUT);
  const notice = page.locator('.wm-toast', { hasText: 'couldn’t be made in your account yet' });
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice).not.toContainText('online');
  await page.unroute('**/api/folders', refuse);
  await expect.poll(async () => ((await (await page.request.get('/api/documents')).json()) as unknown[]).length, { timeout: 15_000 }).toBe(1);
  await app.goto('?doc=welcome');
  await expect.poll(async () => ((await (await page.request.get('/api/documents')).json()) as { folderId: string | null }[])[0]!.folderId, { timeout: 15_000 }).not.toBeNull();
  await context.close();
});

test('an entry that is damaged ends the wait, and the words are offered', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-damaged');
  const folderId = crypto.randomUUID();
  await page.request.put(`/api/folders/${folderId}`, { data: { name: 'Diary', parentId: null }, headers });
  await app.goto('?doc=welcome');
  const name = await todayName(page);
  expect((await page.request.post(`/api/documents?name=${name}.pptx&folder=${folderId}`, { data: Buffer.from('PK\u0003\u0004 not a deck'), headers })).status()).toBe(201);
  await app.goto('?doc=welcome');
  await app.idle();
  await page.evaluate(() => localStorage.setItem('golem.diary', JSON.stringify({ folder: 'Diary', file: 'YYYY-MM-DD.pptx' })));
  await app.focus();
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Noon');
  await expect(page.getByRole('dialog', { name: 'What You Typed' }).getByRole('textbox')).toHaveValue('Noon', { timeout: 15_000 });
  await context.close();
});

test('while a newer version of the entry is on its way, it says the words are waiting; they go in after it', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'diary-newer');
  await app.goto('?doc=welcome');
  await app.idle();
  await setDiary(page);
  const name = await todayName(page);
  await app.run('file.today');
  await expect(page).toHaveTitle(new RegExp(name));
  await app.idle();
  await page.keyboard.type('Morning');
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => d.name === `${name}.md`).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await app.goto('?doc=welcome');
  await app.idle();
  const doc = (await cloudDocs(page)).find((d) => d.name === `${name}.md`)!;
  let letGo = (): void => undefined;
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route(`**/api/documents/${doc.id}**`, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  expect((await page.request.put(`/api/documents/${doc.id}?base=${doc.updatedAt}`, { data: Buffer.from('Morning\n\nFrom the phone\n'), headers })).status()).toBe(200);
  await page.waitForTimeout(3200);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(1500);
  await app.focus();
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Noon');
  await expect(page.locator('.wm-loading:visible')).toContainText('What you typed is waiting');
  // Typing on as it arrives, faster than anyone does: not a letter is lost between the words being held and the entry taking them.
  const typed = page.evaluate(async () => {
    const done = performance.now() + 4000;
    let text = '';
    for (let i = 0; performance.now() < done; i++) {
      const data = String(i % 10);
      const at = document.activeElement!;
      at.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data }));
      text += data;
      await new Promise((resolve) => setTimeout(resolve));
    }
    return text;
  });
  letGo();
  const on = await typed;
  await expect.poll(() => app.text(), { timeout: 15_000 }).toBe(`Morning\nFrom the phone\nNoon${on}`);
  await expect(page.locator('.wm-loading:visible')).toHaveCount(0);
  await context.close();
});

/** The entries of the day in the library here. */
const listed = (page: Page, name: string): Promise<number> =>
  page.evaluate((day) => (window as unknown as { library: { entries: { name: string }[] } }).library.entries.filter((e) => e.name.startsWith(day)).length, name);

for (const [what, lapsed] of [['whose sign-in has run out', true], ['without sync', false]] as const)
  test(`pressed before it is known who is signed in, for an account ${what}: the entry is listed, and a second press opens it`, async ({ browser }) => {
    const { page, app, context } = await newPerson(browser, 'diary-early');
    expect((await page.request.put(`/api/folders/${crypto.randomUUID()}`, { data: { name: 'Diary', parentId: null }, headers })).status()).toBe(201);
    await app.goto('?doc=welcome');
    await app.idle();
    await setDiary(page);
    const name = await todayName(page);
    if (lapsed) {
      await context.clearCookies({ name: 'session' });
      await signOutContext(context);
    } else await page.route('**/api/subscription', (route) => route.fulfill({ json: { active: false, sync: false, status: null, currentPeriodEnd: null, canceled: false } }));
    let answer = (): void => undefined;
    const known = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/api/auth/me', async (route) => {
      await known;
      await route.continue().catch(() => undefined);
    });
    await app.goto('?doc=welcome');
    await app.focus();
    await page.keyboard.press(SHORTCUT);
    await page.keyboard.type('Once');
    await expect(page).toHaveTitle(new RegExp(name), { timeout: 15_000 });
    await expect.poll(() => app.text()).toBe('Once');
    await page.waitForTimeout(2000);
    answer();
    if (lapsed) await expect(page.locator('.wm-toast', { hasText: 'outside your account' })).toBeVisible();
    await expect.poll(() => listed(page, name)).toBe(1);
    if (!lapsed) await expect(page.locator('.wm-toast', { hasText: 'outside your account' })).toHaveCount(0);
    await page.waitForTimeout(2500);
    await app.goto('?doc=welcome');
    await app.idle();
    expect(await listed(page, name)).toBe(1);
    await app.focus();
    await page.keyboard.press(SHORTCUT);
    await expect(page).toHaveTitle(new RegExp(name));
    await expect.poll(() => app.text()).toBe('Once');
    expect(await listed(page, name)).toBe(1);
    await context.close();
  });

/** A person's entry, made while the server doesn't say who is signed in, and its page closed before it does. */
async function leftEarly(browser: Browser): Promise<{ context: BrowserContext; email: string; name: string }> {
  const { page, app, context, email } = await newPerson(browser, 'diary-left');
  expect((await page.request.put(`/api/folders/${crypto.randomUUID()}`, { data: { name: 'Diary', parentId: null }, headers })).status()).toBe(201);
  await app.goto('?doc=welcome');
  await app.idle();
  await setDiary(page);
  const name = await todayName(page);
  await page.route('**/api/auth/me', () => undefined);
  await app.goto('?doc=welcome');
  await app.focus();
  await page.keyboard.press(SHORTCUT);
  await page.keyboard.type('Private');
  await expect(page).toHaveTitle(new RegExp(name), { timeout: 15_000 });
  await expect.poll(() => app.text()).toBe('Private');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('golem.diary.early'))).toContain(name);
  await page.waitForTimeout(2000);
  await page.close();
  return { context, email, name };
}

/** The page opened anew, once it knows who is signed in and has gone through what it keeps. */
async function openedAnew(context: BrowserContext, noSync = false): Promise<App> {
  const page = await context.newPage();
  if (noSync) await page.route('**/api/subscription', (route) => route.fulfill({ json: { active: false, sync: false, status: null, currentPeriodEnd: null, canceled: false } }));
  const app = new App(page);
  await app.goto('?doc=welcome');
  await app.idle();
  await page.waitForTimeout(2500);
  return app;
}

test('an entry left by a page closed before it was known who is signed in stays its account’s: not shown to a guest or to someone else', async ({ browser }) => {
  test.setTimeout(120_000);
  const { context, email, name } = await leftEarly(browser);
  await context.clearCookies({ name: 'session' });
  await signOutContext(context);
  const guest = await openedAnew(context);
  expect(await listed(guest.page, name)).toBe(0);
  await guest.page.close();

  await signInAs(context, uniqueEmail('diary-other'));
  const other = await openedAnew(context);
  expect(await listed(other.page, name)).toBe(0);
  expect(await cloudDocs(other.page)).toEqual([]);
  await other.page.close();

  await signInAs(context, email);
  const back = await openedAnew(context);
  await expect.poll(() => listed(back.page, name)).toBe(1);
  await back.focus();
  await back.page.keyboard.press(SHORTCUT);
  await expect(back.page).toHaveTitle(new RegExp(name));
  await expect.poll(() => back.text()).toBe('Private');
  await expect.poll(() => back.page.evaluate(() => localStorage.getItem('golem.diary.early'))).toBeNull();
  await context.close();
});

test('an entry left that way by an account without sync is there the next time', async ({ browser }) => {
  const { context, name } = await leftEarly(browser);
  const app = await openedAnew(context, true);
  await expect.poll(() => listed(app.page, name)).toBe(1);
  await app.focus();
  await app.page.keyboard.press(SHORTCUT);
  await expect(app.page).toHaveTitle(new RegExp(name));
  await expect.poll(() => app.text()).toBe('Private');
  expect(await listed(app.page, name)).toBe(1);
  await context.close();
});
