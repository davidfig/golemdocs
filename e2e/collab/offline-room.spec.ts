// What was typed offline is never lost to someone else who has the document open as it comes back (docs/architecture/collaboration.md, "Giving
// the room the document"): not when it reaches the account before the document is opened again, nor while the room is being handed what they have.
// The order things reach the account in is what matters, so the requests are held (`SlowNetwork.hold`) rather than waited for.

import type { Browser, BrowserContext, Page } from '@playwright/test';
import { App, expect, test } from '../fixtures';
import { accountBytes, cloudDocs, roomOf, shareWith, unzip, uploadDoc, type Person } from './helpers';
import { clickPane, panes } from '../panes/helpers';
import { fileRow, openTimed, slowPerson, SlowNetwork } from './slowNetwork';

let slow: SlowNetwork;
let far: SlowNetwork;
let me: Person;
let contexts: BrowserContext[];
test.beforeEach(async ({ browser }) => {
  [slow, far] = await Promise.all([SlowNetwork.start(), SlowNetwork.start()]);
  me = await slowPerson(browser, slow);
  contexts = [me.context];
});
test.afterEach(async () => {
  slow.fast();
  far.fast();
  for (const context of contexts) await context.close();
  slow.close();
  far.close();
});

const mode = async (page: Page) => ((await roomOf(page)) as { mode?: string } | null)?.mode ?? null;
const isSave = (id: string) => (request: string) => request.startsWith(`PUT /api/documents/${id}`) && !request.includes('/thumbnail') && !request.includes('/index');
const saves = (network: SlowNetwork, id: string) => network.asked.filter(isSave(id));

/** The text the account has of a document, or a text file. */
function textOf(file: Buffer): string {
  if (file.subarray(0, 2).toString() !== 'PK') return file.toString('utf8');
  const parts = unzip(file);
  if (parts['document.docx']) return textOf(parts['document.docx']);
  if (!parts['word/document.xml']) return Object.entries(parts).filter(([name]) => name.startsWith('originals/')).map(([, bytes]) => bytes.toString('utf8')).join('\n');
  return [...parts['word/document.xml'].toString('utf8').matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)].map((p) => [...p[0].matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map((x) => x[1]).join('')).join('\n');
}
const inAccount = async (id: string) => textOf(await accountBytes(me.page, id));
const names = async () => (await cloudDocs(me.page)).map((d) => d.name).sort();
const count = (text: string, what: string) => text.split(what).length - 1;

async function typeAt(app: App, place: 'first line' | 'end', text: string): Promise<void> {
  await app.focus();
  await app.press(place === 'end' ? 'ControlOrMeta+End' : 'ControlOrMeta+Home');
  if (place === 'first line') await app.press('End');
  await app.type(text);
}
const textIn = (app: App) => app.text().catch(() => '');

/** Someone in the document alone, with ` THEIRS` typed at its end and no save of it getting to the account until `far` is let go. */
async function someoneElse(browser: Browser, id: string, as: 'device' | 'person', place: 'first line' | 'end' = 'end'): Promise<App> {
  const other = await slowPerson(browser, far, as === 'device' ? me.email : undefined);
  contexts.push(other.context);
  if (as === 'person') await shareWith(me.page, id, other.email, 'editor');
  await other.app.goto(`?doc=${as === 'device' ? 'cloud' : 'shared'}:${id}`);
  await expect.poll(() => textIn(other.app), { timeout: 20_000 }).toContain('Second line.');
  // (A connection that was lost here without a word is waited for first, and then for whether it comes back.)
  await expect.poll(() => mode(other.page), { timeout: 60_000 }).toBe('solo');
  far.hold = isSave(id);
  await typeAt(other.app, place, ' THEIRS');
  return other.app;
}

/** The document, opened here before, with ` OLD` typed in its first line offline, and another one open (unless it `stays` open). `unheard`: its room never hears that the connection was lost. */
async function typedOffline(name: string, stays = false, unheard = false): Promise<string> {
  const { page, app } = me;
  await uploadDoc(page, 'Elsewhere.md', Buffer.from('Another note.\n'));
  const { id } = await uploadDoc(page, name, Buffer.from('First line.\n\nSecond line.'));
  await page.goto('/?doc=welcome');
  await app.ready();
  if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
  await openTimed(page, 'Elsewhere.md', 15_000); // (a copy of it, to go to offline)
  await openTimed(page, name, 15_000);
  // Saved once as the app saves it.
  await typeAt(app, 'end', ' x');
  await expect.poll(() => inAccount(id), { timeout: 30_000 }).toContain('Second line. x');
  await page.waitForTimeout(2500); // its thumbnail and listing
  await me.context.setOffline(true);
  await typeAt(app, 'first line', ' OLD');
  if (stays) slow.cut();
  await page.waitForTimeout(3000); // saved here
  if (!stays) {
    await fileRow(page, 'Elsewhere.md').click();
    await expect.poll(() => textIn(app), { timeout: 20_000 }).toContain('Another');
    if (!unheard) slow.cut();
  }
  slow.asked = [];
  return id;
}

