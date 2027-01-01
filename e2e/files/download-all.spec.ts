// File › Download All when some documents can't simply be read: encrypted and locked ones, ones that are only in the account, damaged
// ones and ones that don't arrive. The rest always come, and what was left out is said. (The plain cases are in download.spec.ts.)

import type { Page } from '@playwright/test';
import { cloudDocs, encryptOpenDocument, newPerson, saveNewKey, signedOutContext, signInAs, unlockWith } from '../collab/helpers';
import { App, expect, test } from '../fixtures';
import { CLIENT_ORIGIN } from '../ports.ts';
import { importFile, readZip, status, text, toastText, waitForSaved } from './helpers';

const headers = { origin: CLIENT_ORIGIN };
const question = (page: Page) => page.getByRole('dialog', { name: 'Include Encrypted Documents?' });
const downloadAll = (app: App) => app.menu('File', 'Download All (ZIP)');
const names = (bytes: Buffer) => readZip(bytes).map((f) => f.name).sort();

/** Signed out, with plain.md and an encrypted secret.md, locked (a reload locks). The key. */
async function lockedNote(page: Page, app: App): Promise<string> {
  await app.goto('?doc=welcome');
  await importFile(app, text('secret.md', 'the secret number is 42\n'));
  await waitForSaved(page, 'secret.md');
  const key = await encryptOpenDocument(page, app);
  await expect.poll(() => app.text().catch(() => ''), { timeout: 15_000 }).toContain('the secret number');
  await importFile(app, text('plain.md', 'nothing to hide\n'));
  await waitForSaved(page, 'plain.md');
  await app.goto('?doc=welcome');
  return key;
}

test('with an encrypted note locked, the rest still download, and it says how many were left out', async ({ browser }) => {
  const context = await signedOutContext(browser);
  const page = await context.newPage();
  const app = new App(page);
  await lockedNote(page, app);
  const zip = await app.download(async () => {
    await downloadAll(app);
    await expect(question(page)).toContainText('Encrypted documents: 1.');
    await question(page).getByRole('button', { name: 'Leave out' }).click();
  });
  expect(names(zip.bytes)).toEqual(['plain.md']);
  await expect.poll(() => status(page)).toBe('Downloaded your saved documents, but not all of them. Encrypted documents left out: 1.');
  await expect.poll(() => toastText(page)).toContain('Encrypted documents left out: 1.');
  // Cancel downloads nothing.
  let downloads = 0;
  page.on('download', () => downloads++);
  await downloadAll(app);
  await question(page).getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(1000);
  expect(downloads).toBe(0);
  await context.close();
});

test('the key is asked for once, and a wrong one is refused; with it, the encrypted note goes in as a readable file', async ({ browser }) => {
  const context = await signedOutContext(browser);
  const page = await context.newPage();
  const app = new App(page);
  const key = await lockedNote(page, app);
  const unlock = page.getByRole('dialog', { name: 'Unlock Encrypted Documents' });

  // A key with a typo in it is refused; giving up leaves the note out.
  const without = await app.download(async () => {
    await downloadAll(app);
    await question(page).getByRole('button', { name: 'Include' }).click();
    await unlock.getByLabel('Encryption key').fill(key.slice(0, -6) + (key.at(-6) === 'A' ? 'B' : 'A') + key.slice(-5));
    await unlock.getByRole('button', { name: 'Unlock' }).click();
    await expect(unlock.getByRole('alert')).toContainText('typo');
    await unlock.getByRole('button', { name: 'Cancel' }).click();
  });
  expect(names(without.bytes)).toEqual(['plain.md']);
  await expect.poll(() => status(page)).toContain('Encrypted documents left out: 1.');

  const zip = await app.download(async () => {
    await downloadAll(app);
    await question(page).getByRole('button', { name: 'Include' }).click();
    await unlockWith(page, key);
  });
  expect(names(zip.bytes)).toEqual(['plain.md', 'secret.md']);
  expect(readZip(zip.bytes).find((f) => f.name === 'secret.md')!.bytes.toString()).toContain('the secret number is 42');
  await expect.poll(() => status(page)).toBe('Downloaded all saved documents');

  // Unlocked now: still asked before readable copies are made, but not for the key.
  const again = await app.download(async () => {
    await downloadAll(app);
    await question(page).getByRole('button', { name: 'Leave out' }).click();
  });
  expect(names(again.bytes)).toEqual(['plain.md']);
  await context.close();
});

