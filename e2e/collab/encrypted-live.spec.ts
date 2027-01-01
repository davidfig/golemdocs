// What a live block, an embed or a page takes from other documents never carries an encrypted document's text into an ordinary one
// (docs/encrypted-folders.md, docs/live-blocks.md): the ordinary one is readable in the account. An encrypted document may still show
// another encrypted one, and ordinary documents go on showing each other.

import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import type { Browser, Page } from '@playwright/test';
import { App, expect, test } from '../fixtures';
import { stored } from '../files/helpers';
import { clickPane, panes } from '../panes/helpers';
import { CLIENT_ORIGIN } from '../ports.ts';
import { append, block, encrypt, inAccount, leaked, open, readable } from './encryptedLive';
import { accountBytes, cloudDocs, newPerson, shareWith, signInAs, unlockWith, uploadDoc, type Person } from './helpers';

/** A note showing a part of the encrypted document and the same part of an ordinary one: the second says the update has run. */
const HOST = `Both:\n\n${block('Secret.md#Plan')}\nand\n\n${block('Plain.md#Plan')}\nEnd.\n`;

interface Vault extends Person {
  secret: string;
  plain: string;
}

/** An account with an encrypted Secret.md (unlocked) and an ordinary Plain.md, each with a section called Plan. */
async function vault(browser: Parameters<typeof newPerson>[0], prefix: string): Promise<Vault> {
  const person = await newPerson(browser, prefix);
  const { page, app } = person;
  await page.goto(CLIENT_ORIGIN);
  const secret = (await uploadDoc(page, 'Secret.md', Buffer.from('# Plan\n\nhush-one\n'))).id;
  const plain = (await uploadDoc(page, 'Plain.md', Buffer.from('# Plan\n\nopen-one\n'))).id;
  await app.goto('?doc=welcome');
  await encrypt(page, app, secret, true);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('hush-one');
  return { ...person, secret, plain };
}

test('an ordinary note that is closed takes nothing from an encrypted document it shows when that is saved', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context, secret, plain } = await vault(browser, 'live-closed');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(HOST))).id;
  await append(page, app, secret, ' hush-two');
  await open(page, app, plain);
  await append(page, app, plain, ' open-two');
  // Its sources' saves reach it after a pause in editing (LIVE_PAUSE_MS), though it was never opened.
  await expect.poll(() => inAccount(page, host), { timeout: 90_000, intervals: [2_000] }).toContain('open-two');
  expect.soft(leaked(await inAccount(page, host))).toEqual([]);
  await context.close();
});

test('an ordinary note takes nothing from an encrypted document it shows when it is opened', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await vault(browser, 'live-opened');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(HOST))).id;
  await open(page, app, host);
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('open-one');
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('open-one');
  expect.soft(leaked(await inAccount(page, host))).toEqual([]);
  const id = await page.evaluate(() => new URL(location.href).searchParams.get('doc')!.replace(/^local:/, ''));
  expect.soft(leaked(readable((await stored(page, id)).bytes))).toEqual([]);
  expect.soft(leaked(await app.text())).toEqual([]);
  await context.close();
});

test('an ordinary note open beside an encrypted document it shows takes nothing from it when that is saved', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context, secret, plain } = await vault(browser, 'live-beside');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(HOST))).id;
  await open(page, app, host);
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('open-one');
  const first = (await panes(page))[0]!.id;
  await page.evaluate((id) => window.golem.panes.split(id), first);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  const other = (await panes(page)).find((p) => p.id !== first)!.id;
  // The split makes the new pane the active one, so what is typed goes there.
  const show = async (id: string, text: string) => {
    await page.evaluate(([pane, doc]) => window.golem.doc.in(pane!).open(`cloud:${doc}`), [other, id]);
    await expect.poll(() => page.evaluate((pane) => window.golem.doc.in(pane).text(), other), { timeout: 20_000 }).toContain(text);
    await expect.poll(async () => (await panes(page)).find((p) => p.id === other)!.active).toBe(true);
  };
  await show(secret, 'hush-one');
  await append(page, app, secret, ' hush-two');
  await show(plain, 'open-one');
  await append(page, app, plain, ' open-two');
  await expect.poll(() => inAccount(page, host), { timeout: 90_000, intervals: [2_000] }).toContain('open-two');
  expect.soft(leaked(await inAccount(page, host))).toEqual([]);
  expect.soft(leaked(await page.evaluate((pane) => window.golem.doc.in(pane).text(), first))).toEqual([]);
  await context.close();
});