/** Both have both changes, once, and so has the account, also after a reload; nothing was made of it. */
async function bothKept(id: string, name: string, other: App): Promise<void> {
  const { page, app } = me;
  for (const one of [app, other]) {
    await expect.poll(() => textIn(one), { timeout: 40_000, message: 'what is on screen' }).toMatch(/First line\. OLD[\s\S]*Second line\. x THEIRS/);
  }
  await expect.poll(() => inAccount(id), { timeout: 40_000, message: 'what the account has' }).toMatch(/First line\. OLD[\s\S]*Second line\. x THEIRS/);
  await page.waitForTimeout(6000); // the room has saved again, and nothing more comes
  await page.reload();
  await app.ready();
  await expect.poll(() => textIn(app), { timeout: 20_000 }).toMatch(/First line\. OLD[\s\S]*Second line\. x THEIRS/);
  for (const text of [await textIn(app), await textIn(other), await inAccount(id)]) {
    expect(count(text, 'OLD')).toBe(1);
    expect(count(text, 'THEIRS')).toBe(1);
  }
  expect(await names()).toEqual(['Elsewhere.md', name].sort());
}

/** A text file is never merged: what others have typed stays, and what was typed offline is kept beside it, in a copy or (`where`) the account's history. */
async function keptBeside(id: string, name: string, other: App, where: 'copy' | 'history'): Promise<void> {
  const { page, app } = me;
  const copy = name.replace('.', ' (conflicted copy).');
  await expect.poll(names, { timeout: 40_000 }).toEqual(['Elsewhere.md', name, ...(where === 'copy' ? [copy] : [])].sort());
  for (const one of [app, other]) await expect.poll(() => textIn(one), { timeout: 40_000 }).toBe('First line.\n\nSecond line. x THEIRS');
  await expect.poll(() => inAccount(id), { timeout: 40_000 }).toBe('First line.\n\nSecond line. x THEIRS');
  if (where === 'copy') return void expect(await inAccount((await cloudDocs(page)).find((d) => d.name === copy)!.id)).toBe('First line. OLD\n\nSecond line. x');
  const versions = (await (await page.request.get(`/api/documents/${id}/versions`)).json()) as { version: number; name: string | null }[];
  const kept = versions.find((v) => v.name === 'Replaced by a newer version')!;
  expect(textOf(Buffer.from(await (await page.request.get(`/api/documents/${id}/versions/${kept.version}`)).body()))).toBe('First line. OLD\n\nSecond line. x');
}

for (const as of ['device', 'person'] as const)
  for (const name of ['Note.md', 'Note.txt']) {
    test(`typed offline and sent before ${name} is opened again: kept with what ${as === 'device' ? 'another device' : 'someone else'} has typed`, async ({ browser }) => {
      test.setTimeout(240_000);
      const { page } = me;
      const id = await typedOffline(name, false, true);
      const other = await someoneElse(browser, id, as);
      // It is in the account before the document is opened here, while they are still alone in it, with a save of their own on its way.
      await me.context.setOffline(false);
      await expect.poll(() => inAccount(id), { timeout: 40_000 }).toContain('OLD');
      await expect.poll(() => saves(far, id).length, { timeout: 20_000 }).toBeGreaterThan(0);
      await fileRow(page, name).click();
      await expect.poll(async () => (await roomOf(other.page))?.people.length, { timeout: 20_000 }).toBe(2);
      far.fast();
      await (name.endsWith('.txt') ? keptBeside(id, name, other, as === 'device' ? 'copy' : 'history') : bothKept(id, name, other));
    });

    test(`typed offline and sent while ${name} is opened again: kept with what ${as === 'device' ? 'another device' : 'someone else'} has typed`, async ({ browser }) => {
      test.setTimeout(240_000);
      const { page } = me;
      const id = await typedOffline(name);
      const other = await someoneElse(browser, id, as);
      // The room asks them for the document first; what was typed here gets to the account before they answer.
      slow.hold = isSave(id);
      await me.context.setOffline(false);
      await expect.poll(() => saves(slow, id).length, { timeout: 40_000 }).toBeGreaterThan(0);
      await fileRow(page, name).click();
      await expect.poll(async () => (await roomOf(other.page))?.people.length, { timeout: 20_000 }).toBe(2);
      await expect.poll(() => saves(far, id).length, { timeout: 20_000 }).toBeGreaterThan(0);
      slow.fast();
      await page.waitForTimeout(1500);
      far.fast();
      await (name.endsWith('.txt') ? keptBeside(id, name, other, 'copy') : bothKept(id, name, other));
    });
  }

/** The versions the account keeps of a document, as text, that were replaced by another. */
async function replaced(id: string): Promise<string[]> {
  const { request } = me.page;
  const versions = (await (await request.get(`/api/documents/${id}/versions`)).json()) as { version: number; name: string | null }[];
  const out: string[] = [];
  for (const { version } of versions.filter((v) => v.name === 'Replaced by a newer version')) out.push(textOf(Buffer.from(await (await request.get(`/api/documents/${id}/versions/${version}`)).body())));
  return out;
}

for (const name of ['Note.md', 'Note.txt'])
  test(`typed offline in ${name} and sent, then saved by someone it is shared with, alone in it: both are kept`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { page } = me;
    const id = await typedOffline(name);
    const other = await someoneElse(browser, id, 'person');
    await expect.poll(() => saves(far, id).length, { timeout: 20_000 }).toBeGreaterThan(0); // held on its way
    await me.context.setOffline(false);
    await expect.poll(() => inAccount(id), { timeout: 40_000 }).toContain('OLD');
    far.fast();
    await expect.poll(() => inAccount(id), { timeout: 40_000 }).toContain('THEIRS');
    if (name.endsWith('.md')) await expect.poll(() => inAccount(id), { timeout: 40_000 }).toContain('OLD');
    await fileRow(page, name).click();
    if (name.endsWith('.md')) await bothKept(id, name, other);
    else await keptBeside(id, name, other, 'history');
  });