test('a damaged copy does not lose the rest: it is named', async ({ browser }) => {
  const context = await signedOutContext(browser);
  const page = await context.newPage();
  const app = new App(page);
  await app.goto('?doc=welcome');
  for (const name of ['good.md', 'broken.md']) {
    await importFile(app, text(name, `${name}\n`));
    await waitForSaved(page, name);
  }
  await app.goto('?doc=welcome');
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('word');
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction(['meta', 'bytes'], 'readwrite');
    const all = tx.objectStore('meta').getAll() as IDBRequest<{ id: string; name: string }[]>;
    all.onsuccess = () => tx.objectStore('bytes').delete(all.result.find((d) => d.name === 'broken.md')!.id);
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
  });
  const zip = await app.download(() => downloadAll(app));
  expect(names(zip.bytes)).toEqual(['good.md']);
  await expect(page.getByRole('dialog', { name: 'Not Everything Was Downloaded' })).toContainText('couldn’t be read or downloaded: “broken.md”');
  await context.close();
});

test('documents that are only in the account are downloaded too; one that doesn’t arrive is named, and offline they all are', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'all');
  await app.goto('?doc=welcome');
  for (const name of ['one.md', 'two.md']) expect((await page.request.post(`/api/documents?name=${name}`, { data: Buffer.from(`# ${name}\n`), headers })).status()).toBe(201);
  await app.goto('?doc=welcome');
  const all = await app.download(() => downloadAll(app));
  expect(names(all.bytes)).toEqual(['one.md', 'two.md']);
  expect(readZip(all.bytes).find((f) => f.name === 'one.md')!.bytes.toString()).toContain('# one.md');
  await expect.poll(() => status(page)).toBe('Downloaded all saved documents');

  const two = (await cloudDocs(page)).find((d) => d.name === 'two.md')!;
  await page.route(`**/api/documents/${two.id}`, (route) => route.fulfill({ status: 500, body: '{"error":"down"}' }));
  const some = await app.download(() => downloadAll(app));
  expect(names(some.bytes)).toEqual(['one.md']);
  const missing = page.getByRole('dialog', { name: 'Not Everything Was Downloaded' });
  await expect(missing).toContainText('“two.md”');
  await missing.getByRole('button', { name: 'OK' }).click();

  await context.setOffline(true);
  await downloadAll(app);
  await expect(missing).toContainText('Nothing was downloaded.');
  await expect(missing).toContainText('“one.md”');
  await context.close();
});

test('on another device, an encrypted folder’s documents come with their own names and folders, never the sealed ones', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'all-sealed');
  const { page, app } = person;
  await app.goto('?doc=welcome');
  const folder = async (name: string, parentId: string | null) => {
    const id = crypto.randomUUID();
    expect((await page.request.put(`/api/folders/${id}`, { data: { name, parentId }, headers })).status()).toBe(201);
    return id;
  };
  const taxes = await folder('Taxes', null);
  const year = await folder('Private year', taxes);
  expect((await page.request.post(`/api/documents?name=return.md&folder=${year}`, { data: Buffer.from('owed 42\n'), headers })).status()).toBe(201);
  await app.goto('?doc=welcome');
  await page.locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const key = await saveNewKey(page);
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);

  const context = await browser.newContext();
  await signInAs(context, person.email);
  const other = await context.newPage();
  const there = new App(other);
  await there.goto('?doc=welcome');
  await downloadAll(there);
  await question(other).getByRole('button', { name: 'Leave out' }).click();
  await expect.poll(() => status(other)).toBe('Nothing was downloaded. Encrypted documents left out: 1.');
  const zip = await there.download(async () => {
    await downloadAll(there);
    await question(other).getByRole('button', { name: 'Include' }).click();
    await unlockWith(other, key);
  });
  expect(names(zip.bytes)).toEqual(['Taxes/Private year/return.md']);
  expect(readZip(zip.bytes)[0]!.bytes.toString()).toContain('owed 42');
  await context.close();
  await person.context.close();
});

