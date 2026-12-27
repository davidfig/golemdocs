// Encrypted documents and folders (docs/encrypted-folders.md): a folder you already have is encrypted with a key you save, everything in it
// reaches the account sealed, versions included, and it stays locked until the key is entered; a single document can be encrypted too, and
// both decrypted again.

import type { Page } from '@playwright/test';
import { App, expect, test } from '../fixtures';
import { cloudDocs, newPerson, signInAs } from './helpers';
import { moveTo } from '../files/helpers';
import { CLIENT_ORIGIN } from '../ports.ts';

test('encrypt a folder you made: set up a key, lock, unlock with the key (not a mistyped one), decrypt again', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'encrypted');
  const { page, app } = person;
  await app.goto('?doc=welcome');
  await app.menu('File', 'Open…');
  const dashboard = page.locator('.wm-dashboard');

  // An ordinary folder, with a document written in it.
  await dashboard.getByRole('button', { name: 'New folder', exact: true }).click();
  const field = dashboard.getByRole('textbox', { name: 'Folder name' });
  await field.fill('Taxes');
  await field.press('Enter');
  const folder = dashboard.locator('article.wm-folder').filter({ hasText: 'Taxes' });
  await folder.getByRole('button', { name: /Taxes/ }).click();
  await dashboard.getByRole('button', { name: 'New document', exact: true }).first().click();
  await app.type('the secret number is 42');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  const [plain] = await cloudDocs(page);
  expect(plain!.name.startsWith('gde1.')).toBe(false);

  // Encrypt folder…: asked first, then the key is made and has to be saved.
  await page.locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const setup = page.getByRole('dialog', { name: 'Your Encryption Key' });
  const key = (await setup.locator('.wm-encryption-key').textContent())!;
  expect(key).toMatch(/^golem-key-1-/);
  await setup.getByRole('button', { name: 'I saved it' }).click();
  await expect(setup.getByRole('alert')).toHaveText('That isn’t the same key.');
  await setup.getByLabel('Paste the key again to confirm you saved it').fill(key);
  await setup.getByRole('button', { name: 'I saved it' }).click();
  await expect(setup).toHaveCount(0);

  // The account has the folder encrypted (its own name readable), and the document sealed: name, file and every version.
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  const folders = (await (await page.request.get('/api/folders')).json()) as { name: string; encrypted?: boolean; wrappedKey?: string }[];
  expect(folders[0]).toMatchObject({ name: 'Taxes', encrypted: true });
  expect(folders[0]!.wrappedKey).toBeTruthy();
  const [doc] = await cloudDocs(page);
  const file = Buffer.from(await (await page.request.get(`/api/documents/${doc!.id}`)).body());
  expect(file.subarray(0, 4).toString()).toBe('GDE1');
  expect(file.includes(Buffer.from('secret'))).toBe(false);
  const versions = (await (await page.request.get(`/api/documents/${doc!.id}/versions`)).json()) as { sealed?: boolean }[];
  expect(versions.every((v) => v.sealed)).toBe(true);
  // The document was open: it is open again, encrypted.
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('the secret number is 42');

  // Lock: the document closes; the folder keeps its name and closes in the Files sidebar (it would list only "Encrypted document").
  const taxesRow = page.locator('.wm-files-folder', { hasText: 'Taxes' });
  await expect(taxesRow).toHaveAttribute('aria-expanded', 'true');
  await taxesRow.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Lock encrypted documents' }).click();
  await expect(taxesRow).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.wm-files-file', { hasText: 'Encrypted document' })).toHaveCount(0);
  await expect.poll(() => app.text()).not.toContain('secret');

  // Opening the folder asks for the key: something that isn't one, and a mistyped one, are refused, saying which.
  await taxesRow.click();
  const unlock = page.getByRole('dialog', { name: 'Unlock Encrypted Documents' });
  const keyField = unlock.getByLabel('Encryption key');
  await keyField.fill('golem-key-1-nonsense');
  await unlock.getByRole('button', { name: 'Unlock' }).click();
  await expect(unlock.getByRole('alert')).toHaveText('That isn’t an encryption key. Keys start with golem-key-1-.');
  const typo = key.slice(0, -6) + (key.at(-6) === 'A' ? 'B' : 'A') + key.slice(-5);
  await keyField.fill(typo);
  await unlock.getByRole('button', { name: 'Unlock' }).click();
  await expect(unlock.getByRole('alert')).toContainText('typo');
  await keyField.fill(key);
  await unlock.getByRole('button', { name: 'Unlock' }).click();
  await expect(unlock).toHaveCount(0);
  // Unlocked, the folder opens and its document reads again.
  await expect(taxesRow).not.toContainText('Encrypted');
  // Until the list has caught up with the key, a click on the folder asks for it again.
  await expect(taxesRow.locator('.wm-files-unlocked')).toBeVisible({ timeout: 15_000 });
  if ((await taxesRow.getAttribute('aria-expanded')) !== 'true') await taxesRow.click();
  await page.locator('.wm-files-file').filter({ hasNotText: 'Encrypted document' }).last().click();
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('the secret number is 42');

  // Edited and saved, its name stays as it is in the Files sidebar: every name shown on the way is noted, and none is sealed or a placeholder.
  const name = (await page.locator('.wm-files-file[aria-current]').first().textContent())!;
  await page.evaluate(() => {
    const seen = ((window as unknown as { namesSeen: string[] }).namesSeen = [] as string[]);
    const note = () => {
      for (const row of document.querySelectorAll('.wm-files-file')) if (!seen.includes(row.textContent!)) seen.push(row.textContent!);
    };
    note();
    new MutationObserver(note).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === `/api/documents/${doc!.id}`, { timeout: 30_000 });
  await app.type(' and more');
  await saved;
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await page.waitForTimeout(500);
  const names = await page.evaluate(() => (window as unknown as { namesSeen: string[] }).namesSeen);
  expect(names).toContain(name);
  expect(names.filter((n) => n.includes('gde1.') || n.includes('Encrypted document'))).toEqual([]);

  // Decrypt folder…: the server can read it again.
  await page.locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Decrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Decrypt “Taxes”?' }).getByRole('button', { name: 'Decrypt' }).click();
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(false);
  const back = Buffer.from(await (await page.request.get(`/api/documents/${doc!.id}`)).body());
  expect(back.subarray(0, 4).toString()).not.toBe('GDE1');

  // A reload ends the session; nothing is encrypted now, so nothing is locked.
  await page.reload();
  await app.ready();
  await expect(page.locator('.wm-files-file', { hasText: 'Encrypted document' })).toHaveCount(0);
  await person.context.close();
});

