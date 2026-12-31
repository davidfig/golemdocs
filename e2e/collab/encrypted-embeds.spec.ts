// An encrypted note embedded (`![[Secret]]`) in a note that is not encrypted is only a link there, locked or unlocked: shown once, its text
// would stay in the ordinary note's file, picture and search index, and on screen, after a lock (docs/encrypted-folders.md, *Embeds*).

import type { Page, Route } from '@playwright/test';
import { App, expect, test } from '../fixtures';
import { buildPng } from '../files/helpers';
import { clickPane, panes } from '../panes/helpers';
import { cloudDocs, newPerson, openCloud, roomOf, saveNewKey, secondDevice, shareWith, signInAs, unlockWith, unzip, uploadDoc } from './helpers';
import { slowPerson, SlowNetwork } from './slowNetwork';

const SECRET = 'The combination is 1234.';
const HUB = `![[Secret]]\n\nHub text.\n\n![[Middle]]\n\n![[Secret#Numbers]]\n\nLast line.\n`;

const file = (page: Page, name: string) => page.locator('.wm-files-file', { hasText: name });
/** All the account has of a document that it can read: its file's parts, and its search index. */
async function inAccount(page: Page, id: string): Promise<string> {
  const stored = Buffer.from(await (await page.request.get(`/api/documents/${id}`)).body());
  const parts = stored.subarray(0, 2).toString() === 'PK' ? unzip(stored) : { file: stored }; // (as it was uploaded, before a first save)
  const inner = 'document.docx' in parts ? unzip(parts['document.docx']!) : {};
  const index = await page.request.get(`/api/documents/${id}/index`);
  return [...Object.values(parts), ...Object.values(inner)].map((part) => part.toString('latin1')).join('\n') + (index.ok() ? await index.text() : '');
}
const picture = async (page: Page, id: string) => Buffer.from(await (await page.request.get(`/api/documents/${id}/thumbnail`)).body()).toString('base64');
/** Encrypts or decrypts a document from its menu in the Files sidebar. */
const encryption = async (page: Page, name: string, item: 'Encrypt' | 'Decrypt') => {
  await file(page, name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: `${item}…` }).click();
  await page.getByRole('dialog', { name: new RegExp(name) }).getByRole('button', { name: item, exact: true }).click();
};
/** Unlocks with the key, from the command. */
async function unlock(app: App, page: Page, key: string): Promise<void> {
  const asked = app.run('file.unlockEncrypted');
  await unlockWith(page, key);
  await asked;
}
/** Whether a document's name is sealed in the account. */
const sealed = async (page: Page, id: string) => !!(await cloudDocs(page)).find((d) => d.id === id)?.name.startsWith('gde1.');
/** The note's Markdown, as downloaded. */
const source = async (app: App) => (await app.download(() => app.menu('File', 'Download'))).text;
/** Everything the account has of the person's, readable: nothing in it says `secret`, and there are `count` documents (no conflicted copy). */
async function accountHides(page: Page, secret: RegExp, count: number): Promise<void> {
  const docs = await cloudDocs(page);
  expect(docs.map((d) => d.name)).toHaveLength(count);
  for (const { id } of docs) expect(await inAccount(page, id)).not.toMatch(secret);
}
/** Ctrl/Cmd+clicks the link the document starts with. */
async function followFirstLink(app: App, page: Page): Promise<void> {
  await app.focus();
  await app.press('ControlOrMeta+Home');
  await app.settle();
  const box = await page.evaluate(() => {
    const el = document.querySelector('#input')!.getBoundingClientRect();
    return { x: el.left, y: el.top, h: el.height };
  });
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.click(box.x + 12, box.y + Math.max(4, box.h / 2));
  await page.keyboard.up('ControlOrMeta');
}

