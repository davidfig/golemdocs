// Decrypting an encrypted folder into the vault folder for a session (docs/encrypted-folders.md), with a stand-in shell holding a small
// vault in memory: offered only on an unlocked encrypted folder in the desktop app, refused for a vault in a synced folder; its files are
// written readable for ai and other programs, what they change reaches the account encrypted, and locking takes the files out again.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { cloudDocs, newPerson } from '../collab/helpers';
import { vaultShell } from './vaultShell';

const vaultText = (page: Page, path: string) => page.evaluate((p) => (p in window.__vault ? new TextDecoder().decode(Uint8Array.from(atob(window.__vault[p]), (c) => c.charCodeAt(0))) : null), path);
const writeVault = (page: Page, path: string, text: string) =>
  page.evaluate(([p, t]) => void (window.__vault[p] = btoa(String.fromCharCode(...new TextEncoder().encode(t)))), [path, text] as const);
const vaultPaths = (page: Page) => page.evaluate(() => Object.keys(window.__vault).filter((p) => !p.startsWith('.')).sort());
const sidebar = (page: Page) => page.locator('.wm-files');

/** Encrypts the folder `name` from its menu in the Files pane, setting up the key. */
async function encryptFolder(page: Page, name: string): Promise<void> {
  await sidebar(page).locator('.wm-files-folder', { hasText: name }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: `Encrypt “${name}”?` }).getByRole('button', { name: 'Encrypt' }).click();
  await saveKey(page);
  // Done once it shows with its padlock (open, while unlocked).
  await expect(sidebar(page).locator('.wm-files-folder', { hasText: name }).locator('.wm-files-lock')).toHaveCount(1, { timeout: 30_000 });
}

/** Sets up the key. */
async function saveKey(page: Page): Promise<void> {
  const setup = page.getByRole('dialog', { name: 'Your Encryption Key' });
  const key = (await setup.locator('.wm-encryption-key').textContent())!;
  await setup.getByLabel('Paste the key again to confirm you saved it').fill(key);
  await setup.getByRole('button', { name: 'I saved it' }).click();
  await expect(setup).toHaveCount(0);
}

/** From now on the shell can't remove a file. */
const refuseRemovals = (page: Page) =>
  page.evaluate(() => {
    const { core } = (window as unknown as { __TAURI__: { core: { invoke(c: string, a?: object): Promise<unknown> } } }).__TAURI__;
    const { invoke } = core;
    core.invoke = (command, args) => (command === 'vault_remove' ? Promise.reject('Operation not permitted (os error 1)') : invoke(command, args));
  });