test('a folder list in an ordinary note leaves out encrypted documents', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await vault(browser, 'live-list');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`All:\n\n${block('@list:')}\nEnd.\n`))).id;
  await open(page, app, host);
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('Plain');
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('Plain');
  expect((await inAccount(page, host)).match(/\bSecret\b/g) ?? []).toEqual([]);
  await context.close();
});

test('a live link pasted into an ordinary note is not filled from an encrypted document', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await vault(browser, 'live-paste');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from('Pasted:\n'))).id;
  await open(page, app, host);
  await app.focus();
  await app.press('ControlOrMeta+End');
  await app.press('Enter');
  const paste = (source: string) =>
    page.evaluate((address) => {
      const data = new DataTransfer();
      data.setData('text/html', `<div data-golem-live="${address}"><p>nothing yet</p></div><p>after</p>`);
      data.setData('text/plain', 'nothing yet');
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, source);
  await paste('Plain.md#Plan');
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('open-one');
  await app.focus();
  await app.press('ControlOrMeta+End');
  await paste('Secret.md#Plan');
  await expect.poll(async () => (await app.text()).match(/after/g)?.length, { timeout: 20_000 }).toBe(2);
  expect.soft(leaked(await app.text())).toEqual([]);
  await expect.poll(async () => (await inAccount(page, host)).match(/after/g)?.length ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  expect.soft(leaked(await inAccount(page, host))).toEqual([]);
  await context.close();
});

test('an encrypted document embedded in an ordinary note is not kept in it', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await vault(browser, 'live-embed');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from('Embeds:\n\n![[Plain]]\n\n![[Secret]]\n\nEnd.\n'))).id;
  await open(page, app, host);
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('open-one');
  await append(page, app, host, ' edited');
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('edited');
  expect.soft(leaked(await inAccount(page, host))).toEqual([]);
  await context.close();
});

