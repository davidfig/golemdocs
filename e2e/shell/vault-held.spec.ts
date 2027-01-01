// Files that may be readable ones of an encrypted folder (docs/encrypted-folders.md, "Held files"), with the stand-in shell: after a quit
// with the folder decrypted into the vault, what is new is not sent until the person says what it is, and a file where a locked one goes is
// said to be there; changing the vault folder takes a decrypted folder out of the old one first.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { cloudDocs } from '../collab/helpers';
import { vaultShell } from './vaultShell';

const sidebar = (page: Page) => page.locator('.wm-files');
const vaultPaths = (page: Page) => page.evaluate(() => Object.keys(window.__vault).filter((p) => !p.startsWith('.')).sort());
/** The account's documents: the names of the readable ones, and how many are encrypted. */
const account = async (page: Page) => {
  const docs = await cloudDocs(page);
  const sealed = docs.filter((d) => d.name.startsWith('gde1.'));
  return { readable: docs.filter((d) => !sealed.includes(d)).map((d) => d.name).sort(), sealed: sealed.length };
};
/** The vault's looks at the folder and the account that a file would be sent in. */
const aFewLooks = (page: Page) => page.waitForTimeout(8000);

/** A vault with `Taxes/Return.md`, encrypted, and decrypted into the vault. Returns the key. */
async function decrypted(page: Page, app: { goto(url: string): Promise<unknown>; menu(...path: string[]): Promise<unknown> }): Promise<string> {
  await vaultShell(page, { 'Taxes/Return.md': '# Return\n\nThe secret number is 42.\n' });
  // What was in the vault at a quit (`quit`) is there at the next start.
  await page.addInitScript(() => {
    const kept = sessionStorage.getItem('e2e.vault');
    if (kept) window.__vault = JSON.parse(kept);
  });
  await app.goto('?doc=welcome');
  if (!(await sidebar(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  const folder = sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' });
  await expect(folder).toHaveCount(1, { timeout: 30_000 });
  await folder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const setup = page.getByRole('dialog', { name: 'Your Encryption Key' });
  const key = (await setup.locator('.wm-encryption-key').textContent())!;
  await setup.getByLabel('Paste the key again to confirm you saved it').fill(key);
  await setup.getByRole('button', { name: 'I saved it' }).click();
  await expect(folder.locator('.wm-files-lock')).toHaveCount(1, { timeout: 30_000 });
  await folder.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Decrypt into vault folder…' }).click();
  await page.getByRole('dialog', { name: 'Decrypt “Taxes” into your vault folder?' }).getByRole('button', { name: 'Decrypt into vault folder' }).click();
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes/Return.md']);
  await aFewLooks(page); // the sync that wrote it has ended
  return key;
}

/** The app ends as it is, `change` (moves by path, and new files by text) is made in the folder, and the app starts again. */
async function quit(page: Page, change: { move?: Record<string, string>; add?: Record<string, string> }): Promise<void> {
  await page.evaluate(({ move = {}, add = {} }) => {
    const vault = { ...window.__vault };
    for (const [from, to] of Object.entries(move)) {
      vault[to] = vault[from]!;
      delete vault[from];
    }
    for (const [path, text] of Object.entries(add)) vault[path] = btoa(text);
    sessionStorage.setItem('e2e.vault', JSON.stringify(vault));
  }, change);
  await page.reload();
}

const question = (page: Page) => page.getByRole('dialog', { name: 'Are These Files Part of an Encrypted Folder?' });
const vaultFolder = (page: Page) => page.getByRole('dialog', { name: 'Vault Folder' });

test('after a quit with the folder decrypted: a file moved out is put away, new ones are asked about, and go where the person says', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  const key = await decrypted(page, app);
  await quit(page, { move: { 'Taxes/Return.md': 'Elsewhere/Return.md' }, add: { 'Elsewhere/Agent notes.md': '# From the return\n', 'Shopping.md': '# Milk\n' } });

  // It comes up on its own, so an Enter meant for something else answers nothing; a screen reader reads its words with the title.
  await expect(question(page)).toBeVisible({ timeout: 60_000 });
  await expect(question(page)).toHaveAccessibleDescription(/may belong to an encrypted folder.*hasn’t added them to your documents/);
  await page.keyboard.press('Enter');
  const list = question(page).getByRole('list', { name: 'Files' });
  await expect(list.getByRole('checkbox')).toHaveCount(2);
  const notes = list.getByRole('checkbox', { name: 'Elsewhere/Agent notes.md' });
  await expect(notes).toBeChecked();
  expect(await vaultPaths(page)).toEqual(['Elsewhere/Agent notes.md', 'Shopping.md', 'Taxes (encrypted).md']);
  expect(await account(page)).toEqual({ readable: [], sealed: 1 });

  // One is ordinary: the other is asked about again. The key is asked for; not given, the question is back.
  await notes.focus();
  await page.keyboard.press('Space');
  await question(page).getByRole('button', { name: 'Add Without Encryption' }).click();
  await expect(list.getByRole('checkbox')).toHaveCount(1);
  await expect(notes).toBeChecked();
  const unlock = page.getByRole('dialog', { name: 'Enter Your Encryption Key' });
  await question(page).getByRole('button', { name: 'Encrypt into “Taxes”' }).click();
  await expect(unlock).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(unlock).toHaveCount(0);
  await question(page).getByRole('button', { name: 'Encrypt into “Taxes”' }).click();
  await unlock.locator('input[type=password]').fill(key);
  await unlock.getByRole('button', { name: 'Encrypt' }).click();
  await expect(question(page)).toHaveCount(0);
  await expect.poll(() => vaultPaths(page), { timeout: 60_000 }).toEqual(['Shopping.md', 'Taxes (encrypted).md']);
  await expect.poll(() => account(page), { timeout: 30_000 }).toEqual({ readable: ['Shopping.md'], sealed: 2 });
  await aFewLooks(page);
  await expect(question(page)).toHaveCount(0);
});

test('Later leaves the files held: counted beside the save status, asked about once at the next start, and answered in the Vault Folder dialog', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  await quit(page, { move: { 'Taxes/Return.md': 'Taxes 2/Return.md' }, add: { 'Taxes 2/New.md': '# New\n' } });
  await expect(question(page).getByRole('checkbox')).toHaveCount(1, { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await expect(question(page)).toHaveCount(0);
  await aFewLooks(page);
  await quit(page, {});
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes (encrypted).md', 'Taxes 2/New.md']);
  await expect(question(page)).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press('Escape');
  await aFewLooks(page);
  await aFewLooks(page);
  await expect(question(page)).toHaveCount(0);
  expect(await account(page)).toEqual({ readable: [], sealed: 1 });

  await page.locator('.wm-sync').first().click();
  await expect(page.getByText('Files in it that aren’t in your documents yet: 1.')).toBeVisible();
  await page.getByRole('button', { name: 'Show Them…' }).click();
  await expect(vaultFolder(page)).toContainText('Some files in the folder aren’t in your documents yet (items: 1).');
  await expect(vaultFolder(page)).toContainText('haven’t been added to your documents: Taxes 2/New.md.');
  await vaultFolder(page).getByRole('button', { name: 'Choose What to Do…' }).click();
  await question(page).getByRole('button', { name: 'Add Without Encryption' }).click();
  await expect.poll(() => account(page), { timeout: 60_000 }).toEqual({ readable: ['New.md'], sealed: 1 });
  await expect(vaultFolder(page).getByRole('button', { name: 'Choose What to Do…' })).toBeHidden({ timeout: 30_000 });
  await expect(vaultFolder(page)).toContainText('Up to date.');
});

test('nothing is held or asked after Lock and a quit; a file put where the locked folder goes is said to be there', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  await app.menu('File', 'Encryption', 'Lock encrypted documents');
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes (encrypted).md']);
  await aFewLooks(page);
  await quit(page, { add: { 'Shopping.md': '# Milk\n', 'Taxes/Late.md': '# Late\n' } });
  await expect.poll(() => account(page), { timeout: 60_000 }).toEqual({ readable: ['Shopping.md'], sealed: 1 });
  await app.menu('File', 'Vault Folder…');
  await expect(vaultFolder(page)).toContainText('where a locked encrypted folder goes, so they aren’t in your documents yet, and are readable: Taxes/Late.md.', { timeout: 30_000 });
  await expect(vaultFolder(page)).not.toContainText('Up to date');
  await aFewLooks(page);
  await expect(question(page)).toHaveCount(0);
  expect(await account(page)).toEqual({ readable: ['Shopping.md'], sealed: 1 });
});

test('changing the vault folder takes a decrypted folder out of the old one first, and keeps the folder while that can’t be done', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  // Notes what is in the vault when another folder would be chosen; while `stuck`, files can't be removed.
  await page.evaluate(() => {
    const w = window as unknown as { chosen: string[][]; stuck: boolean; __TAURI__: { core: { invoke(c: string, a?: object): Promise<unknown> } } };
    const { invoke } = w.__TAURI__.core;
    w.chosen = [];
    w.stuck = true;
    w.__TAURI__.core.invoke = async (command, args) => {
      if (command === 'vault_remove' && w.stuck) throw 'Operation not permitted (os error 1)';
      if (command === 'vault_choose') return void w.chosen.push(Object.keys(window.__vault).filter((p) => !p.startsWith('.'))), null;
      return invoke(command, args);
    };
  });
  const chosen = () => page.evaluate(() => (window as unknown as { chosen: string[][] }).chosen);
  await app.menu('File', 'Vault Folder…');
  await vaultFolder(page).getByRole('button', { name: 'Change Folder…' }).click();
  const left = page.getByRole('dialog', { name: 'Check Your Vault Folder' });
  await expect(left.getByRole('listitem')).toHaveText(['Taxes/Return.md'], { timeout: 60_000 });
  await left.getByRole('button', { name: 'OK' }).click();
  expect(await chosen()).toEqual([]);
  // Nor the next times, though the folder no longer counts as decrypted there.
  for (const button of ['Change Folder…', 'Stop Syncing']) {
    await app.menu('File', 'Vault Folder…');
    await vaultFolder(page).getByRole('button', { name: button }).click();
    await expect(left.getByRole('listitem')).toHaveText(['Taxes/Return.md'], { timeout: 60_000 });
    await left.getByRole('button', { name: 'OK' }).click();
  }
  expect(await chosen()).toEqual([]);
  await page.evaluate(() => void ((window as unknown as { stuck: boolean }).stuck = false));
  await expect.poll(() => vaultPaths(page), { timeout: 90_000 }).toEqual(['Taxes (encrypted).md']);

  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Decrypt into vault folder…' }).click();
  await page.getByRole('dialog', { name: 'Decrypt “Taxes” into your vault folder?' }).getByRole('button', { name: 'Decrypt into vault folder' }).click();
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes/Return.md']);
  await app.menu('File', 'Vault Folder…');
  await vaultFolder(page).getByRole('button', { name: 'Change Folder…' }).click();
  await expect.poll(chosen, { timeout: 60_000 }).toEqual([['Taxes (encrypted).md']]);
  // No folder was picked: it is decrypted there again.
  await expect.poll(() => vaultPaths(page), { timeout: 30_000 }).toEqual(['Taxes/Return.md']);
});

test('the notice of what is left comes before the question, never with it, and the Vault Folder dialog can ask while the question waits', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  await quit(page, { add: { 'Taxes/data.zip': 'not a document', 'Taxes/In place.md': '# In place\n', 'Shopping.md': '# Milk\n' } });
  const left = page.getByRole('dialog', { name: 'Check Your Vault Folder' });
  await expect(left.getByRole('listitem')).toHaveText(['Taxes/In place.md', 'Taxes/data.zip'], { timeout: 60_000 });
  await aFewLooks(page);
  await expect(question(page)).toHaveCount(0);
  await left.getByRole('button', { name: 'OK' }).click();
  // What the notice named is not asked about.
  await expect(question(page).getByRole('checkbox')).toHaveCount(1, { timeout: 30_000 });
  await expect(question(page).getByRole('checkbox', { name: 'Shopping.md' })).toBeChecked();
  await expect(left).toHaveCount(0);

  // Not answered at all: asked at the next start, where it waits while the Vault Folder dialog is open, whose button asks at once.
  await aFewLooks(page); // (that the notice was read is remembered)
  // Someone typing from the moment the page is there holds it back until the dialog is open, however long that takes.
  await page.addInitScript(() => {
    (window as unknown as { typing: number }).typing = window.setInterval(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })), 50);
  });
  await quit(page, {});
  // (Chosen before the vault has started, just after the page has loaded, it does nothing.)
  await expect(async () => {
    await app.menu('File', 'Vault Folder…');
    await expect(vaultFolder(page)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await page.evaluate(() => clearInterval((window as unknown as { typing: number }).typing));
  const choose = vaultFolder(page).getByRole('button', { name: 'Choose What to Do…' });
  await expect(choose).toBeVisible({ timeout: 60_000 });
  await aFewLooks(page);
  await expect(question(page)).toHaveCount(0);
  await choose.click();
  await question(page).getByRole('button', { name: 'Add Without Encryption' }).click();
  await expect.poll(() => account(page), { timeout: 60_000 }).toEqual({ readable: ['Shopping.md'], sealed: 1 });
  await page.keyboard.press('Escape');
  await expect(vaultFolder(page)).toHaveCount(0);
  await aFewLooks(page);
  await expect(question(page)).toHaveCount(0);
});

test('many files are summed up by folder, each opening to its files; ones that can’t be encrypted say why, and are not asked about again', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  const key = await decrypted(page, app);
  const add = Object.fromEntries([...Array.from({ length: 14 }, (_, i) => [`Agent/Note ${i + 1}.md`, `# Note ${i + 1}\n`]), ['Shopping.md', '# Milk\n']]);
  await quit(page, { add });
  await expect(question(page)).toBeVisible({ timeout: 60_000 });
  const agent = question(page).getByRole('checkbox', { name: 'Agent (files: 14)' });
  const loose = question(page).getByRole('checkbox', { name: 'Not in a folder (files: 1)' });
  await expect(question(page).getByRole('checkbox')).toHaveCount(2);
  await question(page).getByText('Show the files in “Agent”').focus();
  await page.keyboard.press('Enter');
  await expect(question(page).getByRole('checkbox')).toHaveCount(16);
  await question(page).getByRole('checkbox', { name: 'Agent/Note 1.md' }).uncheck();
  expect(await agent.evaluate((el: HTMLInputElement) => el.indeterminate)).toBe(true);
  await agent.click(); // all of them, then none
  await expect(question(page).getByRole('checkbox', { name: 'Agent/Note 1.md' })).toBeChecked();
  await agent.click();
  await expect(question(page).getByRole('checkbox', { name: 'Agent/Note 2.md' })).not.toBeChecked();

  // The one left can't be encrypted.
  await page.route('**/api/documents?*', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 507, json: { error: 'There is no room left' } }) : route.fallback()));
  await expect(loose).toBeChecked();
  await question(page).getByRole('button', { name: 'Encrypt into “Taxes”' }).click();
  const unlock = page.getByRole('dialog', { name: 'Enter Your Encryption Key' });
  await unlock.locator('input[type=password]').fill(key);
  await unlock.getByRole('button', { name: 'Encrypt' }).click();
  // (The rest are asked about.)
  await expect(question(page).getByRole('checkbox', { name: 'Agent (files: 14)' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText(/couldn’t be encrypted \(files: 1\)/).first()).toBeVisible({ timeout: 30_000 });
  await aFewLooks(page);
  await aFewLooks(page);
  await expect(question(page)).toHaveCount(0);
  expect(await vaultPaths(page)).toContain('Shopping.md');
  expect(await account(page)).toEqual({ readable: [], sealed: 1 });
});