test('an encrypted folder decrypted into the vault: readable there, changes reach the account encrypted, and Lock takes it out', { tag: '@heavy' }, async ({ page, app }) => {
  await vaultShell(page, { 'Taxes/Return.md': '# Return\n\nThe secret number is 42.\n' });
  await app.goto('?doc=welcome');
  if (!(await sidebar(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' })).toHaveCount(1, { timeout: 30_000 });

  // Encrypted, the folder leaves the vault: its file goes, and a note stands in for it.
  await encryptFolder(page, 'Taxes');
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes (encrypted).md']);

  // Decrypt into vault folder…: the risks are said first; then the file is back, readable, and the note is gone.
  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Decrypt into vault folder…' }).click();
  const ask = page.getByRole('dialog', { name: 'Decrypt “Taxes” into your vault folder?' });
  await expect(ask.getByRole('listitem')).toHaveCount(3);
  await ask.getByRole('button', { name: 'Decrypt into vault folder' }).click();
  await expect.poll(() => vaultText(page, 'Taxes/Return.md'), { timeout: 30_000 }).toContain('The secret number is 42.');
  await expect.poll(() => vaultPaths(page)).toEqual(['Taxes/Return.md']);

  // An agent edits the file and adds one: the account gets both, encrypted.
  await writeVault(page, 'Taxes/Return.md', '# Return\n\nThe secret number is 43, an agent says.\n');
  await writeVault(page, 'Taxes/Notes.md', '# Notes\n\nWritten by an agent.\n');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 60_000 }).toBe(2);
  for (const doc of await cloudDocs(page)) {
    expect(doc.name.startsWith('gde1.')).toBe(true);
    const file = Buffer.from(await (await page.request.get(`/api/documents/${doc.id}`)).body());
    expect(file.subarray(0, 4).toString()).toBe('GDE1');
    expect(file.includes(Buffer.from('agent'))).toBe(false);
  }
  // And it opens in the app with the agent's change.
  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click();
  await sidebar(page).locator('.wm-files-file', { hasText: 'Return' }).click();
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('an agent says');

  // The menu now offers to stop; Lock does the same: the readable files leave the vault, the note comes back.
  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Stop decrypting in vault folder' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  await app.menu('File', 'Encryption', 'Lock encrypted documents');
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes (encrypted).md']);
});

/** Moves a file in the vault, as Finder or an agent's `mv` does. */
const moveVault = (page: Page, from: string, to: string) =>
  page.evaluate(([f, t]) => {
    window.__vault[t] = window.__vault[f];
    delete window.__vault[f];
  }, [from, to] as const);

/** The account's document whose name opens (in the app, through the Files pane) as `name`: by its id in the listing. */
const sealedDocs = async (page: Page) => (await cloudDocs(page)).map((d) => ({ ...d, sealed: d.name.startsWith('gde1.') }));

test('in a folder decrypted into the vault: a document moved in is encrypted, one moved out stays encrypted, and Lock takes out what the account has and names what it hasn’t', { tag: '@heavy' }, async ({ page, app }) => {
  // Alone it takes about 20 s; under a full run's load the move's encryption alone has taken over 30 s (twice, in the heavy pass).
  test.setTimeout(120_000);
  await vaultShell(page, { 'Taxes/Return.md': '# Return\n\nThe secret number is 42.\n', 'Plain.md': '# Plain\n\nNot secret yet.\n' });
  await app.goto('?doc=welcome');
  if (!(await sidebar(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' })).toHaveCount(1, { timeout: 30_000 });
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);
  await encryptFolder(page, 'Taxes');
  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Decrypt into vault folder…' }).click();
  await page.getByRole('dialog', { name: 'Decrypt “Taxes” into your vault folder?' }).getByRole('button', { name: 'Decrypt into vault folder' }).click();
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Plain.md', 'Taxes/Return.md']);

  // An ordinary document moved into the folder is encrypted, file, name and all, and stays where it was put.
  const plain = (await cloudDocs(page)).find((d) => !d.name.startsWith('gde1.'))!;
  await moveVault(page, 'Plain.md', 'Taxes/Plain.md');
  await expect.poll(async () => (await sealedDocs(page)).find((d) => d.id === plain.id)?.sealed, { timeout: 60_000 }).toBe(true);
  const file = Buffer.from(await (await page.request.get(`/api/documents/${plain.id}`)).body());
  expect(file.subarray(0, 4).toString()).toBe('GDE1');
  await expect.poll(() => vaultText(page, 'Taxes/Plain.md')).toContain('Not secret yet.');

  // One moved out stays encrypted in the account, and its file stays where it was put, readable, until the session ends.
  const returnId = (await cloudDocs(page)).find((d) => d.id !== plain.id)!.id;
  await moveVault(page, 'Taxes/Return.md', 'Return.md');
  await expect.poll(async () => { const d = (await cloudDocs(page)).find((x) => x.id === returnId); return d ? (d as { folderId?: string | null }).folderId === null : false; }, { timeout: 30_000 }).toBe(true);
  expect((await sealedDocs(page)).find((d) => d.id === returnId)?.sealed).toBe(true);
  await page.waitForTimeout(6000); // a few more of the vault's looks: the file is not taken away while the session lasts
  expect(await vaultText(page, 'Return.md')).toContain('The secret number is 42.');

  // Just before locking, an agent writes a document and leaves a file the vault doesn't sync.
  await writeVault(page, 'Taxes/Late.md', '# Late\n\nWritten a moment before locking.\n');
  await writeVault(page, 'Taxes/data.zip', 'not a document');
  await app.menu('File', 'Encryption', 'Lock encrypted documents');
  // The late document reached the account encrypted and its file is gone, and so is the file moved out. The zip is the only copy: it stays, and the person is told.
  await expect.poll(() => vaultPaths(page), { timeout: 60_000 }).toEqual(['Taxes (encrypted).md', 'Taxes/data.zip']);
  const left = page.getByRole('dialog', { name: 'Check Your Vault Folder' });
  await expect(left).toContainText('items: 1');
  await expect(left.getByRole('listitem')).toHaveText(['Taxes/data.zip']);
  await page.keyboard.press('Escape');
  await expect(left).toHaveCount(0);
  await page.waitForTimeout(6000); // a few more of the vault's looks: it stays, and is not told of again
  expect(await vaultText(page, 'Taxes/data.zip')).toBe('not a document');
  await expect(left).toHaveCount(0);
  const docs = await sealedDocs(page);
  expect(docs).toHaveLength(3);
  expect(docs.every((d) => d.sealed)).toBe(true);
});

/** `log.csv` in an encrypted folder decrypted into the vault. */
async function decryptedLog(page: Page, app: { goto(url: string): Promise<unknown>; menu(...path: string[]): Promise<unknown> }): Promise<void> {
  await vaultShell(page, { 'Taxes/log.csv': 'a,b\n' });
  await app.goto('?doc=welcome');
  if (!(await sidebar(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' })).toHaveCount(1, { timeout: 30_000 });
  await encryptFolder(page, 'Taxes');
  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Decrypt into vault folder…' }).click();
  await page.getByRole('dialog', { name: 'Decrypt “Taxes” into your vault folder?' }).getByRole('button', { name: 'Decrypt into vault folder' }).click();
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes/log.csv']);
}

test('Lock right after a file and its document both changed leaves nothing readable, and keeps both', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(120_000);
  await decryptedLog(page, app);
  // The document gets other text, sealed: what the file says now, which the vault saves; then the version before that is put back over it.
  const [doc] = await cloudDocs(page);
  const url = `/api/documents/${doc!.id}`;
  const first = await (await page.request.get(url)).body();
  await writeVault(page, 'Taxes/log.csv', 'a,b\n1,2\n');
  await expect.poll(async () => Buffer.compare(await (await page.request.get(url)).body(), first), { timeout: 30_000 }).not.toBe(0);
  await page.waitForTimeout(5000);
  expect(await page.evaluate(async ([to, bytes]) => (await fetch(to, { method: 'PUT', body: Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0)) })).status, [url, first.toString('base64')] as const)).toBe(200);
  await writeVault(page, 'Taxes/log.csv', 'a,b\n1,2\n3,4\n');
  await app.menu('File', 'Encryption', 'Lock encrypted documents');
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes (encrypted).md']);
  await page.waitForTimeout(6000);
  expect(await vaultPaths(page)).toEqual(['Taxes (encrypted).md']);
  const docs = await sealedDocs(page);
  expect(docs).toHaveLength(2);
  expect(docs.every((d) => d.sealed)).toBe(true);
});

test('a file that can’t be taken out at Lock: the person is told it is still readable', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(120_000);
  await decryptedLog(page, app);
  await refuseRemovals(page);
  await writeVault(page, 'Taxes/data.zip', 'not a document');
  await app.menu('File', 'Encryption', 'Lock encrypted documents');
  // It waits for a dialog the person is using, and an Enter meant for something else doesn't close it.
  await app.menu('Help', 'Keyboard Shortcuts');
  const other = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
  await expect(other).toBeVisible();
  const left = page.getByRole('dialog', { name: 'Check Your Vault Folder' });
  await page.waitForTimeout(12_000);
  await expect(left).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Nor does it take the keyboard from someone typing. (Find, which can stay open, doesn't hold it back.)
  await app.menu('Edit', 'Find');
  const find = page.getByRole('dialog', { name: 'Find' });
  await expect(find).toBeVisible();
  for (let i = 0; i < 12; i++) {
    await page.keyboard.type('x');
    await page.waitForTimeout(500);
    await expect(left).toHaveCount(0);
  }
  await expect(left).toBeVisible({ timeout: 10_000 });
  await expect(find).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(left).toBeVisible();
  // The document that isn't safe yet comes first, and a screen reader reads it all with the title.
  await expect(left.getByRole('listitem')).toHaveText(['Taxes/log.csv', 'Taxes/data.zip']);
  await expect(left).toHaveAccessibleDescription(/couldn’t be encrypted and removed.*Taxes\/log\.csv.*doesn’t sync these.*Taxes\/data\.zip/);
  // It holds the focus without a ring around the whole card, in High Contrast too.
  await page.evaluate(() => (document.documentElement.dataset.scheme = 'contrast'));
  await expect(left).toBeFocused();
  await expect(left).toHaveCSS('outline-style', 'none');
  // A sync that finds the same leaves its words be; one that finds more adds it.
  const list = await left.getByRole('list').first().elementHandle();
  await writeVault(page, 'Other.md', '# Other\n');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(2);
  await page.waitForTimeout(3000);
  expect(await list!.evaluate((el) => el.isConnected)).toBe(true);
  await writeVault(page, 'Taxes/more.zip', 'not a document');
  await expect(left.getByRole('listitem')).toHaveText(['Taxes/log.csv', 'Taxes/data.zip', 'Taxes/more.zip'], { timeout: 30_000 });
  await left.getByRole('button', { name: 'OK' }).click();
  await page.waitForTimeout(6000);
  await expect(left).toHaveCount(0);
});

test('the file of a document encrypted on its own that can’t be taken out is named with what can be done for it, not a folder to decrypt', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(120_000);
  await vaultShell(page, { 'Diary.md': '# Diary\n' });
  await app.goto('?doc=welcome');
  if (!(await sidebar(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  const file = sidebar(page).locator('.wm-files-file', { hasText: 'Diary' });
  await expect(file).toHaveCount(1, { timeout: 30_000 });
  await refuseRemovals(page);
  await file.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt…' }).click();
  await page.getByRole('dialog', { name: /^Encrypt “Diary/ }).getByRole('button', { name: 'Encrypt' }).click();
  await saveKey(page);
  // (Named once a second sync is refused too: another file has it sync now, not in a minute.)
  await expect.poll(async () => (await sealedDocs(page)).some((d) => d.sealed), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(6000);
  await writeVault(page, 'Other.md', '# Other\n');
  const left = page.getByRole('dialog', { name: 'Check Your Vault Folder' });
  await expect(left.getByRole('listitem')).toHaveText(['Diary.md'], { timeout: 60_000 });
  await expect(left).toContainText('tries again at each sync while your encrypted documents are unlocked');
  await expect(left).not.toContainText('decrypt the folder');
});

test('the notice of files left in the vault folder closes itself once they are gone', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(120_000);
  await decryptedLog(page, app);
  await writeVault(page, 'Taxes/data.zip', 'not a document');
  await app.menu('File', 'Encryption', 'Lock encrypted documents');
  const left = page.getByRole('dialog', { name: 'Check Your Vault Folder' });
  await expect(left.getByRole('listitem')).toHaveText(['Taxes/data.zip'], { timeout: 30_000 });
  await page.evaluate(() => void delete window.__vault['Taxes/data.zip']);
  await expect(left).toHaveCount(0, { timeout: 30_000 });
});

test('after a quit with the folder decrypted into the vault: the next start takes the documents out, keeps the only copy of a .zip, and says so', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(120_000);
  await vaultShell(page, { 'Taxes/log.csv': 'a,b\n', 'Taxes/data.zip': 'not a document' });
  await app.goto('?doc=welcome');
  if (!(await sidebar(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' })).toHaveCount(1, { timeout: 30_000 });
  await encryptFolder(page, 'Taxes');
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes (encrypted).md', 'Taxes/data.zip']);
  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Decrypt into vault folder…' }).click();
  await page.getByRole('dialog', { name: 'Decrypt “Taxes” into your vault folder?' }).getByRole('button', { name: 'Decrypt into vault folder' }).click();
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes/data.zip', 'Taxes/log.csv']);
  await page.waitForTimeout(6000); // the sync that wrote it has ended, and remembers the folder
  // The stand-in shell starts again with the files it was given, which are those there now; the keys are gone.
  await page.reload();
  const left = page.getByRole('dialog', { name: 'Check Your Vault Folder' });
  await expect(left.getByRole('listitem')).toHaveText(['Taxes/data.zip'], { timeout: 60_000 });
  expect(await vaultPaths(page)).toEqual(['Taxes (encrypted).md', 'Taxes/data.zip']);
  await left.getByRole('button', { name: 'OK' }).click();
});

test('a vault in a synced folder is refused, saying which service', async ({ page, app }) => {
  await vaultShell(page, { 'Taxes/Return.md': '# Return\n' }, { root: '/Users/someone/Library/CloudStorage/Dropbox/Vault' });
  await app.goto('?doc=welcome');
  if (!(await sidebar(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' })).toHaveCount(1, { timeout: 30_000 });
  await encryptFolder(page, 'Taxes');
  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Decrypt into vault folder…' }).click();
  const refused = page.getByRole('dialog', { name: 'Your Vault Folder Syncs' });
  await expect(refused).toContainText('Dropbox');
  await refused.getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes (encrypted).md']);
});

test('in a browser there is no vault, so no Decrypt into vault folder', { tag: '@heavy' }, async ({ browser }) => {
  const person = await newPerson(browser, 'no-vault');
  const { page, app } = person;
  await app.goto('?doc=welcome');
  await app.menu('File', 'Open…');
  const dashboard = page.locator('.wm-dashboard');
  await dashboard.getByRole('button', { name: 'New folder', exact: true }).click();
  const field = dashboard.getByRole('textbox', { name: 'Folder name' });
  await field.fill('Taxes');
  await field.press('Enter');
  await page.keyboard.press('Escape');
  if (!(await sidebar(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await encryptFolder(page, 'Taxes');
  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Decrypt folder…' })).toHaveCount(1);
  await expect(page.getByRole('menuitem', { name: 'Decrypt into vault folder…' })).toHaveCount(0);
  await person.context.close();
});