test('what closed notes showed of a document goes from the account once that is encrypted, and the block says why', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context } = await newPerson(browser, 'live-since');
  await page.goto(CLIENT_ORIGIN);
  const secret = (await uploadDoc(page, 'Secret.md', Buffer.from('# Plan\n\nhush-one\n'))).id;
  const near = (await uploadDoc(page, 'Near.md', Buffer.from(`Near:\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  const far = (await uploadDoc(page, 'Far.md', Buffer.from(`Far:\n\n${block('Near.md')}\nEnd.\n`))).id;
  const around = (await uploadDoc(page, 'Around.md', Buffer.from('Around:\n\n![[Near]]\n\nEnd.\n'))).id;
  await app.goto('?doc=welcome');
  for (const id of [near, far]) {
    await open(page, app, id);
    await expect.poll(() => inAccount(page, id), { timeout: 30_000 }).toContain('hush-one');
  }
  await open(page, app, around);
  await append(page, app, around, ' typed');
  expect(await inAccount(page, around)).toContain('hush-one');
  await encrypt(page, app, secret, true);
  for (const id of [near, far]) await expect.poll(async () => leaked(await inAccount(page, id)), { timeout: 40_000 }).toEqual([]);

  // Opened, the block says why, without the document's name.
  await open(page, app, near);
  await expect.poll(() => app.text()).toContain('Near:');
  await app.focus();
  await app.press('ControlOrMeta+Home');
  await app.press('ArrowDown');
  const card = page.getByRole('dialog', { name: 'Live Block' });
  await expect(card.getByText('This block shows part of an encrypted document.')).toBeVisible({ timeout: 20_000 });

  // A note that embeds one of those has it anew when it is opened.
  await open(page, app, around);
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Near:');
  expect(leaked(await app.text())).toEqual([]);
  await append(page, app, around, ' more');
  expect(leaked(await inAccount(page, around))).toEqual([]);

  // Locked, nothing comes back.
  await page.goto(`${CLIENT_ORIGIN}/?doc=cloud:${near}`);
  await app.ready();
  await page.waitForTimeout(3000);
  expect(leaked(await app.text())).toEqual([]);
  expect(leaked(await inAccount(page, near))).toEqual([]);
  await context.close();
});

test('typed in just after what it shows is encrypted, an open note is sent without it', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await newPerson(browser, 'live-typed');
  await page.goto(CLIENT_ORIGIN);
  const secret = (await uploadDoc(page, 'Secret.md', Buffer.from('# Plan\n\nhush-one\n'))).id;
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`Shows:\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  await app.goto('?doc=welcome');
  await open(page, app, host);
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('hush-one');
  const first = (await panes(page))[0]!.id;
  await page.evaluate((id) => window.golem.panes.split(id), first);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await encrypt(page, app, secret, true);
  await clickPane(page, 0);
  await append(page, app, host, ' typed');
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('typed');
  expect(leaked(await inAccount(page, host))).toEqual([]);
  await context.close();
});

test('an encrypted note still shows another encrypted document', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await vault(browser, 'live-sealed');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`Shows:\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  // Encrypted before the block is ever filled: `open` alone would do that.
  await page.evaluate((doc) => window.golem.doc.open(`cloud:${doc}`), host);
  await encrypt(page, app, host, false);
  await app.focus();
  await app.press('ControlOrMeta+Home');
  await app.press('ArrowDown');
  await page.getByRole('dialog', { name: 'Live Block' }).getByRole('button', { name: 'Update Now' }).click();
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('hush-one');
  await page.waitForTimeout(3000); // anything on its way
  expect((await accountBytes(page, host)).toString('latin1', 0, 4)).toBe('GDE1');
  await context.close();
});

test('what an ordinary page showed of a document is no longer kept for its readers once that is encrypted', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context } = await newPerson(browser, 'live-page');
  await page.goto(CLIENT_ORIGIN);
  const secret = (await uploadDoc(page, 'Secret.md', Buffer.from('# Plan\n\nhush-one\n'))).id;
  const host = (await uploadDoc(page, 'Page.html', Buffer.from('<!doctype html><title>Page</title><h1>Page</h1><golem-embed src="Secret.md#Plan"></golem-embed>'))).id;
  const kept = async () => {
    const response = await page.request.get(`/api/documents/${host}/page`);
    return response.ok() ? response.text() : '';
  };
  await app.goto('?doc=welcome');
  await open(page, app, host);
  await expect.poll(kept, { timeout: 30_000 }).toContain('hush-one');
  await encrypt(page, app, secret, true);
  // Without the page being opened again, and when it is.
  await expect.poll(async () => leaked(await kept()), { timeout: 20_000 }).toEqual([]);
  await open(page, app, host);
  await page.waitForTimeout(3000);
  expect(leaked(await kept())).toEqual([]);
  await context.close();
});

// --- What a first look for them could miss ------------------------------------------------------------------------------------

/** Someone with an ordinary Secret.md, on the welcome document. */
async function before(browser: Browser, prefix: string): Promise<Person & { secret: string }> {
  const person = await newPerson(browser, prefix);
  await person.page.goto(CLIENT_ORIGIN);
  const secret = (await uploadDoc(person.page, 'Secret.md', Buffer.from('# Plan\n\nhush-one\n'))).id;
  await person.app.goto('?doc=welcome');
  return { ...person, secret };
}

/** Pastes a live block, as Copy as Live Link leaves one, holding `held`. */
const pasteLive = (page: Page, source: string, held: string): Promise<void> =>
  page.evaluate(
    ([address, text]) => {
      const data = new DataTransfer();
      data.setData('text/html', `<div data-golem-live="${address}"><p>${text}</p></div><p>after</p>`);
      data.setData('text/plain', text!);
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    },
    [source, held],
  );

/** A picture that doesn't compress. */
function noise(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.alloc(1), randomBytes(width * 3)])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

test('a note typed in just before what it shows is encrypted loses the text, and its picture in the account', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context, secret } = await before(browser, 'live-pending');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`Shows:\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  const other = (await uploadDoc(page, 'Other.md', Buffer.from('other\n'))).id;
  await open(page, app, host);
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('hush-one');
  await append(page, app, host, ' typed');
  await page.waitForTimeout(5000); // its picture drawn: it goes with the next look at another document
  await open(page, app, other);
  const picture = async (): Promise<string> => {
    const response = await page.request.get(`/api/documents/${host}/thumbnail`);
    return response.ok() ? (await response.body()).toString('base64') : '';
  };
  await expect.poll(async () => (await picture()).length, { timeout: 20_000 }).toBeGreaterThan(0);
  const showing = await picture();
  await encrypt(page, app, secret, true);
  await expect.poll(async () => leaked(await inAccount(page, host)), { timeout: 25_000 }).toEqual([]);
  await expect.poll(picture, { timeout: 15_000 }).not.toBe(showing);
  await context.close();
});