/** All of them list the account's documents, and are answered together. */
async function hearTogether(devices: App[]): Promise<void> {
  const held: Route[] = [];
  for (const { page: at } of devices)
    await at.route(/\/api\/documents$/, (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      held.push(route);
    });
  for (const one of devices) {
    // Shown again, the sidebar lists the account.
    await one.run('view.filesPanel');
    await one.run('view.filesPanel');
  }
  await expect.poll(() => new Set(held.map((r) => r.request().frame().page())).size, { timeout: 20_000 }).toBe(devices.length);
  const answers = await Promise.all(held.map((r) => r.fetch()));
  await Promise.all(held.map((r, i) => r.fulfill({ response: answers[i]! })));
  for (const { page: at } of devices) await at.unroute(/\/api\/documents$/);
}

test('an encrypted note embedded in an ordinary one is a link, in what the account and others have too, and its text comes back when it is decrypted', { tag: '@heavy' }, async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, app, context } = await newPerson(browser, 'encrypted-embeds');
  const post = async (name: string, text: string) => (await uploadDoc(page, name, Buffer.from(text))).id;
  const linksId = await post('Links.md', '[[Nowhere]] is not written yet.\n');
  const secretId = await post('Secret.md', `# Secret\n\n${SECRET}\n\n## Numbers\n\nAnd 5678.\n`);
  const middleId = await post('Middle.md', 'Middle text.\n\n![[Secret]]\n');
  const hubId = await post('Hub.md', HUB);

  // Nothing encrypted yet: the note shows it, and so does what is saved of it.
  await openCloud(page, hubId);
  await expect.poll(() => app.text()).toContain(SECRET);
  expect(await app.text()).toContain('5678');
  await app.press('ControlOrMeta+End');
  await app.type(' Typed.');
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).toContain('Typed.');
  expect(await inAccount(page, hubId)).toContain('1234');
  let before = '';
  await expect.poll(async () => (before = await picture(page, hubId)).length, { timeout: 30_000 }).toBeGreaterThan(1000);

  // Encrypted while the note is open: a link there, at once, and in the account soon after, in its file, its index and its picture.
  await encryption(page, 'Secret', 'Encrypt');
  const key = await saveNewKey(page);
  await expect.poll(async () => (await cloudDocs(page)).find((d) => d.id === secretId)?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => app.text(), { timeout: 20_000 }).not.toMatch(/1234|5678/);
  const shown = await app.text();
  for (const kept of ['Secret', 'Hub text.', 'Middle text.', 'Typed.']) expect(shown).toContain(kept);
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).not.toMatch(/1234|5678/);
  await expect.poll(() => picture(page, hubId), { timeout: 30_000 }).not.toBe(before);
  // What was written is as it was.
  const downloaded = await app.download(() => app.menu('File', 'Download'));
  expect(downloaded.text).toContain('![[Secret]]\n\nHub text.\n\n![[Middle]]\n\n![[Secret#Numbers]]\n');

  // Opened again while unlocked, it is still a link; so it is for someone who opens the note with this person.
  await openCloud(page, hubId);
  await unlock(app, page, key);
  await expect.poll(() => app.text()).toContain('Hub text.');
  expect(await app.text()).not.toMatch(/1234|5678/);
  const bob = await newPerson(browser, 'encrypted-embeds-bob');
  await bob.page.goto('/?doc=welcome');
  await shareWith(page, hubId, bob.email, 'editor');
  await openCloud(bob.page, hubId);
  await expect.poll(() => bob.app.text(), { timeout: 30_000 }).toContain('Hub text.');
  expect(await bob.app.text()).not.toMatch(/1234|5678/);
  await bob.context.close();

  // Locked, nothing changes; following the link asks for the key, and opens the document then.
  expect(await app.run('file.lockEncrypted')).toBe(true);
  await app.idle();
  expect(await app.text()).not.toMatch(/1234|5678/);
  await followFirstLink(app, page);
  await unlockWith(page, key);
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain(SECRET);

  // A link that is no embed, to nothing there is, offers to make it, locked or not.
  expect(await app.run('file.lockEncrypted')).toBe(true);
  await openCloud(page, linksId);
  // (A click in the first fifth of a second after a document opens does nothing, on any link: it is clicked until it is answered.)
  await expect(async () => {
    await followFirstLink(app, page);
    await expect(page.getByRole('dialog').first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(page.getByRole('dialog', { name: 'Document not found' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Unlock Encrypted Documents' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Decrypted for good: its text is shown again in a note that is opened after that. (Not in the one Bob had open: its room, with the links, lasts half a minute more.)
  await openCloud(page, hubId);
  await unlock(app, page, key);
  await expect(file(page, 'Secret')).toHaveCount(1);
  expect(await app.text()).not.toMatch(/1234|5678/);
  await encryption(page, 'Secret', 'Decrypt');
  await expect.poll(() => sealed(page, secretId), { timeout: 30_000 }).toBe(false);
  await openCloud(page, middleId);
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain(SECRET);
  expect(await app.text()).toContain('5678');
  await context.close();
});

test('an encrypted note still shows the encrypted notes it embeds, and nothing of either is left when it is locked', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'encrypted-embeds-in');
  await uploadDoc(page, 'Secret.md', Buffer.from(`${SECRET}\n`));
  const diaryId = (await uploadDoc(page, 'Diary.md', Buffer.from('Diary text.\n\n![[Secret]]\n'))).id;
  await openCloud(page, diaryId);
  await expect.poll(() => app.text()).toContain(SECRET);
  await app.press('ControlOrMeta+Home');
  await app.type('My ');
  await expect.poll(() => inAccount(page, diaryId), { timeout: 30_000 }).toContain('1234');
  await encryption(page, 'Secret', 'Encrypt');
  const key = await saveNewKey(page);

  // The note itself encrypted, at once, while the other's text is still leaving it: it shows the other again, being closed with it.
  await encryption(page, 'Diary', 'Encrypt');
  await expect.poll(() => sealed(page, diaryId), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain(SECRET);
  expect(await app.text()).toContain('My Diary text.');
  // Saved as it shows both.
  await app.press('ControlOrMeta+Home');
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === `/api/documents/${diaryId}`, { timeout: 30_000 });
  await app.type('Now ');
  await saved;
  expect(await app.run('file.lockEncrypted')).toBe(true);
  await expect.poll(() => app.text(), { timeout: 20_000 }).not.toMatch(/Diary text|1234/);

  // Only the note decrypted, not open: what it showed of the other isn't in what the account can read.
  await unlock(app, page, key);
  await page.goto('/?doc=welcome');
  await app.ready();
  await unlock(app, page, key);
  await encryption(page, 'Diary', 'Decrypt');
  await expect.poll(() => sealed(page, diaryId), { timeout: 30_000 }).toBe(false);
  const readable = await inAccount(page, diaryId);
  expect(readable).toContain('Now My Diary text.');
  expect(readable).not.toContain('1234');
  await openCloud(page, diaryId);
  await expect.poll(() => app.text(), { timeout: 30_000 }).toMatch(/Now My Diary text\.\s+Secret/);
  await context.close();
});

test('encrypted while a note that embeds it is open with someone else, or in Page Grid, it is a link for both', { tag: '@heavy' }, async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, app, context } = await newPerson(browser, 'encrypted-embeds-room');
  await uploadDoc(page, 'Secret.md', Buffer.from(`${SECRET}\n`));
  await uploadDoc(page, 'Other.md', Buffer.from('Also 5678.\n'));
  await uploadDoc(page, 'Map.png', buildPng(60, 40));
  const hubId = (await uploadDoc(page, 'Hub.md', Buffer.from('![[Map.png]]\n\nHub text.\n\n![[Secret]]\n\n![[Other]]\n'))).id;
  await openCloud(page, hubId);
  await expect.poll(() => app.text()).toContain('5678');
  await app.press('ControlOrMeta+End');
  await app.type(' Typed.');
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).toContain('Typed.');
  const bob = await newPerson(browser, 'encrypted-embeds-guest');
  await bob.page.goto('/?doc=welcome');
  await shareWith(page, hubId, bob.email, 'editor');
  await openCloud(bob.page, hubId);
  await expect.poll(() => bob.app.text(), { timeout: 30_000 }).toContain(SECRET);
  const carol = await newPerson(browser, 'encrypted-embeds-viewer');
  await carol.page.goto('/?doc=welcome');
  await shareWith(page, hubId, carol.email, 'viewer');
  await openCloud(carol.page, hubId);
  await expect.poll(() => carol.app.text(), { timeout: 30_000 }).toContain(SECRET);
  await expect.poll(async () => (await roomOf(page))?.people.length, { timeout: 30_000 }).toBe(3);

  await encryption(page, 'Secret', 'Encrypt');
  await saveNewKey(page);
  await expect.poll(() => app.text(), { timeout: 30_000 }).not.toContain('1234');
  for (const one of [bob.app, carol.app]) await expect.poll(() => one.text(), { timeout: 30_000 }).not.toContain('1234');
  for (const one of [app, bob.app, carol.app]) expect(await one.text()).toMatch(/Hub text\.\s+Secret\s+Also 5678\./);
  await bob.context.close();
  await carol.context.close();

  await page.locator('#footer').getByRole('button', { name: 'Page Grid', exact: true }).click();
  await encryption(page, 'Other', 'Encrypt');
  await expect.poll(() => app.text(), { timeout: 30_000 }).toMatch(/Hub text\.\s+Secret\s+Other/);
  expect(await source(app)).toMatch(/^!\[\[Map\.png\]\]\n\nHub text\.\n\n!\[\[Secret\]\]\n\n!\[\[Other\]\]/);
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).not.toMatch(/1234|5678/);
  await context.close();
});