for (const as of ['device', 'person'] as const) {
  test(`typed offline in the line ${as === 'device' ? 'another device' : 'someone else'} is typing in: theirs stays, and what was typed offline is kept and told of`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { page, app } = me;
    const id = await typedOffline('Note.md');
    const other = await someoneElse(browser, id, as, 'first line');
    const told = other.page.getByText(as === 'device' ? /“Note\.md” was also changed somewhere else, so these changes were saved as “Note \(conflicted copy\)\.md”/ : /“Note\.md” was also changed somewhere else, in the same place\. That version is kept in its Version History/).first();
    const heard = told.waitFor({ state: 'attached', timeout: 60_000 });
    await me.context.setOffline(false);
    await expect.poll(() => inAccount(id), { timeout: 40_000 }).toContain('OLD');
    await fileRow(page, 'Note.md').click();
    await expect.poll(async () => (await roomOf(other.page))?.people.length, { timeout: 20_000 }).toBe(2);
    far.fast();
    await heard;
    for (const one of [app, other]) await expect.poll(() => textIn(one), { timeout: 40_000 }).toMatch(/^First line\. THEIRS\s+Second line\. x\s*$/);
    await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(/^First line\. THEIRS\s+Second line\. x\s*$/);
    if (as === 'person') {
      expect(await names()).toEqual(['Elsewhere.md', 'Note.md']);
      expect((await replaced(id)).join()).toContain('First line. OLD');
      return;
    }
    await expect.poll(names, { timeout: 40_000 }).toEqual(['Elsewhere.md', 'Note (conflicted copy).md', 'Note.md']);
    expect(await inAccount((await cloudDocs(page)).find((d) => d.name.includes('conflicted'))!.id)).toContain('First line. OLD');
  });
}

for (const name of ['Note.md', 'Note.txt'])
  test(`typed offline in ${name}, refused as it was changed in the same place, and opened again before that is seen to: kept once, not twice`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { page, app } = me;
    const id = await typedOffline(name);
    const other = await someoneElse(browser, id, 'device', 'first line');
    far.fast();
    await expect.poll(() => inAccount(id), { timeout: 40_000 }).toContain('THEIRS');
    // The account says it has a newer version; what that is doesn't come until the document is open here, with them in it.
    slow.asked = [];
    const compared = (): boolean => slow.asked.slice(slow.asked.findIndex(isSave(id)) + 1).includes(`GET /api/documents/${id}`);
    slow.hold = (request) => request === `GET /api/documents/${id}` && saves(slow, id).length > 0;
    await me.context.setOffline(false);
    await expect.poll(() => saves(slow, id).length > 0 && compared(), { timeout: 40_000 }).toBe(true);
    await fileRow(page, name).click();
    await expect.poll(() => mode(page), { timeout: 20_000 }).toBe('shared');
    slow.fast();
    const both = ['Elsewhere.md', name, name.replace('.', ' (conflicted copy).')].sort();
    await expect.poll(names, { timeout: 40_000 }).toEqual(both);
    await page.waitForTimeout(8000); // no other one comes
    expect(await names()).toEqual(both);
    for (const one of [app, other]) expect(await textIn(one)).toMatch(/^First line\. THEIRS\s+Second line\. x\s*$/);
    expect(await inAccount(id)).toMatch(/^First line\. THEIRS\s+Second line\. x\s*$/);
    expect(await inAccount((await cloudDocs(page)).find((d) => d.name.includes('conflicted'))!.id)).toContain('First line. OLD');
    // Alone in it again, the copy here is the room's, not one with the old changes to send.
    await other.goto('?doc=welcome');
    await expect.poll(() => mode(page), { timeout: 60_000 }).toBe('solo');
    await page.waitForTimeout(6000);
    expect(await inAccount(id)).toMatch(/^First line\. THEIRS\s+Second line\. x\s*$/);
    expect(await names()).toEqual(both);
  });

test('typed offline in a document that stays open, its room lost: kept with what another device has typed, once they are in the room again', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page } = me;
  const id = await typedOffline('Note.md', true);
  await expect.poll(() => mode(page), { timeout: 60_000 }).not.toBe('solo');
  const other = await someoneElse(browser, id, 'device');
  await me.context.setOffline(false);
  await expect.poll(async () => (await roomOf(other.page))?.people.length, { timeout: 60_000 }).toBe(2);
  far.fast();
  await bothKept(id, 'Note.md', other);
});

test('typed offline, and sent only once two others are in the document and its room has saved: kept with what they have typed', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page } = me;
  const id = await typedOffline('Note.md');
  const other = await someoneElse(browser, id, 'device');
  far.fast();
  const third = await slowPerson(browser, far, me.email);
  contexts.push(third.context);
  await third.app.goto(`?doc=cloud:${id}`);
  await expect.poll(() => mode(other.page), { timeout: 30_000 }).toBe('shared');
  await typeAt(third.app, 'end', '!');
  await expect.poll(() => inAccount(id), { timeout: 40_000 }).toContain('THEIRS!');
  await me.context.setOffline(false);
  await expect.poll(() => saves(slow, id).length, { timeout: 40_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000); // refused: the room saves it
  await fileRow(page, 'Note.md').click();
  await bothKept(id, 'Note.md', other);
});