test('encrypt a single document from the File menu, and lock it', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'encrypted-doc');
  const { page, app } = person;
  await app.blank();
  await app.type('just this one');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await app.menu('File', 'Encryption', 'Encrypt document…');
  await page.getByRole('dialog', { name: /^Encrypt “/ }).getByRole('button', { name: 'Encrypt' }).click();
  const setup = page.getByRole('dialog', { name: 'Your Encryption Key' });
  const key = (await setup.locator('.wm-encryption-key').textContent())!;
  await setup.getByLabel('Paste the key again to confirm you saved it').fill(key);
  await setup.getByRole('button', { name: 'I saved it' }).click();
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('just this one');
  // A reload locks it: the document that was open asks for the key, then opens again (not "no longer saved").
  await page.reload();
  const unlock = page.getByRole('dialog', { name: 'Unlock Encrypted Documents' });
  await unlock.getByLabel('Encryption key').fill(key);
  await unlock.getByRole('button', { name: 'Unlock' }).click();
  await expect(unlock).toHaveCount(0);
  await app.ready();
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('just this one');
  // Locked, it shows in the Files pane as an encrypted document.
  await app.menu('File', 'Encryption', 'Lock encrypted documents');
  await expect(page.locator('.wm-files-file', { hasText: 'Encrypted document' })).toHaveCount(1);

  // Encrypting something else while locked says there is a key already, one for everything, and takes it.
  await app.menu('File', 'New');
  await app.type('another one');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await app.menu('File', 'Encryption', 'Encrypt document…');
  await page.getByRole('dialog', { name: /^Encrypt “/ }).getByRole('button', { name: 'Encrypt' }).click();
  const existing = page.getByRole('dialog', { name: 'Enter Your Encryption Key' });
  await expect(existing).toContainText('one key for everything you encrypt, not one for each document or folder');
  await page.screenshot({ path: test.info().outputPath('existing-key.png') });
  await existing.getByRole('button', { name: 'Cancel' }).click();
  await expect(existing).toHaveCount(0);

  // Its key lost: deleted for good, nothing encrypted is left, so the next thing encrypted gets a new key, without a reload.
  const files = page.locator('.wm-files');
  await page.locator('.wm-files-file', { hasText: 'Encrypted document' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.wm-files-file', { hasText: 'Encrypted document' })).toHaveCount(0);
  await files.getByRole('button', { name: 'Trash', exact: true }).click();
  await files.getByRole('button', { name: 'Empty Trash' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(files.getByText('The trash is empty.')).toBeVisible({ timeout: 15_000 });
  await app.menu('File', 'New');
  await app.type('a second one');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await app.menu('File', 'Encryption', 'Encrypt document…');
  await page.getByRole('dialog', { name: /^Encrypt “/ }).getByRole('button', { name: 'Encrypt' }).click();
  await expect(setup.locator('.wm-encryption-key')).toHaveText(/^golem-key-1-/);
  expect(await setup.locator('.wm-encryption-key').textContent()).not.toBe(key);
  await page.screenshot({ path: test.info().outputPath('setup-key.png') });
  await person.context.close();
});

test('moving a document out of an encrypted folder in the app asks, then decrypts it; Cancel leaves it encrypted where it was', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'encrypted-move');
  const { page, app } = person;
  await app.goto('?doc=welcome');
  await app.menu('File', 'Open…');
  const dashboard = page.locator('.wm-dashboard');
  await dashboard.getByRole('button', { name: 'New folder', exact: true }).click();
  const field = dashboard.getByRole('textbox', { name: 'Folder name' });
  await field.fill('Taxes');
  await field.press('Enter');
  await dashboard.locator('article.wm-folder').filter({ hasText: 'Taxes' }).getByRole('button', { name: /Taxes/ }).click();
  await dashboard.getByRole('button', { name: 'New document', exact: true }).first().click();
  await app.type('moving out');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });

  const folderRow = page.locator('.wm-files-folder', { hasText: 'Taxes' });
  await folderRow.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const setup = page.getByRole('dialog', { name: 'Your Encryption Key' });
  await setup.getByLabel('Paste the key again to confirm you saved it').fill((await setup.locator('.wm-encryption-key').textContent())!);
  await setup.getByRole('button', { name: 'I saved it' }).click();
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  const [doc] = await cloudDocs(page);
  const folderOf = async () => ((await cloudDocs(page)).find((d) => d.id === doc!.id) as { folderId?: string | null } | undefined)?.folderId;
  const inFolder = await folderOf();
  expect(inFolder).toBeTruthy();

  // Move… to the top level: asked first; Cancel leaves it encrypted, where it was.
  const moveOut = async () => {
    if (!(await page.locator('.wm-files-file').first().isVisible())) await folderRow.click();
    await page.locator('.wm-files-file').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move…' }).click();
    await moveTo(page, 'Documents');
    return page.getByRole('dialog', { name: /out of the encrypted folder\?$/ });
  };
  await (await moveOut()).getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(2000);
  expect(await folderOf()).toBe(inFolder);
  expect((await cloudDocs(page))[0]!.name.startsWith('gde1.')).toBe(true);

  // Decrypt and move: moved to the top level, and readable again.
  await (await moveOut()).getByRole('button', { name: 'Decrypt and move' }).click();
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(false);
  expect(await folderOf()).toBeNull();
  const file = Buffer.from(await (await page.request.get(`/api/documents/${doc!.id}`)).body());
  expect(file.subarray(0, 4).toString()).not.toBe('GDE1');
  await person.context.close();
});