test('an encrypted picture embedded in an ordinary note is a link too, and its bytes leave that note', { tag: '@heavy' }, async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'encrypted-embeds-picture');
  const png = buildPng(120, 60);
  await uploadDoc(page, 'Map.png', png);
  const hubId = (await uploadDoc(page, 'Hub.md', Buffer.from('Hub text.\n\n![[Map.png]]\n'))).id;
  await openCloud(page, hubId);
  await expect.poll(() => app.text()).toContain('Hub text.');
  await app.press('ControlOrMeta+Home');
  await app.type('My ');
  // The picture's data, as stored in the note's file (its last 40 bytes would be any PNG's end).
  const bytes = png.subarray(-120, -40).toString('latin1');
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).toContain(bytes);
  expect(await app.text()).not.toContain('Map');

  await encryption(page, 'Map', 'Encrypt');
  await saveNewKey(page);
  await expect.poll(() => app.text(), { timeout: 30_000 }).toMatch(/My Hub text\.\s+Map\.png/);
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).not.toContain(bytes);
  await context.close();
});

test('the note is in the pane without the keyboard: its embed becomes a link there, and no copy of it is made', { tag: '@heavy' }, async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'encrypted-embeds-pane');
  const secretId = (await uploadDoc(page, 'Secret.md', Buffer.from(`${SECRET}\n`))).id;
  await uploadDoc(page, 'Map.png', buildPng(60, 40));
  const otherId = (await uploadDoc(page, 'Other.md', Buffer.from('Other text.\n'))).id;
  const hubId = (await uploadDoc(page, 'Hub.md', Buffer.from('Hub text.\n\n![[Map.png]]\n\n![[Secret]]\n'))).id;
  await openCloud(page, hubId);
  await expect.poll(() => app.text()).toContain('1234');
  await app.press('ControlOrMeta+Home');
  await app.type('My ');
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).toContain('1234');
  await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await clickPane(page, 1);
  await page.evaluate((id) => window.golem.doc.open(`cloud:${id}`), otherId);
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('Other text.');

  await encryption(page, 'Secret', 'Encrypt');
  await saveNewKey(page);
  await expect.poll(() => sealed(page, secretId), { timeout: 30_000 }).toBe(true);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await clickPane(page, 1);
  await app.press('ControlOrMeta+End');
  await app.type(' And more.');
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).not.toContain('1234');
  await expect.poll(() => inAccount(page, otherId), { timeout: 30_000 }).toContain('And more.');
  await accountHides(page, /1234/, 4);
  await clickPane(page, 0);
  await expect.poll(() => app.text()).toMatch(/^My Hub text\.\s+Secret\s*$/);
  await context.close();
});