test('a note too big for the search index loses the text too', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context, secret } = await before(browser, 'live-big');
  await uploadDoc(page, 'Photo.png', noise(1600, 1400));
  const host = (await uploadDoc(page, 'Host.md', Buffer.from('Start.\n\n![[Photo.png]]\n\nEnd.\n'))).id;
  await open(page, app, host);
  await app.focus();
  await app.press('ControlOrMeta+End');
  await app.press('Enter');
  await pasteLive(page, 'Secret.md#Plan', 'nothing yet');
  await expect.poll(() => inAccount(page, host), { timeout: 60_000 }).toContain('hush-one');
  expect((await accountBytes(page, host)).length).toBeGreaterThan(6_000_000);
  await encrypt(page, app, secret, true);
  await expect.poll(async () => leaked(await inAccount(page, host)), { timeout: 40_000 }).toEqual([]);
  await context.close();
});

test('what a page showed through an ordinary note goes with it, and pages are asked about only when something is newly encrypted', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context, secret } = await before(browser, 'live-pages');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`A\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  const chain = (await uploadDoc(page, 'Chain.html', Buffer.from('<!doctype html><title>Page</title><h1>Page</h1><golem-embed src="Host.md"></golem-embed>'))).id;
  const other = (await uploadDoc(page, 'Other.md', Buffer.from('other\n'))).id;
  for (let k = 0; k < 12; k++) await uploadDoc(page, `Page${k}.html`, Buffer.from('<!doctype html>\n<title>Page</title>\n<h1>Page</h1>\n<golem-embed src="Other.md"></golem-embed>\n'));
  await open(page, app, host);
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('hush-one');
  const kept = async () => {
    const response = await page.request.get(`/api/documents/${chain}/page`);
    return response.ok() ? response.text() : '';
  };
  await open(page, app, chain);
  await expect.poll(kept, { timeout: 30_000 }).toContain('hush-one');
  const asked: string[] = [];
  page.on('request', (request) => /\/page$/.test(new URL(request.url()).pathname) && asked.push(request.method()));
  const key = await encrypt(page, app, secret, true);
  await expect.poll(async () => leaked(await kept()), { timeout: 25_000 }).toEqual([]);
  await page.waitForTimeout(3000);
  expect(asked, 'only of the page that showed it').toEqual(['DELETE']);

  // Locked and unlocked again, nothing is newly encrypted.
  asked.length = 0;
  await app.run('file.lockEncrypted');
  await open(page, app, other);
  await page.waitForTimeout(3000);
  await app.run('file.unlockEncrypted');
  await unlockWith(page, key);
  await page.waitForTimeout(5000);
  expect(asked).toEqual([]);
  await context.close();
});

test('a device where the document is locked withholds the text it knows to be of it', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context, secret, email } = await before(browser, 'live-away');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from('Start.\n\nEnd.\n'))).id;
  await open(page, app, host);
  await app.focus();
  await app.press('ControlOrMeta+End');
  await app.press('Enter');
  // (One pasted before going offline: the code that reads it is loaded with the first.)
  await pasteLive(page, 'Never.md#Plan', 'never-held');
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('never-held');
  await context.setOffline(true);
  await app.press('Enter');
  await pasteLive(page, 'Secret.md#Plan', 'hush-held');
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('hush-held');
  await app.press('Enter');
  await app.type('offline');
  await page.waitForTimeout(4000); // saved here

  const elsewhere = await browser.newContext();
  await signInAs(elsewhere, email);
  const there = new App(await elsewhere.newPage());
  await there.goto('?doc=welcome');
  await encrypt(there.page, there, secret, true);
  await context.setOffline(false);
  await expect.poll(async () => inAccount(there.page, host), { timeout: 70_000 }).toContain('offline');
  expect(leaked(await inAccount(there.page, host))).toEqual([]);
  expect(await inAccount(there.page, host)).toContain('never-held');
  await elsewhere.close();
  await context.close();
});

test('pasting a live block of a document that isn’t there keeps what it shows while something else is locked', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await vault(browser, 'live-gone');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from('Start.\n'))).id;
  await page.goto(`${CLIENT_ORIGIN}/?doc=welcome`); // which locks what is encrypted
  await app.ready();
  await open(page, app, host);
  await app.focus();
  await app.press('ControlOrMeta+End');
  await app.press('Enter');
  await pasteLive(page, 'Gone.md#Plan', 'precious');
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('after');
  expect(await app.text()).toContain('precious');
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('precious');
  await context.close();
});

// --- What isn't to be lost, fetched or left behind --------------------------------------------------------------------------------

test('a block of a note that is gone keeps its text when another of the same name, elsewhere, is locked', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context, secret } = await before(browser, 'live-namesake');
  const held = '<!-- golem:live /Old trips/Secret.md#Plan -->\n\nprecious\n\n<!-- /golem:live -->\n';
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`Start.\n\n${held}\nand\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  await open(page, app, host);
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('hush-one');
  await encrypt(page, app, secret, true);
  await app.run('file.lockEncrypted');
  await page.waitForTimeout(3000);
  await open(page, app, host);
  await append(page, app, host, ' locked');
  await expect.poll(() => inAccount(page, host), { timeout: 20_000 }).toContain('locked');
  expect(await inAccount(page, host)).toContain('precious');
  expect(leaked(await inAccount(page, host))).toEqual([]);
  expect(await app.text()).toContain('precious');
  await context.close();
});