test('encrypting a folder offers to delete for good what was deleted from it before, still readable in Trash', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'encrypted-trash');
  const { page, app } = person;
  await app.goto('?doc=welcome');
  await app.menu('File', 'Open…');
  const dashboard = page.locator('.wm-dashboard');
  await dashboard.getByRole('button', { name: 'New folder', exact: true }).click();
  const field = dashboard.getByRole('textbox', { name: 'Folder name' });
  await field.fill('Diary');
  await field.press('Enter');
  await dashboard.locator('article.wm-folder').filter({ hasText: 'Diary' }).getByRole('button', { name: /Diary/ }).click();
  await dashboard.getByRole('button', { name: 'New document', exact: true }).first().click();
  await app.type('dear diary');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  // Deleted while the folder was ordinary: in the account's trash, readable.
  const [doc] = await cloudDocs(page);
  expect((await page.request.delete('/api/documents', { data: { ids: [doc!.id] }, headers: { origin: CLIENT_ORIGIN } })).ok()).toBe(true);
  const trash = async () => (await (await page.request.get('/api/trash')).json()) as { id: string; folderId?: string | null }[];
  expect((await trash()).map((d) => d.id)).toEqual([doc!.id]);

  await page.locator('.wm-files-folder', { hasText: 'Diary' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Diary”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const setup = page.getByRole('dialog', { name: 'Your Encryption Key' });
  const key = (await setup.locator('.wm-encryption-key').textContent())!;
  await setup.getByLabel('Paste the key again to confirm you saved it').fill(key);
  await setup.getByRole('button', { name: 'I saved it' }).click();

  // Encrypting doesn't reach the trash: it says so, and Delete Forever deletes what is there for good.
  const offer = page.getByRole('dialog', { name: 'Readable in Trash' });
  await expect(offer).toBeVisible({ timeout: 30_000 });
  await expect(offer).toContainText('Diary');
  await expect(offer).toContainText('documents: 1');
  await offer.getByRole('button', { name: 'Delete Forever' }).click();
  await expect(offer).toHaveCount(0);
  await expect.poll(async () => (await trash()).length, { timeout: 15_000 }).toBe(0);
  await person.context.close();
});