test('typed offline in one tab, with the document open alone in another: kept with what another device types there', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, app } = me;
  await uploadDoc(page, 'Elsewhere.md', Buffer.from('Another note.'));
  const { id } = await uploadDoc(page, 'Note.md', Buffer.from('First line.\n\nSecond line. x'));
  await page.goto('/?doc=welcome');
  await app.ready();
  if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
  await openTimed(page, 'Note.md', 15_000);
  await openTimed(page, 'Elsewhere.md', 15_000);
  const tab = new App(await me.context.newPage());
  await tab.goto(`?doc=cloud:${id}`);
  await expect.poll(() => mode(tab.page), { timeout: 20_000 }).toBe('solo');
  await tab.page.waitForTimeout(2500);
  // The line is gone for less than it takes to give up on a room.
  await me.context.setOffline(true);
  await page.bringToFront();
  await fileRow(page, 'Note.md').click();
  await expect.poll(() => textIn(app), { timeout: 10_000 }).toContain('Second line.');
  await typeAt(app, 'first line', ' OLD');
  await page.waitForTimeout(1500);
  await fileRow(page, 'Elsewhere.md').click();
  await expect.poll(() => textIn(app), { timeout: 10_000 }).toContain('Another');
  // The other tab hears of the save only once this one has noted it in the copy they share.
  slow.line = 1500;
  await me.context.setOffline(false);
  await expect.poll(() => inAccount(id), { timeout: 40_000 }).toContain('OLD');
  await page.waitForTimeout(4000);
  slow.line = 0;
  const other = await slowPerson(browser, far, me.email);
  contexts.push(other.context);
  await other.app.goto(`?doc=cloud:${id}`);
  await expect.poll(() => mode(other.page), { timeout: 30_000 }).toBe('shared');
  await typeAt(other.app, 'end', ' THEIRS');
  for (const one of [tab, other.app]) await expect.poll(() => textIn(one), { timeout: 30_000 }).toMatch(/^First line\. OLD\s+Second line\. x THEIRS\s*$/);
  await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(/^First line\. OLD\s+Second line\. x THEIRS\s*$/);
  expect(await names()).toEqual(['Elsewhere.md', 'Note.md']);
});

// A handover that takes long. The others wait 15 s for the document, or up to 30 while its save is on its way; then they go on from what the
// account has, and whoever was to hand it over joins them with what was typed there (docs/architecture/collaboration.md).

/** Typed offline here and sent; then opened, with someone alone in it who has typed too and is asked to hand it over over a connection that is as `slowed`. */
async function slowHandover(browser: Browser, as: 'device' | 'person', slowed: () => void): Promise<{ id: string; other: App }> {
  const id = await typedOffline('Note.md');
  const other = await someoneElse(browser, id, as);
  await me.context.setOffline(false);
  await expect.poll(() => inAccount(id), { timeout: 40_000 }).toContain('OLD');
  await expect.poll(() => saves(far, id).length, { timeout: 20_000 }).toBeGreaterThan(0);
  slowed();
  await fileRow(me.page, 'Note.md').click();
  await expect.poll(async () => (await roomOf(other.page))?.people.length, { timeout: 20_000 }).toBe(2);
  return { id, other };
}

for (const as of ['device', 'person'] as const) {
  test(`${as === 'device' ? 'another device' : 'someone else'} hands the document over with every request taking seconds: both are kept, and both go on in one document`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { id, other } = await slowHandover(browser, as, () => {
      far.hold = null;
      far.http = 3200;
      far.release();
    });
    await expect.poll(() => mode(me.page), { timeout: 60_000 }).toBe('shared');
    await me.page.waitForTimeout(15_000); // past what the room waits
    far.fast();
    await expect.poll(() => mode(other.page), { timeout: 60_000 }).toBe('shared');
    await bothKept(id, 'Note.md', other);
    // (Keys pressed in the moment the room's document takes the place of the copy here do nothing: that is not what this is about.)
    await expect.poll(() => mode(me.page), { timeout: 20_000 }).toBe('shared');
    await typeAt(me.app, 'end', ' LATER');
    await expect.poll(() => textIn(other), { timeout: 20_000 }).toContain('THEIRS LATER');
  });

  test(`${as === 'device' ? 'another device' : 'someone else'} hands the document over with a save that arrives only once the room has gone on: it goes over nothing`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { id, other } = await slowHandover(browser, as, () => {});
    // Held on its way: the room goes on from what the account has.
    await expect.poll(() => mode(me.page), { timeout: 60_000 }).toBe('shared');
    await typeAt(me.app, 'first line', ' NEW');
    await expect.poll(() => inAccount(id), { timeout: 30_000 }).toContain('OLD NEW');
    far.fast();
    for (const one of [me.app, other]) await expect.poll(() => textIn(one), { timeout: 60_000 }).toMatch(/First line\. OLD NEW[\s\S]*Second line\. x THEIRS/);
    await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(/First line\. OLD NEW\s+Second line\. x THEIRS\s*$/);
    expect(await names()).toEqual(['Elsewhere.md', 'Note.md']);
  });

  test(`the connection of ${as === 'device' ? 'another device' : 'someone else'} is lost while the document is handed over: what was typed there is kept`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { id, other } = await slowHandover(browser, as, () => {});
    await other.page.waitForTimeout(500);
    await other.page.context().setOffline(true);
    far.cut();
    await expect.poll(() => mode(me.page), { timeout: 60_000 }).toBe('shared').catch(() => {}); // (alone in it, they may have it to themselves again)
    await me.page.waitForTimeout(25_000);
    await typeAt(me.app, 'first line', ' MORE');
    await other.page.context().setOffline(false);
    far.fast();
    for (const one of [me.app, other]) await expect.poll(() => textIn(one), { timeout: 60_000 }).toMatch(/First line\. OLD MORE[\s\S]*Second line\. x THEIRS/);
    await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(/First line\. OLD MORE\s+Second line\. x THEIRS\s*$/);
    expect(await names()).toEqual(['Elsewhere.md', 'Note.md']);
  });
}