const missingDialog = (page: Page) => page.getByRole('dialog', { name: 'Not Everything Was Downloaded' });
const aboutDialog = (page: Page) => page.getByRole('dialog', { name: 'About Your Download' });
const UNREACHED = 'Your account couldn’t be reached: documents there may be missing, and others may be older versions.';
const addToAccount = async (page: Page, name: string, folder = '') =>
  expect((await page.request.post(`/api/documents?name=${name}${folder && `&folder=${folder}`}`, { data: Buffer.from(`# ${name}\n`), headers })).status()).toBe(201);
/** The account's list of documents (not one document). */
const LIST = /\/api\/documents(\?|$)/;

test('an account too slow to list is said, not taken for one with no documents', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'all-slow');
  await page.route(LIST, (route) => (route.request().method() === 'GET' ? undefined : route.fallback())); // never answered
  await app.goto('?doc=welcome');
  await downloadAll(app);
  await expect(aboutDialog(page)).toContainText(UNREACHED, { timeout: 20_000 });
  await expect(aboutDialog(page)).toContainText('Nothing was downloaded.');
  await context.close();
});

test('after the account could not be listed, Download All asks it again', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'all-again');
  await addToAccount(page, 'one.md');
  await page.route(LIST, (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, body: '{"error":"down"}' }) : route.fallback()));
  await app.goto('?doc=welcome');
  await page.waitForTimeout(1500); // the listing has failed by now
  await page.unroute(LIST);
  const zip = await app.download(() => downloadAll(app));
  expect(names(zip.bytes)).toEqual(['one.md']);
  await expect.poll(() => status(page)).toBe('Downloaded all saved documents');
  await context.close();
});

test('Cancel stops a download that nothing comes of, at once; asked for twice, it runs once', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'all-stop');
  await addToAccount(page, 'one.md');
  const one = (await cloudDocs(page))[0]!;
  await app.goto('?doc=welcome');
  let asked = 0;
  await page.route(`**/api/documents/${one.id}`, () => void asked++); // never answered
  await page.evaluate(() => {
    const golem = (window as unknown as { golem: { commands: { run(id: string): boolean } } }).golem;
    golem.commands.run('file.downloadAll');
    golem.commands.run('file.downloadAll');
  });
  const card = page.locator('.wm-progress', { hasText: 'Downloading documents…' });
  // Not for the first moment, so that a quick one doesn't flash it.
  await expect.poll(() => asked, { intervals: [20] }).toBe(1);
  expect(await card.count()).toBe(0);
  await expect(card.first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(card).toHaveCount(1);
  await card.getByRole('button', { name: 'Cancel' }).click();
  await expect(card).toHaveCount(0, { timeout: 2000 });
  expect(asked).toBe(1);
  // And it can be asked for again.
  await page.unroute(`**/api/documents/${one.id}`);
  expect(names((await app.download(() => downloadAll(app))).bytes)).toEqual(['one.md']);
  await context.close();
});