test('an open encrypted document that becomes a conflicted copy shows its readable name, and keeps it when saved again', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'encrypted-conflict');
  const { page, app, context } = person;
  await app.blank();
  await app.type('mine');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await app.menu('File', 'Encryption', 'Encrypt document…');
  await page.getByRole('dialog', { name: /^Encrypt “/ }).getByRole('button', { name: 'Encrypt' }).click();
  const setup = page.getByRole('dialog', { name: 'Your Encryption Key' });
  await setup.getByLabel('Paste the key again to confirm you saved it').fill((await setup.locator('.wm-encryption-key').textContent())!);
  await setup.getByRole('button', { name: 'I saved it' }).click();
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('mine');
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  const [doc] = await cloudDocs(page);
  const earlier = Buffer.from(await (await page.request.get(`/api/documents/${doc!.id}`)).body());

  // Another computer saves its own version (played by a save of an earlier sealed file) while an edit here can't be sent.
  await app.press('ControlOrMeta+End');
  await app.type(' and more');
  await expect.poll(async () => Buffer.compare(Buffer.from(await (await page.request.get(`/api/documents/${doc!.id}`)).body()), earlier), { timeout: 30_000 }).not.toBe(0);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await context.setOffline(true);
  await app.type(' while offline');
  await page.waitForTimeout(3000); // saved in this browser, not sent
  const elsewhere = await page.request.put(`/api/documents/${doc!.id}`, { data: earlier, headers: { origin: CLIENT_ORIGIN, 'content-type': 'application/octet-stream' } });
  expect(elsewhere.ok(), await elsewhere.text()).toBe(true);
  await context.setOffline(false);
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);

  await expect(page).toHaveTitle(/^Document1 \(conflicted copy\)/, { timeout: 15_000 });
  await expect(page.locator('body')).not.toContainText('gde1.');
  await page.screenshot({ path: test.info().outputPath('conflict-1.png') });
  // Saved again, it keeps that name.
  await app.type(' again');
  await expect(page.locator('.wm-sync')).not.toHaveAttribute('data-state', 'saved');
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await page.waitForTimeout(3000); // the library is listed again, with the name the account has now
  await expect(page).toHaveTitle(/^Document1 \(conflicted copy\)/);
  await expect(page.locator('.wm-files-file', { hasText: 'Document1 (conflicted copy)' })).toHaveCount(1);
  await expect(page.locator('body')).not.toContainText('gde1.');
  await page.screenshot({ path: test.info().outputPath('conflict-2.png') });
  await person.context.close();
});