test('a big document is handed over over a slow uplink, for longer than the room waits for one it hears nothing of: nobody goes on without it', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, app } = me;
  let seed = 7;
  const word = () => ((seed = (seed * 48271) % 2147483647) % 1e9).toString(36);
  const lines = Array.from({ length: 3000 }, () => Array.from({ length: 12 }, word).join(' '));
  const { id } = await uploadDoc(page, 'Big.md', Buffer.from(['First line.', ...lines, 'Second line.'].join('\n\n')));
  const other = await slowPerson(browser, far, me.email);
  contexts.push(other.context);
  await other.app.goto(`?doc=cloud:${id}`);
  await expect.poll(() => mode(other.page), { timeout: 40_000 }).toBe('solo');
  far.hold = isSave(id);
  await typeAt(other.app, 'end', ' THEIRS');
  far.upload = 22_000;
  far.hold = null;
  far.release();
  const from = Date.now();
  await app.goto(`?doc=cloud:${id}`);
  await expect.poll(() => mode(page), { timeout: 60_000 }).toBe('shared');
  expect(Date.now() - from, 'it did take long').toBeGreaterThan(15_000);
  far.fast();
  await expect.poll(() => textIn(app), { timeout: 30_000 }).toContain('Second line. THEIRS');
  await typeAt(app, 'end', ' MINE');
  await expect.poll(() => textIn(other.app), { timeout: 30_000 }).toContain('THEIRS MINE');
  await expect.poll(() => inAccount(id), { timeout: 60_000 }).toContain('THEIRS MINE');
  expect(await names()).toEqual(['Big.md']);
});

test('typed in a tab that is behind, just as what was typed offline in another tab is saved: both are kept', async () => {
  test.setTimeout(240_000);
  const { page, app } = me;
  await uploadDoc(page, 'Elsewhere.md', Buffer.from('Another note.'));
  const { id } = await uploadDoc(page, 'Note.md', Buffer.from('First line.\n\nSecond line. x'));
  await page.goto('/?doc=welcome');
  await app.ready();
  if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
  await openTimed(page, 'Note.md', 15_000);
  await openTimed(page, 'Elsewhere.md', 15_000);
  const tab = new App(await me.context.newPage());
  await tab.goto(`?doc=cloud:${id}`);
  await expect.poll(() => mode(tab.page), { timeout: 20_000 }).toBe('solo');
  await tab.page.waitForTimeout(2500);
  await me.context.setOffline(true);
  await page.bringToFront();
  await fileRow(page, 'Note.md').click();
  await expect.poll(() => textIn(app), { timeout: 10_000 }).toContain('Second line.');
  await typeAt(app, 'first line', ' OLD');
  await page.waitForTimeout(1500);
  await fileRow(page, 'Elsewhere.md').click();
  await tab.page.bringToFront();
  await tab.focus();
  await tab.press('ControlOrMeta+End');
  // It hears of the save late, and is typed in all the while.
  slow.line = 1500;
  await me.context.setOffline(false);
  await expect.poll(() => inAccount(id), { timeout: 40_000, intervals: [30] }).toContain('OLD');
  for (const letter of ' TYPED') {
    await tab.page.keyboard.type(letter);
    await tab.page.waitForTimeout(300);
  }
  slow.line = 0;
  const both = /^First line\. OLD\s+Second line\. x TYPED\s*$/;
  await expect.poll(() => textIn(tab), { timeout: 30_000 }).toMatch(both);
  await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(both);
  expect(await names()).toEqual(['Elsewhere.md', 'Note.md']);
});

for (const edits of ['other lines', 'the same line'] as const)
  test(`someone it is shared with stays when the owner leaves, the owner’s app saves it, and they type on in ${edits}: nothing goes unsaid`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { page, app } = me;
    await uploadDoc(page, 'Elsewhere.md', Buffer.from('Another note.\n'));
    const { id } = await uploadDoc(page, 'Note.md', Buffer.from('First line.\n\nSecond line.'));
    await page.goto('/?doc=welcome');
    await app.ready();
    if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
    await openTimed(page, 'Elsewhere.md', 15_000);
    await openTimed(page, 'Note.md', 15_000);
    const guest = await slowPerson(browser, far);
    contexts.push(guest.context);
    await shareWith(page, id, guest.email, 'editor');
    await guest.app.goto(`?doc=shared:${id}`);
    await expect.poll(() => mode(page), { timeout: 30_000 }).toBe('shared');
    await typeAt(guest.app, 'end', ' y');
    await expect.poll(() => inAccount(id), { timeout: 30_000 }).toContain('Second line. y');
    // Their first save after it is on its way when the owner's gets there.
    await page.waitForTimeout(1000);
    far.hold = isSave(id);
    far.asked = [];
    await fileRow(page, 'Elsewhere.md').click();
    await expect.poll(() => mode(guest.page), { timeout: 60_000 }).toBe('solo');
    await expect.poll(() => saves(far, id).length, { timeout: 20_000 }).toBe(1);
    // The owner's app sends a save of its own, without the document open.
    const { updatedAt } = (await cloudDocs(page)).find((d) => d.id === id)!;
    const lines = edits === 'other lines' ? 'First line. OLD\n\nSecond line. y\n' : 'First line.\n\nSecond line. y OLD\n';
    const put = await page.request.put(`/api/documents/${id}?base=${updatedAt}`, { data: Buffer.from(lines), headers: { origin: new URL(page.url()).origin } });
    expect(put.status()).toBe(200);
    far.fast();
    await typeAt(guest.app, 'end', ' THEIRS');
    if (edits === 'other lines') {
      const both = /First line\. OLD\s+Second line\. y THEIRS\s*$/;
      await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(both);
      await expect.poll(() => textIn(guest.app), { timeout: 20_000 }).toMatch(both);
      return;
    }
    // The newest wins, and the one typing is told; the owner's is in the account's history.
    await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(/Second line\. y THEIRS\s*$/);
    await expect(guest.page.getByText(/was also changed somewhere else, in the same place/).first()).toBeAttached({ timeout: 20_000 });
    const versions = (await (await page.request.get(`/api/documents/${id}/versions`)).json()) as { version: number }[];
    const kept = await Promise.all(versions.map(async (v) => textOf(Buffer.from(await (await page.request.get(`/api/documents/${id}/versions/${v.version}`)).body()))));
    expect(kept.some((text) => text.includes('Second line. y OLD'))).toBe(true);
  });