test('two devices with the note open hear of it at the same moment: the embed is one link, in the source too, when it is encrypted and decrypted', { tag: '@heavy' }, async ({ browser }) => {
  test.setTimeout(240_000);
  const person = await newPerson(browser, 'encrypted-embeds-two');
  const { page, app } = person;
  const secretId = (await uploadDoc(page, 'Secret.md', Buffer.from(`${SECRET}\n`))).id;
  const hubId = (await uploadDoc(page, 'Hub.md', Buffer.from('Hub text.\n\n![[Secret]]\n\nEnd.\n'))).id;
  await openCloud(page, hubId);
  await expect.poll(() => app.text()).toContain('1234');
  await app.press('ControlOrMeta+Home');
  await app.type('My ');
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).toContain('My Hub text.');
  const { context, b } = await secondDevice(browser, person);
  await expect.poll(() => b.text(), { timeout: 30_000 }).toContain('1234');
  const devices = [app, b];
  const third = await browser.newContext();
  await signInAs(third, person.email);
  const c = new App(await third.newPage());
  await c.goto('?doc=welcome');

  await encryption(c.page, 'Secret', 'Encrypt');
  await saveNewKey(c.page);
  await expect.poll(() => sealed(page, secretId), { timeout: 30_000 }).toBe(true);
  await hearTogether(devices);
  for (const one of devices) await expect.poll(() => one.text(), { timeout: 30_000 }).not.toContain('1234');
  await page.waitForTimeout(1500);
  const written = 'My Hub text.\n\n![[Secret]]\n\nEnd.\n';
  for (const one of devices) expect(await source(one)).toBe(written);
  for (const one of devices) expect(await one.text()).toMatch(/^My Hub text\.\s+Secret\s+End\.\s*$/);

  await encryption(c.page, 'Secret', 'Decrypt');
  await expect.poll(() => sealed(page, secretId), { timeout: 30_000 }).toBe(false);
  await hearTogether(devices);
  await page.waitForTimeout(1500);
  for (const one of devices) expect(await source(one)).toBe(written);
  expect((await cloudDocs(page)).map((d) => d.name).sort()).toEqual(['Hub.md', 'Secret.md']);
  await third.close();
  await context.close();
});