/** Enters the key where it is asked for. */
async function unlockWith(page: Page, key: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: 'Unlock Encrypted Documents' });
  await dialog.getByLabel('Encryption key').fill(key, { timeout: 15_000 });
  await dialog.getByRole('button', { name: 'Unlock' }).click();
  await expect(dialog).toHaveCount(0);
}

for (const locked of [false, true])
  test(`an encrypted document renamed while offline keeps that name, readable, when it was decrypted on another device${locked ? ', and this one was locked' : ''}`, { tag: '@heavy' }, async ({ browser }) => {
    const person = await newPerson(browser, 'encrypted-renamed' + (locked ? '-locked' : ''));
    const { page, app, context } = person;
    await app.blank();
    await app.type('mine');
    await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
    await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
    await app.menu('File', 'Encryption', 'Encrypt document…');
    await page.getByRole('dialog', { name: /^Encrypt “/ }).getByRole('button', { name: 'Encrypt' }).click();
    const setup = page.getByRole('dialog', { name: 'Your Encryption Key' });
    const key = (await setup.locator('.wm-encryption-key').textContent())!;
    await setup.getByLabel('Paste the key again to confirm you saved it').fill(key);
    await setup.getByRole('button', { name: 'I saved it' }).click();
    await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
    await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('mine');
    await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
    const [doc] = await cloudDocs(page);

    // This device goes offline, and the document is renamed on it.
    await context.setOffline(true);
    const title = page.getByRole('textbox', { name: 'Document name' });
    await title.fill('Taxes 2026');
    await title.press('Enter');
    await page.waitForTimeout(2000); // kept in this browser, not sent
    if (locked) await app.menu('File', 'Encryption', 'Lock encrypted documents');

    // Another device decrypts it.
    const other = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    await signInAs(other, person.email);
    const second = await other.newPage();
    await second.goto('?doc=welcome');
    const b = new App(second);
    await b.ready();
    await b.menu('File', 'Encryption', 'Unlock encrypted documents…');
    await unlockWith(second, key);
    await second.locator('.wm-files-file', { hasText: 'Document1' }).click();
    await expect.poll(() => b.text().catch(() => ''), { timeout: 30_000 }).toContain('mine');
    await b.menu('File', 'Encryption', 'Decrypt document…');
    await second.getByRole('dialog', { name: /^Decrypt “/ }).getByRole('button', { name: 'Decrypt' }).click();
    await expect.poll(async () => (await cloudDocs(second))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(false);

    // Back online, and changed: the new name and the change reach the account readable, and stay so on both devices.
    await context.setOffline(false);
    const names = async () => (await cloudDocs(second)).map((d) => d.name);
    if (!locked) await expect.poll(names, { timeout: 40_000 }).toEqual(['Taxes 2026.docx']);
    else {
      await page.goto(`${CLIENT_ORIGIN}/?doc=cloud:${doc!.id}`);
      await unlockWith(page, key);
    }
    await expect.poll(() => app.text().catch(() => ''), { timeout: 30_000 }).toContain('mine');
    await app.focus();
    await app.type('more ');
    await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
    await expect.poll(async () => Buffer.from(await (await second.request.get(`/api/documents/${doc!.id}`)).body()).subarray(0, 4).toString(), { timeout: 30_000 }).not.toBe('GDE1');
    await expect.poll(names, { timeout: 30_000 }).toEqual(['Taxes 2026.docx']);
    await expect(page).toHaveTitle(/^Taxes 2026/, { timeout: 30_000 });
    await second.reload(); // it has been idle: listed afresh
    for (const p of [page, second]) {
      await expect(p.locator('.wm-files-file', { hasText: 'Taxes 2026' })).toHaveCount(1, { timeout: 30_000 });
      await expect(p.locator('.wm-files-file')).toHaveCount(1);
      await expect(p.locator('body')).not.toContainText('gde1.');
    }
    await other.close();
    await context.close();
  });

/** A person with one document, encrypted with a key set up here (docs/encrypted-folders.md); the key is returned. */
async function encryptOpenDocument(page: Page, app: App): Promise<string> {
  await app.menu('File', 'Encryption', 'Encrypt document…');
  await page.getByRole('dialog', { name: /^Encrypt “/ }).getByRole('button', { name: 'Encrypt' }).click();
  return saveNewKey(page);
}

/** The first key: shown, saved and pasted back. Its text. */
async function saveNewKey(page: Page): Promise<string> {
  const setup = page.getByRole('dialog', { name: 'Your Encryption Key' });
  const key = (await setup.locator('.wm-encryption-key').textContent())!;
  await setup.getByLabel('Paste the key again to confirm you saved it').fill(key);
  await setup.getByRole('button', { name: 'I saved it' }).click();
  await expect(setup).toHaveCount(0);
  return key;
}

test('a version kept here under an earlier encryption key opens from Version History with that key, after a new one is set up', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'encrypted-earlier-key');
  const { page, app, context } = person;
  await app.blank();
  await app.type('written under the first key');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  const firstKey = await encryptOpenDocument(page, app);
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('written under');
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  const [doc] = await cloudDocs(page);
  // A version of it, kept on this device.
  await app.menu('File', 'Version History…');
  const history = page.getByRole('dialog', { name: 'Version History' });
  await history.getByRole('textbox', { name: 'Name this version' }).fill('First');
  await history.getByRole('button', { name: 'Save Version' }).click();
  await expect(history.locator('.wm-history-name-text')).toHaveText(['First', 'First']); // here and in the account, readable
  // Locked while the dialog is open, and asking to delete one (the idle lock does it too): the names go.
  await history.getByRole('button', { name: /^Delete/ }).first().click();
  const asking = page.getByRole('alertdialog', { name: 'Delete this version?' });
  await expect(asking).toContainText('First');
  expect(await app.run('file.lockEncrypted')).toBe(true);
  await expect(history.locator('.wm-history-name-text')).toHaveText(['Encrypted name', 'Encrypted name']);
  await expect(asking).toHaveCount(0);
  await page.goto('about:blank'); // this device is put away

  // Another device decrypts it, so nothing is encrypted any more, and encrypts something else: that sets up a new key.
  const other = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  await signInAs(other, person.email);
  const second = await other.newPage();
  await second.goto('?doc=welcome');
  const b = new App(second);
  await b.ready();
  await b.menu('File', 'Encryption', 'Unlock encrypted documents…');
  await unlockWith(second, firstKey);
  await second.locator('.wm-files-file', { hasText: 'Document1' }).click();
  await expect.poll(() => b.text().catch(() => ''), { timeout: 30_000 }).toContain('written under');
  await b.menu('File', 'Encryption', 'Decrypt document…');
  await second.getByRole('dialog', { name: /^Decrypt “/ }).getByRole('button', { name: 'Decrypt' }).click();
  await expect.poll(async () => (await cloudDocs(second))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(false);
  await second.goto('?doc=welcome'); // a new session, with no key
  await b.ready();
  await b.blank();
  await b.type('something else');
  await expect.poll(async () => (await cloudDocs(second)).length, { timeout: 30_000 }).toBe(2);
  await expect(second.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  const secondKey = await encryptOpenDocument(second, b);
  expect(secondKey).not.toBe(firstKey);
  await expect.poll(async () => (await cloudDocs(second)).filter((d) => d.name.startsWith('gde1.')).length, { timeout: 30_000 }).toBe(1);

  // The first device again, unlocked with the new key only: the account's document opens.
  await page.goto(`?doc=cloud:${doc!.id}`);
  await expect(page.getByRole('dialog', { name: 'Unlock Encrypted Documents' })).toBeVisible({ timeout: 30_000 });
  await unlockWith(page, secondKey);
  await expect.poll(() => app.text().catch(() => ''), { timeout: 30_000 }).toContain('written under');
  // The version kept here asks for the key it was kept with, and says when another is entered.
  await app.menu('File', 'Version History…');
  await expect(history.locator('.wm-history-row', { hasText: 'On this device' }).last().locator('.wm-history-name-text')).toHaveText('Encrypted name');
  await expect(history).not.toContainText('gde1.');
  await history.locator('.wm-history-row', { hasText: 'On this device' }).last().getByRole('button', { name: /^Open as New Document/ }).click();
  const ask = page.getByRole('dialog', { name: 'Unlock Encrypted Documents' });
  await expect(ask).toContainText('Enter the encryption key you were using when it was saved.');
  await ask.getByLabel('Encryption key').fill(secondKey);
  await ask.getByRole('button', { name: 'Unlock' }).click();
  await expect(ask).toContainText('That key doesn’t open');
  await unlockWith(page, firstKey);
  await expect(history).toHaveCount(0, { timeout: 15_000 });
  await expect(page).toHaveTitle(/^Document1 \(.+\)/, { timeout: 15_000 });
  await expect.poll(() => app.text().catch(() => ''), { timeout: 30_000 }).toContain('written under the first key');
  await other.close();
  await context.close();
});

test('a version of an encrypted document opened as a new document is encrypted too, here and in the account', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'encrypted-version-copy');
  await app.blank();
  await app.type('kept private');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  const key = await encryptOpenDocument(page, app);
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('kept private');
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  const [original] = await cloudDocs(page);
  await app.menu('File', 'Version History…');
  const history = page.getByRole('dialog', { name: 'Version History' });
  await history.getByRole('textbox', { name: 'Name this version' }).fill('First');
  await history.getByRole('button', { name: 'Save Version' }).click();
  await history.locator('.wm-history-row', { hasText: 'On this device' }).last().getByRole('button', { name: /^Open as New Document/ }).click();
  await expect(history).toHaveCount(0, { timeout: 15_000 });
  await expect(page).toHaveTitle(/^Document1 \(.+\)/, { timeout: 15_000 });
  await expect.poll(() => app.text().catch(() => ''), { timeout: 30_000 }).toContain('kept private');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  // What the account got: its name and its file sealed.
  const made = (await cloudDocs(page)).find((d) => d.id !== original!.id)!;
  const file = await (await page.request.get(`/api/documents/${made.id}`)).body();
  expect({ name: made.name.slice(0, 5), file: file.subarray(0, 4).toString('latin1') }).toEqual({ name: 'gde1.', file: 'GDE1' });
  // Said by its readable name, and locked like any other encrypted document after a reload.
  await expect(page.locator('body')).not.toContainText('gde1.');
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Unlock Encrypted Documents' })).toBeVisible({ timeout: 30_000 });
  await unlockWith(page, key);
  await expect.poll(() => app.text().catch(() => ''), { timeout: 30_000 }).toContain('kept private');
  // The account's own version of the first document does the same.
  await page.goto(`?doc=cloud:${original!.id}`);
  await expect(page.getByRole('dialog', { name: 'Unlock Encrypted Documents' })).toBeVisible({ timeout: 30_000 });
  await unlockWith(page, key);
  await expect.poll(() => app.text().catch(() => ''), { timeout: 30_000 }).toContain('kept private');
  await app.menu('File', 'Version History…');
  await history.locator('.wm-history-row', { hasText: 'In your account' }).first().getByRole('button', { name: /^Open as New Document/ }).click();
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(3);
  expect((await cloudDocs(page)).every((d) => d.name.startsWith('gde1.'))).toBe(true);
  await expect(history).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('body')).not.toContainText('gde1.');
  await context.close();
});