test('the connection of someone else is lost while the document is handed over, and the same line is typed in meanwhile: the newest stays, and they are told', async ({ browser }) => {
  test.setTimeout(240_000);
  const { other } = await slowHandover(browser, 'person', () => {});
  await other.page.waitForTimeout(500);
  await other.page.context().setOffline(true);
  far.cut();
  await me.page.waitForTimeout(25_000);
  await typeAt(me.app, 'end', ' MORE');
  await other.page.context().setOffline(false);
  far.fast();
  await expect.poll(() => textIn(other), { timeout: 60_000 }).toMatch(/Second line\. x MORE\s*$/);
  await expect(other.page.getByText(/in the same place, so what you had just typed was not kept|was also changed somewhere else, in the same place/).first()).toBeAttached({ timeout: 30_000 });
});

test('typed offline by the owner after a shared session, while the one it is shared with stays and types on: neither is lost', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, app } = me;
  await uploadDoc(page, 'Elsewhere.md', Buffer.from('Another note.\n'));
  const { id } = await uploadDoc(page, 'Note.md', Buffer.from('First line.\n\nSecond line.'));
  await page.goto('/?doc=welcome');
  await app.ready();
  if (!(await page.locator('.wm-files-tree').isVisible().catch(() => false))) await app.menu('View', 'Files Sidebar');
  await openTimed(page, 'Elsewhere.md', 15_000);
  await openTimed(page, 'Note.md', 15_000);
  const guest = await slowPerson(browser, far);
  contexts.push(guest.context);
  await shareWith(page, id, guest.email, 'editor');
  await guest.app.goto(`?doc=shared:${id}`);
  await expect.poll(() => mode(page), { timeout: 30_000 }).toBe('shared');
  await typeAt(guest.app, 'end', ' y');
  await expect.poll(() => inAccount(id), { timeout: 30_000 }).toContain('Second line. y');
  await fileRow(page, 'Elsewhere.md').click();
  await expect.poll(() => mode(guest.page), { timeout: 60_000 }).toBe('solo');
  await page.waitForTimeout(2000);
  await me.context.setOffline(true);
  await fileRow(page, 'Note.md').click();
  await expect.poll(() => textIn(app), { timeout: 20_000 }).toContain('First');
  await typeAt(app, 'end', ' OLD');
  await page.waitForTimeout(3000);
  await fileRow(page, 'Elsewhere.md').click();
  await me.context.setOffline(false);
  // It goes over nothing, and gives way to nothing: it is a document of its own. (The copy here has what was typed in the room, but not
  // which version that is, so this counts as the same line changed in both.)
  await expect.poll(names, { timeout: 45_000 }).toContain('Note (conflicted copy).md');
  const copy = (await cloudDocs(page)).find((d) => d.name === 'Note (conflicted copy).md')!;
  expect(await inAccount(copy.id)).toContain('Second line. y OLD');
  await typeAt(guest.app, 'end', ' THEIRS');
  await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(/Second line\. y THEIRS\s*$/);
});

test('sent while two others are in the document, refused, and never opened: it is there once they are done, without a reload', async ({ browser }) => {
  test.setTimeout(240_000);
  const id = await typedOffline('Note.md');
  const other = await someoneElse(browser, id, 'device');
  far.fast();
  const third = await slowPerson(browser, far, me.email);
  contexts.push(third.context);
  await third.app.goto(`?doc=cloud:${id}`);
  await expect.poll(() => mode(other.page), { timeout: 30_000 }).toBe('shared');
  await me.context.setOffline(false);
  await expect.poll(() => saves(slow, id).length, { timeout: 40_000 }).toBeGreaterThan(0);
  await me.page.waitForTimeout(1000);
  await third.page.close();
  await other.page.close();
  await expect.poll(() => inAccount(id), { timeout: 100_000 }).toMatch(/First line\. OLD\s+Second line\. x THEIRS\s*$/);
  expect(await names()).toEqual(['Elsewhere.md', 'Note.md']);
});

/** `name` open here alone, with ` x` typed at its end and saved as the app saves it. */
async function openAlone(name: string): Promise<string> {
  const { page, app } = me;
  await uploadDoc(page, 'Elsewhere.md', Buffer.from('Another note.\n'));
  const { id } = await uploadDoc(page, name, Buffer.from('First line.\n\nSecond line.'));
  await app.goto(`?doc=cloud:${id}`);
  await expect.poll(() => mode(page), { timeout: 30_000 }).toBe('solo');
  await typeAt(app, 'end', ' x');
  await expect.poll(() => inAccount(id), { timeout: 30_000 }).toContain('Second line. x');
  await page.waitForTimeout(2500);
  return id;
}