test('Enter pressed beside an embedded picture while two devices on slow lines hide it: no text is lost, and the link is there once', { tag: '@heavy' }, async ({ browser }) => {
  test.setTimeout(240_000);
  const [line, otherLine] = [await SlowNetwork.start(), await SlowNetwork.start()];
  const person = await slowPerson(browser, line);
  const { page, app } = person;
  [line.line, otherLine.line] = [250, 150];
  const mapId = (await uploadDoc(page, 'Map.png', buildPng(60, 40))).id;
  const hubId = (await uploadDoc(page, 'Hub.md', Buffer.from('Start.\n\nBefore ![[Map.png]] after text.\n\nEnd.\n'))).id;
  await openCloud(page, hubId);
  await expect.poll(() => app.text()).toContain('after text');
  await app.press('ControlOrMeta+End');
  await app.type(' Typed.');
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).toContain('End. Typed.');
  const other = await slowPerson(browser, otherLine, person.email);
  const b = await openCloud(other.page, hubId);
  await expect.poll(async () => (await roomOf(page))?.people.length, { timeout: 30_000 }).toBe(2);
  await expect.poll(() => b.text(), { timeout: 30_000 }).toContain('after text');
  const third = await browser.newContext();
  await signInAs(third, person.email);
  const c = new App(await third.newPage());
  await c.goto('?doc=welcome');
  await encryption(c.page, 'Map', 'Encrypt');
  await saveNewKey(c.page);
  await expect.poll(() => sealed(page, mapId), { timeout: 30_000 }).toBe(true);

  // Before the picture: a line, and Enter, over and over, while both hear of it.
  await app.focus();
  await app.press('ControlOrMeta+Home');
  await app.press('ArrowDown');
  for (let i = 0; i < 'Before '.length; i++) await app.press('ArrowRight');
  let lines = 0;
  let heard = false;
  const hearing = hearTogether([app, b]).then(() => (heard = true));
  while (!heard || lines < 25) {
    await page.keyboard.type('L');
    await page.keyboard.press('Enter');
    lines++;
    await page.waitForTimeout(30);
  }
  await hearing;
  const wanted = new RegExp(`^Start\\.\\s+Before (L\\s+){${lines}}Map\\.png after text\\.\\s+End\\. Typed\\.\\s*$`);
  for (const one of [app, b]) await expect.poll(() => one.text(), { timeout: 30_000 }).toMatch(wanted);
  // What was said went the slow way.
  for (const { rooms } of [line, otherLine]) expect(rooms.opened > 0 && rooms.sent > 1 && rooms.received > 5, JSON.stringify(rooms)).toBe(true);
  await third.close();
  await person.context.close();
  await other.context.close();
  line.close();
  otherLine.close();
});