test('a version of a document in an encrypted folder opens as a new document beside it, encrypted', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'encrypted-version-folder');
  const dashboard = page.locator('.wm-dashboard');
  await app.goto('?doc=welcome');
  await app.menu('File', 'Open…');
  await dashboard.getByRole('button', { name: 'New folder', exact: true }).click();
  const field = dashboard.getByRole('textbox', { name: 'Folder name' });
  await field.fill('Taxes');
  await field.press('Enter');
  await dashboard.locator('article.wm-folder').filter({ hasText: 'Taxes' }).getByRole('button', { name: /Taxes/ }).click();
  await dashboard.getByRole('button', { name: 'New document', exact: true }).first().click();
  await app.type('kept private');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await page.locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  await saveNewKey(page);
  await expect.poll(async () => (await cloudDocs(page))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => app.text().catch(() => ''), { timeout: 15_000 }).toContain('kept private');
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  await app.menu('File', 'Version History…');
  const history = page.getByRole('dialog', { name: 'Version History' });
  await history.getByRole('textbox', { name: 'Name this version' }).fill('First');
  await history.getByRole('button', { name: 'Save Version' }).click();
  await history.locator('.wm-history-row', { hasText: 'On this device' }).last().getByRole('button', { name: /^Open as New Document/ }).click();
  await expect(history).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);
  const docs = (await (await page.request.get('/api/documents')).json()) as { name: string; folderId: string | null }[];
  expect(docs.every((d) => d.name.startsWith('gde1.'))).toBe(true);
  expect(docs[0]!.folderId).toBeTruthy();
  expect(docs[1]!.folderId).toBe(docs[0]!.folderId);
  await context.close();
});

