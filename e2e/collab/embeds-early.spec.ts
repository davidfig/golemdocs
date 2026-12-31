// A note with embeds (`![[Secret]]`, `![[Map.png]]`) typed in before its room, or the account, was heard from: what was typed goes into what
// the others have, or is kept beside it, and never takes along what the note showed of a document that is encrypted since.

import type { Browser, BrowserContext, Page } from '@playwright/test';
import { App, expect, test } from '../fixtures';
import { buildPng } from '../files/helpers';
import { cloudDocs, roomOf, saveNewKey, signInAs, unzip, uploadDoc, type Person } from './helpers';
import { fileRow, openTimed, slowPerson, SlowNetwork } from './slowNetwork';

let slow: SlowNetwork;
let me: Person;
let contexts: BrowserContext[];
test.beforeEach(async ({ browser }) => {
  slow = await SlowNetwork.start();
  me = await slowPerson(browser, slow);
  contexts = [me.context];
});
test.afterEach(async () => {
  slow.fast();
  for (const context of contexts) await context.close();
  slow.close();
});

/** Another device of the same account, on a fast line. */
async function device(browser: Browser, doc: string): Promise<App> {
  const context = await browser.newContext();
  contexts.push(context);
  await signInAs(context, me.email);
  const app = new App(await context.newPage());
  await app.goto(`?doc=${doc}`);
  return app;
}

/** Everything in a stored file, as text. */
function insideOf(file: Buffer): string {
  if (file.subarray(0, 2).toString() !== 'PK') return file.toString('latin1');
  return Object.values(unzip(file)).map(insideOf).join('\n');
}
const inAccount = async (page: Page, id: string) => insideOf(Buffer.from(await (await page.request.get(`/api/documents/${id}`)).body()));