test('what a device that has not heard of it still shows in the room is hidden by the next that opens the note, for both', async ({ browser }) => {
  const person = await newPerson(browser, 'encrypted-embeds-idle');
  const { page, app } = person;
  const secretId = (await uploadDoc(page, 'Secret.md', Buffer.from(`${SECRET}\n`))).id;
  const hubId = (await uploadDoc(page, 'Hub.md', Buffer.from('Hub text.\n\n![[Secret]]\n\nEnd.\n'))).id;
  await openCloud(page, hubId);
  await expect.poll(() => app.text()).toContain('1234');
  await app.press('ControlOrMeta+Home');
  await app.type('My ');
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).toContain('My Hub text.');
  // From here on this device is told nothing of the account's documents.
  await page.route(/\/api\/documents$/, (route) => (route.request().method() === 'GET' ? route.abort() : route.continue()));
  const other = await browser.newContext();
  await signInAs(other, person.email);
  const c = new App(await other.newPage());
  await c.goto('?doc=welcome');
  await encryption(c.page, 'Secret', 'Encrypt');
  await saveNewKey(c.page);
  await expect.poll(() => sealed(c.page, secretId), { timeout: 30_000 }).toBe(true);
  expect(await app.text()).toContain('1234');
  await openCloud(c.page, hubId);
  await expect.poll(async () => (await roomOf(page))?.people.length, { timeout: 30_000 }).toBe(2);
  for (const one of [c, app]) await expect.poll(() => one.text(), { timeout: 30_000 }).toMatch(/^My Hub text\.\s+Secret\s+End\.\s*$/);
  await other.close();
  await person.context.close();
});