test('unlocked while offline, an encrypted folder’s subfolders have their own names in the ZIP', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'all-offline');
  await app.goto('?doc=welcome');
  const folder = async (name: string, parentId: string | null) => {
    const id = crypto.randomUUID();
    expect((await page.request.put(`/api/folders/${id}`, { data: { name, parentId }, headers })).status()).toBe(201);
    return id;
  };
  const taxes = await folder('Taxes', null);
  for (const year of ['Year one', 'Year two']) await addToAccount(page, 'return.md', await folder(year, taxes));
  await app.goto('?doc=welcome');
  const row = (name: string) => page.locator('.wm-files-folder', { hasText: name });
  await row('Taxes').click();
  // Opened, so this browser has a copy of each.
  for (const year of ['Year one', 'Year two']) {
    await row(year).click();
    await page.locator('.wm-files-file', { hasText: 'return' }).first().click();
    await expect.poll(() => app.text().catch(() => ''), { timeout: 15_000 }).toContain('return.md');
    await page.waitForTimeout(1500); // and written
    await row(year).click();
  }
  await row('Taxes').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const key = await saveNewKey(page);
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => d.name.startsWith('gde1.')).length, { timeout: 30_000 }).toBe(2);
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });
  await app.goto('?doc=welcome');
  await page.waitForTimeout(1500); // listed, locked
  await context.setOffline(true);
  const zip = await app.download(async () => {
    await downloadAll(app);
    await question(page).getByRole('button', { name: 'Include' }).click();
    await unlockWith(page, key);
  });
  expect(names(zip.bytes)).toEqual(['Taxes/Year one/return.md', 'Taxes/Year two/return.md']);
  await expect(aboutDialog(page)).toContainText(UNREACHED);
  await expect(missingDialog(page)).toHaveCount(0);
  await context.close();
});

/** Signed in, on a fresh load, with an encrypted folder Taxes › Private year holding return.md, locked. The key, and Private year's id. */
async function lockedFolder(page: Page, app: App): Promise<{ key: string; year: string }> {
  await app.goto('?doc=welcome');
  const taxes = crypto.randomUUID();
  const year = crypto.randomUUID();
  for (const [id, name, parentId] of [[taxes, 'Taxes', null], [year, 'Private year', taxes]] as const)
    expect((await page.request.put(`/api/folders/${id}`, { data: { name, parentId }, headers })).status()).toBe(201);
  await addToAccount(page, 'return.md', year);
  await app.goto('?doc=welcome');
  await page.locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const key = await saveNewKey(page);
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 30_000 });
  await app.goto('?doc=welcome');
  await page.waitForTimeout(1500); // listed, locked
  return { key, year };
}

test('the account’s list arriving while the question is open counts; the card shows while it is waited for', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'all-late');
  await lockedFolder(page, app);
  await addToAccount(page, 'late.md');
  let answer = (): void => undefined;
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(LIST, async (route) => {
    if (route.request().method() === 'GET') await held;
    await route.fallback();
  });
  await app.goto('?doc=welcome');
  await downloadAll(app);
  const card = page.locator('.wm-progress', { hasText: 'Downloading documents…' });
  await expect(card).toBeVisible({ timeout: 5000 });
  await expect(question(page)).toBeVisible({ timeout: 20_000 });
  await expect(card).toHaveCount(0);
  answer();
  await expect(page.locator('.wm-files-file', { hasText: 'late' })).toBeVisible();
  const zip = await app.download(() => question(page).getByRole('button', { name: 'Leave out' }).click());
  expect(names(zip.bytes)).toEqual(['late.md']);
  await expect.poll(() => status(page)).toBe('Downloaded your saved documents, but not all of them. Encrypted documents left out: 1.');
  await context.close();
});

test('after Download All with no list kept and no account, a new document in the encrypted folder is still encrypted', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'all-session');
  const { key, year } = await lockedFolder(page, app);
  await page.evaluate(() => localStorage.removeItem('wm.catalogue'));
  await page.route('**/api/**', (route) => route.abort());
  await downloadAll(app);
  await question(page).getByRole('button', { name: 'Include' }).click();
  await unlockWith(page, key);
  await aboutDialog(page).getByRole('button', { name: 'OK' }).click();
  // Saved into the folder by the app's own modules (the folder can't be opened in the lists until the account is listed again).
  const saved = await page.evaluate(async (folder) => {
    const module = (path: string) => import(/* @vite-ignore */ path) as Promise<{ saveSaved(input: object): Promise<{ name: string; encrypted?: boolean }> }>;
    const { name, encrypted } = await (await module('/src/storage/local.ts')).saveSaved({ name: 'new.md', bytes: new TextEncoder().encode('very private'), folderId: folder });
    return { sealed: name.startsWith('gde1.'), encrypted };
  }, year);
  expect(saved).toEqual({ sealed: true, encrypted: true });
  await context.close();
});