test('the picture of a closed note comes back when it is next opened, and big pictures aren’t fetched to be looked at', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context, secret } = await before(browser, 'live-picture');
  const photos = [await uploadDoc(page, 'Photo1.png', noise(1600, 1400)), await uploadDoc(page, 'Photo2.png', noise(1600, 1400))].map((d) => d.id);
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`Shows:\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  const other = (await uploadDoc(page, 'Other.md', Buffer.from('other\n'))).id;
  const size = async (): Promise<number> => {
    const response = await page.request.get(`/api/documents/${host}/thumbnail`);
    return response.ok() ? (await response.body()).length : 0;
  };
  await open(page, app, host);
  await append(page, app, host, ' typed');
  await page.waitForTimeout(5000);
  await open(page, app, other);
  await expect.poll(size, { timeout: 20_000 }).toBeGreaterThan(200);
  const fetched: string[] = [];
  page.on('request', (request) => photos.some((id) => new URL(request.url()).pathname === `/api/documents/${id}`) && fetched.push(request.url()));
  await encrypt(page, app, secret, true);
  await expect.poll(size, { timeout: 25_000 }).toBeLessThan(200);
  await page.waitForTimeout(4000);
  expect(fetched).toEqual([]);
  await open(page, app, host);
  await expect.poll(size, { timeout: 15_000 }).toBeGreaterThan(200);
  await context.close();
});

test('signed out before all was taken out, nothing goes on for that account or is left of it, and the next one signed in is asked nothing about it', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context, secret } = await before(browser, 'live-leaving');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`Shows:\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  const other = (await uploadDoc(page, 'Other.md', Buffer.from('other\n'))).id;
  await open(page, app, host);
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('hush-one');
  await open(page, app, other);
  // Its picture can't go, so nor can the text: tried again and again.
  await page.route(`**/api/documents/${host}/thumbnail`, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
  await page.route(`**/api/documents/${host}`, (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
  await encrypt(page, app, secret, true);
  await page.waitForTimeout(3000);
  const kept = () => page.evaluate(() => localStorage.getItem('golem.encrypted'));
  await page.goto(`${CLIENT_ORIGIN}/?doc=welcome`);
  await app.ready();
  await page.waitForTimeout(5000); // looked at again, and still not done
  await page.locator('.wm-account').click();
  await page.locator('.wm-sync-panel').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).not.toHaveURL(/\?doc=/, { timeout: 20_000 });
  await expect.poll(() => kept().catch(() => 'loading'), { timeout: 20_000 }).toBeNull();
  await page.unrouteAll();
  await signInAs(context, `live-next-${Date.now().toString(36)}@example.com`);
  const asked: string[] = [];
  page.on('request', (request) => (request.url().includes(host) || request.url().includes(secret)) && asked.push(`${request.method()} ${request.url()}`));
  await page.goto(`${CLIENT_ORIGIN}/?doc=welcome`);
  await app.ready();
  await page.waitForTimeout(8000);
  expect(asked).toEqual([]);
  expect(await kept()).toBeNull();
  await context.close();
});