test('a version kept here of a document encrypted on another device meanwhile opens as an encrypted document, beside it', async ({ browser }) => {
  const person = await newPerson(browser, 'encrypted-version-elsewhere');
  const { page, app, context } = person;
  await app.blank();
  await app.type('kept private');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  const [doc] = await cloudDocs(page);
  await app.menu('File', 'Version History…');
  const history = page.getByRole('dialog', { name: 'Version History' });
  await history.getByRole('textbox', { name: 'Name this version' }).fill('First');
  await history.getByRole('button', { name: 'Save Version' }).click();
  await expect(history.locator('.wm-history-row', { hasText: 'On this device' }).first()).toBeVisible();

  // Another device encrypts it, and moves it into a folder, while this one is offline (it is refused while the document is open here online).
  await context.setOffline(true);
  const other = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  await signInAs(other, person.email);
  const second = await other.newPage();
  await second.goto(`?doc=cloud:${doc!.id}`);
  const b = new App(second);
  await expect.poll(() => b.text().catch(() => ''), { timeout: 30_000 }).toContain('kept private');
  const key = await encryptOpenDocument(second, b);
  await expect.poll(async () => (await cloudDocs(second))[0]?.name.startsWith('gde1.'), { timeout: 30_000 }).toBe(true);
  const headers = { origin: CLIENT_ORIGIN };
  const folder = { id: crypto.randomUUID() as string, name: 'Papers', parentId: null, createdAt: Date.now(), updatedAt: Date.now() };
  const made = await second.request.put('/api/folders', { headers, data: { folders: [folder] } });
  expect(made.ok(), await made.text()).toBe(true);
  const moved = await second.request.patch(`/api/documents/${doc!.id}`, { headers, data: { folderId: folder.id } });
  expect(moved.ok(), await moved.text()).toBe(true);

  await context.setOffline(false);
  await history.locator('.wm-history-row', { hasText: 'On this device' }).first().getByRole('button', { name: /^Open as New Document/ }).click();
  await unlockWith(page, key);
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBeGreaterThan(1);
  await page.waitForTimeout(3000); // anything else on its way
  const docs = (await (await page.request.get('/api/documents')).json()) as { name: string; folderId: string | null }[];
  expect(docs.map((d) => d.name.slice(0, 5))).toEqual(docs.map(() => 'gde1.'));
  expect(docs.map((d) => d.folderId)).toEqual(docs.map(() => folder.id));
  await other.close();
  await context.close();
});