// The connection is gone and nobody is told: the room asks for the document, waits no longer, and goes on. What it asked is heard much later.
for (const as of ['device', 'person'] as const)
  for (const typed of [false, true])
    test(`back after over a minute without a connection, ${typed ? 'typed in offline' : 'nothing typed'}, while ${as === 'device' ? 'another device' : 'someone else'} typed: what they typed stays`, async ({ browser }) => {
      test.setTimeout(300_000);
      const { page, app } = me;
      const id = await openAlone('Note.md');
      await me.context.setOffline(true);
      const from = Date.now();
      if (typed) await typeAt(app, 'first line', ' OLD');
      const other = await slowPerson(browser, far, as === 'device' ? me.email : undefined);
      contexts.push(other.context);
      if (as === 'person') await shareWith(page, id, other.email, 'editor');
      await other.app.goto(`?doc=${as === 'device' ? 'cloud' : 'shared'}:${id}`);
      await expect.poll(() => textIn(other.app), { timeout: 60_000 }).toContain('Second line.');
      await expect.poll(() => mode(other.page), { timeout: 60_000 }).toMatch(/solo|shared/);
      await typeAt(other.app, 'end', ' THEIRS');
      await expect.poll(() => inAccount(id), { timeout: 60_000 }).toContain('THEIRS');
      await page.waitForTimeout(Math.max(0, 100_000 - (Date.now() - from)));
      slow.asked = [];
      await me.context.setOffline(false);
      const both = typed ? /^First line\. OLD\s+Second line\. x THEIRS\s*$/ : /^First line\.\s+Second line\. x THEIRS\s*$/;
      for (const one of [app, other.app]) await expect.poll(() => textIn(one), { timeout: 60_000 }).toMatch(both);
      await expect.poll(() => inAccount(id), { timeout: 60_000 }).toMatch(both);
      await page.waitForTimeout(15_000); // it stays so, and it isn't sent over and over
      for (const one of [app, other.app]) expect(await textIn(one)).toMatch(both);
      expect(await inAccount(id)).toMatch(both);
      const sent = saves(slow, id).filter((request) => !request.includes('/words'));
      expect(sent.filter((request) => request.includes('handoff=1')).length).toBeLessThan(2);
      expect(sent.length).toBeLessThan(5);
      expect(await names()).toEqual(['Elsewhere.md', 'Note.md']);
      // They are in one document again.
      await typeAt(app, 'end', ' MORE');
      await expect.poll(() => textIn(other.app), { timeout: 20_000 }).toContain('THEIRS MORE');
    });

test('someone looks in and is gone before the document has been handed over: what was typed here is saved as ever', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, app } = me;
  const id = await openAlone('Note.md');
  slow.asked = [];
  slow.hold = isSave(id);
  await typeAt(app, 'first line', ' MINE');
  const other = await slowPerson(browser, far, me.email);
  contexts.push(other.context);
  await other.page.goto(`/?doc=cloud:${id}`);
  await expect.poll(() => saves(slow, id).some((request) => request.includes('handoff=1')), { timeout: 30_000 }).toBe(true);
  await other.page.close();
  await page.waitForTimeout(1500);
  slow.fast();
  await typeAt(app, 'end', ' MORE');
  const all = /^First line\. MINE\s+Second line\. x MORE\s*$/;
  await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(all);
  expect(await textIn(app)).toMatch(all);
  await expect.poll(() => mode(page), { timeout: 30_000 }).toBe('solo');
  expect(await names()).toEqual(['Elsewhere.md', 'Note.md']);
});

test('alone again after others were there, and saved over from elsewhere before the next save: both are kept in one document', async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, app } = me;
  const id = await openAlone('Note.md');
  const other = await slowPerson(browser, far, me.email);
  contexts.push(other.context);
  await other.app.goto(`?doc=cloud:${id}`);
  await expect.poll(() => mode(page), { timeout: 30_000 }).toBe('shared');
  await typeAt(other.app, 'end', ' THEIRS EXTRA');
  await expect.poll(() => inAccount(id), { timeout: 30_000 }).toContain('THEIRS EXTRA');
  const elsewhere = await accountBytes(page, id); // what is saved from elsewhere later: a file as the app writes it
  await other.app.press('Backspace', ' EXTRA'.length);
  await expect.poll(() => inAccount(id), { timeout: 30_000 }).toMatch(/THEIRS\s*$/);
  await other.page.close();
  await expect.poll(() => mode(page), { timeout: 60_000 }).toBe('solo');
  slow.asked = [];
  slow.hold = isSave(id);
  await typeAt(app, 'first line', ' MINE');
  await expect.poll(() => saves(slow, id).length, { timeout: 20_000 }).toBeGreaterThan(0);
  const { updatedAt } = (await cloudDocs(page)).find((d) => d.id === id)!;
  expect(await savedElsewhere(other, id, updatedAt, elsewhere)).toBe(200);
  slow.fast();
  const all = /^First line\. MINE\s+Second line\. x THEIRS EXTRA\s*$/;
  await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(all);
  await expect.poll(() => textIn(app), { timeout: 20_000 }).toMatch(all);
  expect(await names()).toEqual(['Elsewhere.md', 'Note.md']);
});

/** A save of `file` by another computer of `person`'s, on top of the account's version `base`. */
async function savedElsewhere(person: Person, id: string, base: number, file: string | Buffer): Promise<number> {
  return (await person.context.request.put(`/api/documents/${id}?base=${base}`, { data: Buffer.from(file), headers: { origin: `http://localhost:${far.port}` } })).status();
}

/** The text in each document pane. */
const shownIn = (page: Page): Promise<string[]> => page.evaluate(() => Promise.all(window.golem.panes.list().filter((p) => p.kind === 'document').map((p) => window.golem.doc.in(p.id).text())));