test('with readable files left, Stop Syncing goes by what is still there offline, and says so when the folder can’t be reached', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  // `stuck`: files can't be removed. `away`: the folder is on a drive that isn't there.
  await page.evaluate(() => {
    const w = window as unknown as { stuck: boolean; away: boolean; forgot: number; __TAURI__: { core: { invoke(c: string, a?: object): Promise<unknown> } } };
    const { invoke } = w.__TAURI__.core;
    Object.assign(w, { stuck: true, away: false, forgot: 0 });
    w.__TAURI__.core.invoke = async (command, args) => {
      if (command === 'vault_remove' && w.stuck) throw 'Operation not permitted (os error 1)';
      if (w.away && /^vault_(check|scan|folders|read|write|remove)/.test(command)) throw 'No such file or directory (os error 2)';
      if (command === 'vault_forget') w.forgot++;
      return invoke(command, args);
    };
  });
  const forgot = () => page.evaluate(() => (window as unknown as { forgot: number }).forgot);
  const stop = async () => {
    await app.menu('File', 'Vault Folder…');
    await vaultFolder(page).getByRole('button', { name: 'Stop Syncing' }).click();
  };
  const left = page.getByRole('dialog', { name: 'Check Your Vault Folder' });
  await stop();
  await expect(left.getByRole('listitem')).toHaveText(['Taxes/Return.md'], { timeout: 60_000 });
  await left.getByRole('button', { name: 'OK' }).click();

  // Offline it is still known that the file is there.
  await page.route('**/api/documents*', (route) => route.abort());
  await stop();
  await expect(left.getByRole('listitem')).toHaveText(['Taxes/Return.md'], { timeout: 60_000 });
  await left.getByRole('button', { name: 'OK' }).click();
  await page.unroute('**/api/documents*');

  await page.evaluate(() => void ((window as unknown as { away: boolean }).away = true));
  await stop();
  await expect(left).toContainText('can’t reach your vault folder', { timeout: 60_000 });
  await expect(left).toContainText('No such file or directory');
  await left.getByRole('button', { name: 'Cancel' }).click();
  await expect(vaultFolder(page)).toHaveCount(0);
  expect(await forgot()).toBe(0);
  await stop();
  await left.getByRole('button', { name: 'Go On Anyway' }).click({ timeout: 60_000 });
  await expect.poll(forgot).toBe(1);
});