test('typing goes on where it was while an embed becomes a link, and Undo does not bring its text back', { tag: '@heavy' }, async ({ browser }) => {
  test.setTimeout(180_000);
  const person = await newPerson(browser, 'encrypted-embeds-typing');
  const { page, app, context } = person;
  const secretId = (await uploadDoc(page, 'Secret.md', Buffer.from(`${SECRET}\n`))).id;
  await uploadDoc(page, 'Map.png', buildPng(60, 40));
  const hubId = (await uploadDoc(page, 'Hub.md', Buffer.from('![[Secret]]\n\n![[Map.png]]\n\nEnd.\n'))).id;
  await openCloud(page, hubId);
  await expect.poll(() => app.text()).toContain('1234');
  await app.press('ControlOrMeta+End');
  // Encrypted on another device, so that nothing here takes the keyboard.
  const other = await browser.newContext();
  await signInAs(other, person.email);
  const c = new App(await other.newPage());
  await c.goto('?doc=welcome');
  await encryption(c.page, 'Secret', 'Encrypt');
  await saveNewKey(c.page);
  await expect.poll(() => sealed(page, secretId), { timeout: 30_000 }).toBe(true);
  await app.run('view.filesPanel');
  await app.press('ControlOrMeta+End');
  let typed = '';
  const listed = page.waitForResponse((r) => /\/api\/documents$/.test(r.url()) && r.request().method() === 'GET', { timeout: 30_000 });
  await page.evaluate(() => void window.golem.commands.run('view.filesPanel'));
  const until = Date.now() + 8_000;
  for (let i = 0; Date.now() < until; i++) {
    const word = ` w${i}`;
    typed += word;
    await page.keyboard.type(word, { delay: 15 });
  }
  await listed;
  await expect.poll(() => app.text(), { timeout: 20_000 }).toMatch(new RegExp(`^Secret\\s+End\\.${typed}\\s*$`));
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).not.toContain('1234');
  await expect.poll(async () => (await cloudDocs(page)).length).toBe(3); // no conflicted copy

  // Decrypted, shown again and deleted; encrypted again, and the deletion undone.
  await encryption(c.page, 'Secret', 'Decrypt');
  await expect.poll(() => sealed(page, secretId), { timeout: 30_000 }).toBe(false);
  await openCloud(page, hubId);
  await expect.poll(() => app.text(), { timeout: 20_000 }).toContain('1234');
  await app.press('ControlOrMeta+a');
  await app.press('Backspace');
  await expect.poll(async () => (await app.text()).trim()).toBe('');
  await encryption(page, 'Secret', 'Encrypt');
  await saveNewKey(page);
  await expect.poll(() => sealed(page, secretId), { timeout: 30_000 }).toBe(true);
  await app.settle();
  await clickPane(page, 0);
  await app.menu('Edit', 'Undo');
  await expect.poll(() => app.text(), { timeout: 20_000 }).toMatch(/^Secret\s+End\./);
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).toContain('End.');
  expect(await inAccount(page, hubId)).not.toContain('1234');
  expect(await app.run('file.lockEncrypted')).toBe(true);
  await app.idle();
  expect(await app.text()).not.toContain('1234');
  await other.close();
  await context.close();
});

test('an earlier version in the account that shows what is encrypted since opens as a new document with only the link', async ({ browser }) => {
  const person = await newPerson(browser, 'encrypted-embeds-version');
  const { page, app, context } = person;
  const secretId = (await uploadDoc(page, 'Secret.md', Buffer.from(`${SECRET}\n`))).id;
  const hubId = (await uploadDoc(page, 'Hub.md', Buffer.from('Hub text.\n\n![[Secret]]\n\nEnd.\n'))).id;
  await openCloud(page, hubId);
  await expect.poll(() => app.text()).toContain('1234');
  await app.press('ControlOrMeta+End');
  await app.type(' More.');
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).toContain('End. More.');
  expect(await page.evaluate(async (id) => (await fetch(`/api/documents/${id}/versions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Before' }) })).status, hubId)).toBeLessThan(300);
  await encryption(page, 'Secret', 'Encrypt');
  await saveNewKey(page);
  await expect.poll(() => sealed(page, secretId), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => inAccount(page, hubId), { timeout: 30_000 }).not.toContain('1234');
  await app.menu('File', 'Version History…');
  const dialog = page.getByRole('dialog', { name: 'Version History' });
  await dialog.getByRole('listitem').filter({ hasText: 'Before' }).filter({ hasText: 'In your account' }).getByRole('button', { name: /Open as New Document/ }).click();
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(3);
  await expect.poll(() => app.text(), { timeout: 20_000 }).toMatch(/^Hub text\.\s+Secret\s+End\. More\.\s*$/);
  const made = (await cloudDocs(page)).find((d) => d.id !== hubId && d.id !== secretId)!;
  expect(made.name).toMatch(/^Hub \(/);
  expect(await inAccount(page, made.id)).not.toContain('1234');
  const versions = (await (await page.request.get(`/api/documents/${made.id}/versions`)).json()) as { version: number }[];
  expect(versions).toHaveLength(0);
  await context.close();
});