for (const how of ['in one pane', 'in two panes', 'in two panes, the first then left', 'in the text editor', 'typed in meanwhile'] as const)
  test(`a document that has become a “(conflicted copy)”, open ${how}, leaves the room of the one it was: someone who opens that types in theirs`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { page, app } = me;
    const name = how === 'in the text editor' ? 'Note.txt' : 'Note.md';
    const copy = name.replace('.', ' (conflicted copy).');
    const id = await openAlone(name);
    // Its save is held on its way (not by `slow`, which lets go of everything at once: in two panes, what goes to the rooms is held for longer).
    let go = (): void => {};
    let sent = false;
    const held = new Promise<void>((resolve) => (go = resolve));
    await page.route(`**/api/documents/${id}?*`, async (route) => {
      if (route.request().method() === 'PUT' && !route.request().url().includes('thumbnail')) {
        sent = true;
        await held;
      }
      await route.fallback();
    });
    await typeAt(app, 'end', ' MINE');
    await expect.poll(() => sent, { timeout: 20_000 }).toBe(true);
    const other = await slowPerson(browser, far, me.email);
    contexts.push(other.context);
    const { updatedAt } = (await cloudDocs(page)).find((d) => d.id === id)!;
    expect(await savedElsewhere(other, id, updatedAt, 'First line.\n\nSecond line. x THEIRS')).toBe(200);
    if (how.startsWith('in two panes')) {
      // (Both in its room, the server would save it: the second's is still on its way there, and isn't heard of until it is a copy.)
      slow.ws = 'stall';
      await page.evaluate(() => window.golem.panes.split(window.golem.panes.list().find((p) => p.kind === 'document')!.id));
      await expect.poll(async () => (await panes(page)).length).toBe(2);
      await app.idle();
      await clickPane(page, 1);
      await page.evaluate((id) => window.golem.doc.open(`cloud:${id}`), id);
      await expect.poll(async () => (await shownIn(page)).filter((text) => text.includes('Second line. x MINE')).length, { timeout: 20_000 }).toBe(2);
      await clickPane(page, 0);
      go();
    } else if (how === 'typed in meanwhile') {
      go();
      for (const letter of ' TYPING ON') {
        await page.keyboard.type(letter);
        await page.waitForTimeout(250);
      }
    } else go();
    await expect.poll(names, { timeout: 40_000 }).toContain(copy);
    slow.fast();
    const copyId = (await cloudDocs(page)).find((d) => d.name === copy)!.id;
    await other.app.goto(`?doc=cloud:${id}`);
    await expect.poll(() => textIn(other.app), { timeout: 40_000 }).toMatch(/Second line\. x THEIRS\s*$/);
    await typeAt(other.app, 'end', ' OTHERS');
    await typeAt(app, 'first line', ' COPY');
    await expect.poll(() => inAccount(id), { timeout: 40_000 }).toMatch(/^First line\.\s+Second line\. x THEIRS OTHERS\s*$/);
    const mine = how === 'typed in meanwhile' ? /^First line\. COPY\s+Second line\. x MINE TYPING ON\s*$/ : /^First line\. COPY\s+Second line\. x MINE\s*$/;
    await expect.poll(() => inAccount(copyId), { timeout: 40_000 }).toMatch(mine);
    await page.waitForTimeout(6000);
    expect(await inAccount(id)).toMatch(/^First line\.\s+Second line\. x THEIRS OTHERS\s*$/);
    expect(await inAccount(copyId)).toMatch(mine);
    expect(await textIn(other.app)).toMatch(/^First line\.\s+Second line\. x THEIRS OTHERS\s*$/);
    if (how.startsWith('in two panes')) {
      // (The other pane has it once it has the keyboard.)
      for (const { id } of await panes(page)) await expect(page.locator(`.wm-pane-tab[data-pane="${id}"] .wm-pane-tab-label`)).toHaveText(copy);
      if (how !== 'in two panes') {
        await fileRow(page, 'Elsewhere.md').click();
        await expect.poll(async () => (await shownIn(page))[0], { timeout: 20_000 }).toContain('Another note.');
        await page.waitForTimeout(3000);
      }
      await clickPane(page, 1);
      await expect.poll(async () => (await shownIn(page))[1], { timeout: 30_000 }).toMatch(mine);
      await app.idle();
    }
    if (how !== 'in two panes, the first then left') for (const text of await shownIn(page)) expect(text).toMatch(mine);
    expect(await names()).toEqual(['Elsewhere.md', name, copy].sort());
    // The copy has a room of its own: another device that opens it is in one document with it.
    await other.app.goto(`?doc=cloud:${copyId}`);
    await expect.poll(async () => (await roomOf(page))?.people.length, { timeout: 30_000 }).toBe(how === 'in two panes' ? 3 : 2);
    await expect.poll(() => mode(page), { timeout: 30_000 }).toBe('shared');
    await expect.poll(() => mode(other.page), { timeout: 30_000 }).toBe('shared');
    await typeAt(other.app, 'end', ' TOGETHER');
    await expect.poll(() => textIn(app), { timeout: 20_000 }).toContain('TOGETHER');
  });

test('opened from the account for the first time, then offline: the part that merges is there already', async () => {
  const { page, app } = me;
  const { id } = await uploadDoc(page, 'Note.md', Buffer.from('First line.\n\nSecond line.'));
  await app.goto('?doc=welcome');
  const fetched: string[] = [];
  page.on('request', (r) => fetched.push(r.url()));
  await page.evaluate((id) => window.golem.doc.open(`cloud:${id}`), id);
  await expect.poll(() => textIn(app), { timeout: 20_000 }).toContain('Second line.');
  await expect.poll(() => fetched.some((url) => /\/formats\/merge\.ts/.test(url)), { timeout: 15_000 }).toBe(true);
});