test('a version kept here opens as a new document although its document was deleted on another device meanwhile', async ({ browser }) => {
  const { page, app, context } = await newPerson(browser, 'version-of-deleted');
  await app.blank();
  await app.type('worth keeping');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await expect(page.locator('.wm-sync')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 });
  const [doc] = await cloudDocs(page);
  await app.menu('File', 'Version History…');
  const history = page.getByRole('dialog', { name: 'Version History' });
  await history.getByRole('textbox', { name: 'Name this version' }).fill('First');
  await history.getByRole('button', { name: 'Save Version' }).click();
  await expect(history.locator('.wm-history-row', { hasText: 'On this device' }).first()).toBeVisible();
  const deleted = await page.request.delete(`/api/documents/${doc!.id}`, { headers: { origin: CLIENT_ORIGIN } });
  expect(deleted.ok(), await deleted.text()).toBe(true);
  await history.locator('.wm-history-row', { hasText: 'On this device' }).first().getByRole('button', { name: /^Open as New Document/ }).click();
  await expect(history).toHaveCount(0, { timeout: 15_000 });
  await expect(page).toHaveTitle(/^Document1 \(.+\)/, { timeout: 15_000 });
  await expect.poll(() => app.text().catch(() => ''), { timeout: 30_000 }).toContain('worth keeping');
  await context.close();
});