/** The account has `Hub.md` as it was saved with its embeds shown, and this browser a copy of it, with another note open. */
async function hubSaved(text: string, shown: string): Promise<{ hub: string; secret: string }> {
  const { page, app } = me;
  const secret = (await uploadDoc(page, 'Secret.md', Buffer.from('The combination is 1234.\n'))).id;
  await uploadDoc(page, 'Map.png', buildPng(40, 30));
  await uploadDoc(page, 'Elsewhere.md', Buffer.from('Another note.\n'));
  const hub = (await uploadDoc(page, 'Hub.md', Buffer.from(text))).id;
  await page.goto('/?doc=welcome');
  await app.ready();
  if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
  await openTimed(page, 'Elsewhere.md', 15_000);
  await openTimed(page, 'Hub.md', 15_000);
  await expect.poll(() => app.text()).toContain(shown);
  await app.press('ControlOrMeta+End');
  await app.type(' x');
  await expect.poll(() => inAccount(page, hub), { timeout: 30_000 }).toContain('Delta line. x');
  await page.waitForTimeout(2500); // its thumbnail and listing
  return { hub, secret };
}
async function encryptSecret(app: App, id: string): Promise<void> {
  const { page } = app;
  if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
  await page.locator('.wm-files-file', { hasText: 'Secret' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt…' }).click();
  await page.getByRole('dialog', { name: /Secret/ }).getByRole('button', { name: 'Encrypt', exact: true }).click();
  await saveNewKey(page);
  await expect.poll(async () => !!(await cloudDocs(page)).find((d) => d.id === id)?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
}
async function typeAt(app: App, place: 'first line' | 'end', text: string): Promise<void> {
  await app.focus();
  await app.press(place === 'end' ? 'ControlOrMeta+End' : 'ControlOrMeta+Home');
  if (place === 'first line') await app.press('End');
  await app.type(text);
}
const shared = async (page: Page) => ((await roomOf(page)) as { mode?: string } | null)?.mode ?? null;
const readable = async () => (await cloudDocs(me.page)).filter((d) => !d.name.startsWith('gde1.'));

const HUB = 'Alpha line.\n\nBravo line.\n\n![[Secret]]\n\nCharlie line.\n\nDelta line.\n';

for (const opened of [true, false]) {
  test(`edits made offline to a note that showed what is encrypted since are kept as a copy without it (${opened ? 'opened again' : 'sent by itself'})`, async ({ browser }) => {
    test.setTimeout(150_000);
    const { page, app } = me;
    const { hub, secret } = await hubSaved(HUB, '1234');
    await me.context.setOffline(true);
    await typeAt(app, 'first line', ' OLD');
    await page.waitForTimeout(3000); // saved here
    await fileRow(page, 'Elsewhere.md').click();
    await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Another');
    // Another device changes the same line, and a third encrypts what the note shows.
    const b = await device(browser, `cloud:${hub}`);
    await expect.poll(() => b.text(), { timeout: 20_000 }).toContain('1234');
    await typeAt(b, 'first line', ' THEIRS');
    const c = await device(browser, 'welcome');
    await encryptSecret(c, secret);
    await expect.poll(() => inAccount(c.page, hub), { timeout: 30_000 }).toContain('THEIRS');
    if (!opened) await b.goto('?doc=welcome');

    await me.context.setOffline(false);
    if (opened) await fileRow(page, 'Hub.md').click();
    await expect.poll(async () => (await readable()).map((d) => d.name).sort(), { timeout: 60_000 }).toEqual(['Elsewhere.md', 'Hub (conflicted copy).md', 'Hub.md', 'Map.png']);
    await page.waitForTimeout(3000);
    const copy = (await readable()).find((d) => d.name.includes('conflicted'))!;
    const text = await inAccount(page, copy.id);
    expect(text).toContain('Alpha line. OLD');
    expect(text).not.toContain('1234');
    expect(text).toContain('Secret');
    const versions = (await (await page.request.get(`/api/documents/${copy.id}/versions`)).json()) as { version: number }[];
    for (const { version } of versions) expect(insideOf(Buffer.from(await (await page.request.get(`/api/documents/${copy.id}/versions/${version}`)).body()))).not.toContain('1234');
  });
}

test('the account’s picture of a note that showed what is encrypted since goes with an edit made offline', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app } = me;
  const { hub, secret } = await hubSaved(HUB, '1234');
  const picture = async () => Buffer.from(await (await page.request.get(`/api/documents/${hub}/thumbnail`)).body());
  // The one with the text comes with a save after it was drawn.
  await app.type(' y');
  await expect.poll(() => inAccount(page, hub), { timeout: 30_000 }).toContain('Delta line. x y');
  await expect.poll(async () => (await picture()).length, { timeout: 30_000 }).toBeGreaterThan(500);
  await me.context.setOffline(true);
  await typeAt(app, 'first line', ' OLD');
  await page.waitForTimeout(4000); // saved here, and drawn
  await fileRow(page, 'Elsewhere.md').click();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Another');
  await encryptSecret(await device(browser, 'welcome'), secret);
  await page.waitForTimeout(6000);
  await me.context.setOffline(false);
  await expect.poll(() => inAccount(page, hub), { timeout: 60_000 }).toContain('Alpha line. OLD');
  expect(await inAccount(page, hub)).not.toContain('1234');
  await expect.poll(async () => (await picture()).length).toBeLessThan(100); // a blank page, until it is opened
  await fileRow(page, 'Hub.md').click();
  await expect.poll(async () => (await picture()).length, { timeout: 40_000 }).toBeGreaterThan(500);
  expect((await readable()).map((d) => d.name).sort()).toEqual(['Elsewhere.md', 'Hub.md', 'Map.png']);
});

/** Notes saved here a minute ago that the account hasn't got: one that is damaged, and one that is fine. */
async function unreadable(page: Page, kinds = ['damaged', 'fine']): Promise<void> {
  await page.evaluate(async (kinds) => {
    const load = (path: string) => import(path);
    const [wdoc, local, markdown] = await Promise.all([load('/src/formats/wdoc.ts'), load('/src/storage/local.ts'), load('/src/formats/markdown.ts')]);
    const person = await (await fetch('/api/me')).json();
    const owner = person.user?.id ?? person.id;
    for (const kind of kinds) {
      const good = await (await markdown.markdownToDocument(`Hello ${kind}\n`)).write();
      const bytes = await wdoc.writeWdoc({ manifest: { version: wdoc.WDOC_VERSION, lens: 'md', origin: 'md' }, document: kind === 'damaged' ? new Uint8Array(300).fill(7) : good, original: null, extensions: {} });
      const { now } = Date;
      Date.now = () => now() - 60_000;
      try {
        await local.saveSaved({ name: `Note ${kind}.md`, bytes, owner });
      } finally {
        Date.now = now;
      }
    }
  }, kinds);
  await page.reload();
  await me.app.ready();
}
const notesThere = async (page: Page) => (await cloudDocs(page)).map((d) => d.name).filter((name) => name.startsWith('Note ')).sort();

test('a note that can’t be read is said not to be saved in the account, in the file list, while something is encrypted', async () => {
  const { page, app } = me;
  const secret = (await uploadDoc(page, 'Secret.md', Buffer.from('The combination is 1234.\n'))).id;
  await page.goto('/?doc=welcome');
  await app.ready();
  await encryptSecret(app, secret);
  await unreadable(page);
  const row = (name: string) => page.locator('.wm-files-file', { hasText: name });
  await expect(row('Note damaged.md')).toHaveAttribute('aria-description', /couldn’t be saved to your account.*Note damaged/, { timeout: 40_000 });
  await expect(row('Note damaged.md').locator('.wm-files-unsent')).toBeVisible();
  await expect.poll(() => notesThere(page), { timeout: 20_000 }).toEqual(['Note fine.md']);
  await expect(row('Note fine.md').locator('.wm-files-unsent')).toHaveCount(0);
});

test('with nothing encrypted in the account, a note that can’t be read is sent as it is', async () => {
  const { page, app } = me;
  await page.goto('/?doc=welcome');
  await app.ready();
  await unreadable(page);
  await expect.poll(() => notesThere(page), { timeout: 40_000 }).toEqual(['Note damaged.md', 'Note fine.md']);
});

test('a note that is never got ready to be sent keeps no other waiting, and isn’t sent as it is', async () => {
  const { page, app } = me;
  const secret = (await uploadDoc(page, 'Secret.md', Buffer.from('The combination is 1234.\n'))).id;
  await page.goto('/?doc=welcome');
  await app.ready();
  await encryptSecret(app, secret);
  // The worker never hears of the first (it is as if it hung).
  await page.addInitScript(() => {
    const { postMessage } = Worker.prototype;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const message = args[0] as { type?: string; source?: { name?: string } } | null;
      if (message?.type === 'withheldCopy' && message.source?.name === 'Note damaged.md') return;
      return (postMessage as (...a: unknown[]) => void).apply(this, args);
    } as typeof postMessage;
  });
  await unreadable(page, ['fine', 'damaged']); // (the newest goes first)
  await expect.poll(() => notesThere(page), { timeout: 30_000 }).toEqual(['Note fine.md']);
  await page.waitForTimeout(8000);
  expect(await notesThere(page)).toEqual(['Note fine.md']);
});