test('a device closed while a document is encrypted elsewhere sends its unsent edits without that one’s text', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context, secret, email } = await before(browser, 'live-closed');
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`Shows:\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  await open(page, app, host);
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('hush-one');
  // Typed with uploads failing, then closed.
  const sent: string[] = [];
  await page.route('**/api/documents/**', (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()));
  await app.focus();
  await app.press('ControlOrMeta+End');
  await app.type(' unsent');
  await page.waitForTimeout(4000);
  await page.close();

  const elsewhere = await browser.newContext();
  await signInAs(elsewhere, email);
  const there = new App(await elsewhere.newPage());
  await there.goto('?doc=welcome');
  await encrypt(there.page, there, secret, true);
  await expect.poll(async () => leaked(await inAccount(there.page, host)), { timeout: 30_000 }).toEqual([]);

  const back = await context.newPage();
  back.on('request', (request) => request.method() !== 'GET' && sent.push(request.postDataBuffer()?.toString('latin1') ?? ''));
  await back.goto(`${CLIENT_ORIGIN}/?doc=welcome`);
  const everywhere = async (): Promise<string> => (await Promise.all((await cloudDocs(there.page)).filter((d) => d.id !== secret).map((d) => inAccount(there.page, d.id)))).join('\n');
  await expect.poll(everywhere, { timeout: 60_000 }).toContain('unsent');
  await there.page.waitForTimeout(5000);
  expect(leaked(await everywhere())).toEqual([]);
  expect(leaked(sent.join())).toEqual([]);
  await elsewhere.close();
  await context.close();
});

test('what a note shows goes though someone else is typing in it when its source is encrypted, and what they type stays', async ({ browser }) => {
  test.setTimeout(200_000);
  const { page, app, context, secret } = await before(browser, 'live-room');
  const bob = await newPerson(browser, 'live-room-bob');
  await bob.page.goto(CLIENT_ORIGIN);
  const host = (await uploadDoc(page, 'Host.md', Buffer.from(`Shows:\n\n${block('Secret.md#Plan')}\nEnd.\n`))).id;
  await open(page, app, host);
  await expect.poll(() => inAccount(page, host), { timeout: 30_000 }).toContain('hush-one');
  await shareWith(page, host, bob.email, 'editor');
  await bob.page.goto(`${CLIENT_ORIGIN}/?doc=shared:${host}`);
  await bob.app.ready();
  const theirs = bob.app;
  await expect.poll(() => theirs.text(), { timeout: 20_000 }).toContain('hush-one');
  let typing = true;
  const typed = (async () => {
    await theirs.focus();
    await theirs.press('ControlOrMeta+End');
    for (let k = 0; typing && k < 60; k++) {
      await theirs.type(` w${k}`);
      await bob.page.waitForTimeout(700);
    }
  })();
  // The owner has it open beside them, then leaves it to encrypt the other.
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('w1');
  await encrypt(page, app, secret, true);
  await bob.page.waitForTimeout(8000);
  typing = false;
  await typed;
  const refresh = () => page.evaluate(() => (window as unknown as { library: { refresh(): Promise<void> } }).library.refresh());
  const clean = async (typed: string): Promise<boolean> => {
    await refresh(); // (the owner's own device hears of it by itself too, in time)
    const text = await inAccount(page, host);
    return text.includes(typed) && !leaked(text).length;
  };
  await expect.poll(() => clean('w5'), { timeout: 60_000, intervals: [2000] }).toBe(true);
  // Bob still has it on screen, and each save there sends all of that: it is taken out again.
  await theirs.type(' zebra');
  await expect.poll(() => clean('zebra'), { timeout: 40_000, intervals: [2000] }).toBe(true);
  await bob.page.waitForTimeout(8000);
  await theirs.type(' giraffe');
  await expect.poll(() => clean('giraffe'), { timeout: 40_000, intervals: [2000] }).toBe(true);
  expect(await inAccount(page, host)).toContain('w5');
  await bob.context.close();
  await context.close();
});