/** Opens the note while its room can't be heard, types, and hears from the room with `THEIRS` typed at the end by another device. */
async function typedEarly(browser: Browser, hub: string, hears: string, between: () => Promise<void> = async () => {}): Promise<App> {
  const { page, app } = me;
  await openTimed(page, 'Elsewhere.md', 15_000);
  await page.waitForTimeout(1000);
  const b = await device(browser, `cloud:${hub}`);
  await expect.poll(() => b.text(), { timeout: 20_000 }).toContain('Charlie line.');
  await expect.poll(() => shared(b.page), { timeout: 20_000 }).toBe('solo');
  await between();
  slow.ws = 'stall';
  await typeAt(b, 'end', ' THEIRS');
  await fileRow(page, 'Hub.md').click();
  await expect.poll(() => app.text().catch(() => ''), { timeout: 20_000 }).toContain(hears);
  await typeAt(app, 'first line', ' MINE');
  await page.waitForTimeout(2500); // saved here
  slow.fast();
  await expect.poll(() => shared(page), { timeout: 30_000 }).toBe('shared');
  return b;
}

test('what is typed early in a note whose file still shows what is encrypted since is merged with what the others have', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app } = me;
  const { hub, secret } = await hubSaved(HUB, '1234');
  const b = await typedEarly(browser, hub, 'Charlie line.', async () => {
    await encryptSecret(await device(browser, 'welcome'), secret);
    await page.waitForTimeout(3200); // a listing just made isn't made again at once
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(2000);
  });
  for (const one of [app, b]) await expect.poll(() => one.text(), { timeout: 20_000 }).toMatch(/^Alpha line\. MINE\s+Bravo line\.\s+Secret\s+Charlie line\.\s+Delta line\. x THEIRS\s*$/);
  expect((await readable()).map((d) => d.name).sort()).toEqual(['Elsewhere.md', 'Hub.md', 'Map.png']);
});

for (const [where, line] of [['in a sentence', 'Bravo ![[Map.png]] line.'], ['alone on its line', '![[Map.png]]']] as const) {
  test(`what is typed early in a note with a picture ${where} is merged with what the others have`, async ({ browser }) => {
    test.setTimeout(150_000);
    const { app } = me;
    const { hub } = await hubSaved(HUB.replace('Bravo line.', line).replace('![[Secret]]\n\n', ''), 'Charlie');
    const b = await typedEarly(browser, hub, 'Charlie line.');
    for (const one of [app, b]) {
      await expect.poll(() => one.text(), { timeout: 20_000 }).toContain('Alpha line. MINE');
      expect(await one.text()).toContain('Delta line. x THEIRS');
    }
  });
}
