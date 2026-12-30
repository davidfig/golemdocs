// Signing out and Clear Local Data with an encrypted folder decrypted into the vault (docs/encrypted-folders.md, "Signing out"), with the
// stand-in shell: its files are put away first; ones that must stay are named, and the person goes on or not; and nobody else gets them.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { cloudDocs, signInAs, signOutContext, uniqueEmail } from '../collab/helpers';
import { vaultShell } from './vaultShell';

type App = { goto(url: string): Promise<unknown>; menu(...path: string[]): Promise<unknown> };
interface Fake {
  /** Files can't be removed; the folder is on a drive that isn't there; how often the folder was let go of, and another asked for. */
  stuck: boolean;
  away: boolean;
  /** The disk is full: nothing can be written. */
  full: boolean;
  forgot: number;
  chose: number;
}

const sidebar = (page: Page) => page.locator('.wm-files');
const vaultPaths = (page: Page) => page.evaluate(() => Object.keys(window.__vault).filter((p) => !p.startsWith('.')).sort());
const aFewLooks = (page: Page) => page.waitForTimeout(8000);
const left = (page: Page) => page.getByRole('dialog', { name: 'Check Your Vault Folder' });
const vaultFolder = (page: Page) => page.getByRole('dialog', { name: 'Vault Folder' });
const fake = (page: Page, change: Partial<Fake>) => page.evaluate((c) => void Object.assign((window as unknown as { fake: Fake }).fake, c), change);
const put = (page: Page, path: string, text: string) => page.evaluate(([p, t]) => void (window.__vault[p!] = btoa(t!)), [path, text]);
const signedIn = (page: Page) => expect(page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'true', { timeout: 30_000 });
const signedOut = (page: Page) => expect(page.locator('.wm-account')).toHaveAttribute('data-signed-in', 'false', { timeout: 30_000 });

async function signOut(page: Page): Promise<void> {
  await page.locator('.wm-account').click();
  await page.locator('.wm-sync-panel').getByRole('button', { name: 'Sign out' }).click();
}

async function clearData(page: Page, app: App): Promise<void> {
  await app.menu('File', 'Clear Local Data…');
  await page.getByRole('dialog', { name: 'Clear Local Data' }).getByRole('button', { name: 'Delete Everything' }).click();
}

/** What was in the vault when the account was signed out of. */
async function atSignOut(page: Page): Promise<string[][]> {
  const seen: string[][] = [];
  await page.route('**/api/auth/logout', async (route) => {
    seen.push(await vaultPaths(page));
    await route.continue();
  });
  return seen;
}

/** The app with this vault, which stays as it is over a reload. Returns the account's email. */
async function start(page: Page, app: App, files: Record<string, string>, guest = false): Promise<string> {
  const email = await vaultShell(page, files);
  if (guest) {
    await page.context().clearCookies({ name: 'session' });
    await signOutContext(page.context());
  }
  await page.addInitScript(() => {
    const kept = sessionStorage.getItem('e2e.vault');
    if (kept) window.__vault = JSON.parse(kept);
    window.addEventListener('pagehide', () => sessionStorage.setItem('e2e.vault', JSON.stringify(window.__vault)));
    const w = window as unknown as { fake: Fake; __TAURI__: { core: { invoke(c: string, a?: object): Promise<unknown> } } };
    const { invoke } = w.__TAURI__.core;
    w.fake = { stuck: false, away: false, full: false, forgot: 0, chose: 0 };
    w.__TAURI__.core.invoke = async (command, args) => {
      if (command === 'vault_remove' && w.fake.stuck) throw 'Operation not permitted (os error 1)';
      if (command === 'vault_write_base64' && w.fake.full && !(args as { path: string }).path.startsWith('.')) throw 'No space left on device (os error 28)';
      if (w.fake.away && /^vault_(check|scan|folders|read|write|remove)/.test(command)) throw 'No such file or directory (os error 2)';
      if (command === 'vault_forget') w.fake.forgot++;
      if (command === 'vault_choose') w.fake.chose++;
      return invoke(command, args);
    };
  });
  await app.goto('?doc=welcome');
  if (!(await sidebar(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  return email;
}

/** `start` with `Taxes/Return.md`, encrypted, and decrypted into the vault. */
async function decrypted(page: Page, app: App, guest = false): Promise<string> {
  const email = await start(page, app, { 'Taxes/Return.md': '# Return\n\nThe secret number is 42.\n' }, guest);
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
  return email;
}

test('signing out puts a decrypted folder away first, with what was just written in it', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  const email = await decrypted(page, app);
  const seen = await atSignOut(page);
  await put(page, 'Taxes/Just made.md', '# Just made\n');
  await signOut(page);
  await signedOut(page);
  expect(seen).toEqual([['Taxes (encrypted).md']]);
  await expect(left(page)).toHaveCount(0);
  await signInAs(page.context(), email);
  await page.context().clearCookies({ name: 'dev_signed_out' });
  await page.reload();
  await signedIn(page);
  const names = (await cloudDocs(page)).map((d) => d.name);
  expect([names.length, names.every((name) => name.startsWith('gde1.'))]).toEqual([2, true]);
});

test('Clear Local Data, signed in, puts a decrypted folder away first', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  const seen = await atSignOut(page);
  await clearData(page, app);
  await signedOut(page);
  expect(seen).toEqual([['Taxes (encrypted).md']]);
});

test('files that can’t be put away are named before signing out: Cancel stays signed in; going on leaves them, and another account doesn’t get them', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(240_000);
  const email = await decrypted(page, app);
  const seen = await atSignOut(page);
  await put(page, 'Taxes/data.zip', 'not a document');
  await fake(page, { stuck: true });
  await signOut(page);
  await expect(left(page).getByRole('listitem')).toHaveText(['Taxes/Return.md', 'Taxes/data.zip'], { timeout: 60_000 });
  await left(page).getByRole('button', { name: 'Cancel' }).click();
  await aFewLooks(page);
  await expect(left(page)).toHaveCount(0);
  await signedIn(page);
  expect(seen).toEqual([]);

  await signOut(page);
  await expect(left(page)).toContainText('Taxes/Return.md', { timeout: 60_000 });
  await expect(left(page)).toContainText('Taxes/data.zip');
  await left(page).getByRole('button', { name: 'Go On Anyway' }).click();
  await signedOut(page);
  const kept = ['Taxes (encrypted).md', 'Taxes/Return.md', 'Taxes/data.zip'];
  expect(seen).toEqual([kept]);

  const as = async (who: string) => {
    await signInAs(page.context(), who);
    await page.context().clearCookies({ name: 'dev_signed_out' });
    await page.reload();
    await signedIn(page);
  };
  await as(uniqueEmail('other'));
  await aFewLooks(page);
  await aFewLooks(page);
  expect([await cloudDocs(page), await vaultPaths(page)]).toEqual([[], kept]);
  await app.menu('File', 'Vault Folder…');
  await expect(vaultFolder(page)).toContainText('This folder belongs to another account.');
  await page.keyboard.press('Escape');

  // The first account again: the file its document holds is put away, as after a quit.
  await as(email);
  await expect.poll(() => vaultPaths(page), { timeout: 60_000 }).toEqual(['Taxes (encrypted).md', 'Taxes/data.zip']);
});

test('signing out doesn’t wait for ever for an account that never answers', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(240_000);
  await decrypted(page, app);
  await page.route('**/api/documents*', () => {}); // never answered
  await signOut(page);
  await expect(left(page).getByRole('listitem')).toHaveText(['Taxes/Return.md'], { timeout: 110_000 });
  await left(page).getByRole('button', { name: 'Go On Anyway' }).click();
  await signedOut(page);
});

test('offline, signing out fails at once and the folder stays decrypted; after the server ended the sign-in, the files are named', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  await page.route('**/api/**', (route) => route.abort());
  await signOut(page);
  await expect(page.getByText(/offline/i).first()).toBeVisible({ timeout: 15_000 });
  await expect(left(page)).toHaveCount(0);
  await page.unroute('**/api/**');
  await signedIn(page);
  expect(await vaultPaths(page)).toEqual(['Taxes/Return.md']);

  await page.route('**/api/documents*', (route) => route.fulfill({ status: 401, json: { error: 'not signed in' } }));
  await signOut(page);
  await expect(left(page).getByRole('listitem')).toHaveText(['Taxes/Return.md'], { timeout: 60_000 });
  await left(page).getByRole('button', { name: 'Go On Anyway' }).click();
  await signedOut(page);
});

test('a guest who clears this browser’s data is told which files stay, the only copies; they are asked about after, and not documents before', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app, true);
  await clearData(page, app);
  await expect(left(page)).toContainText('may then be the only copies', { timeout: 60_000 });
  await expect(left(page).getByRole('listitem')).toHaveText(['Taxes/Return.md']);
  await left(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' })).toHaveCount(1);
  expect(await vaultPaths(page)).toEqual(['Taxes/Return.md']);

  await clearData(page, app);
  await left(page).getByRole('button', { name: 'Go On Anyway' }).click();
  const question = page.getByRole('dialog', { name: 'Are These Files Part of an Encrypted Folder?' });
  await expect(question.getByRole('checkbox', { name: 'Taxes/Return.md' })).toBeVisible({ timeout: 60_000 });
  expect(await vaultPaths(page)).toEqual(['Taxes/Return.md']);
});

test('when the check can’t finish, the person is told before signing out, though no file is where the folder was', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  await page.route('**/api/documents*', (route) => route.fulfill({ status: 500, json: { error: 'broken' } }));
  await page.evaluate(() => {
    window.__vault['Loose.md'] = window.__vault['Taxes/Return.md']!;
    delete window.__vault['Taxes/Return.md'];
  });
  await signOut(page);
  await expect(left(page)).toContainText('couldn’t finish checking Taxes', { timeout: 60_000 });
  await left(page).getByRole('button', { name: 'Cancel' }).click();
  await signedIn(page);
});

test('without a sync subscription, files left from before are named at sign-out', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  await page.route('**/api/subscription', (route) => route.fulfill({ json: { active: false, sync: false } }));
  await page.reload();
  await signedIn(page);
  await aFewLooks(page);
  await signOut(page);
  await expect(left(page).getByRole('listitem')).toHaveText(['Taxes/Return.md'], { timeout: 60_000 });
  await left(page).getByRole('button', { name: 'Go On Anyway' }).click();
  await signedOut(page);
});

test('Sign out pressed twice asks once, and Clear Local Data pressed meanwhile waits its turn', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  await fake(page, { stuck: true });
  await page.route('**/api/documents*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await signOut(page);
  await signOut(page);
  await app.menu('File', 'Clear Local Data…');
  const clear = page.getByRole('dialog', { name: 'Clear Local Data' });
  await expect(left(page)).toBeVisible({ timeout: 60_000 });
  await expect(clear).toHaveCount(0);
  await expect(left(page)).toHaveCount(1);
  await left(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(clear).toBeVisible({ timeout: 60_000 });
  await clear.getByRole('button', { name: 'Cancel' }).click();
  await aFewLooks(page);
  await aFewLooks(page);
  await expect(left(page)).toHaveCount(0);
  await signedIn(page);
});

/** A guest types in the encrypted document, then clears this browser's data at once; `before` comes first. */
async function typedThenCleared(page: Page, app: App, before: () => Promise<unknown> = async () => {}): Promise<void> {
  await decrypted(page, app, true);
  await sidebar(page).locator('.wm-files-folder', { hasText: 'Taxes' }).click();
  await sidebar(page).getByText('Return', { exact: false }).last().click();
  await expect(page).toHaveTitle(/Return/, { timeout: 30_000 });
  await aFewLooks(page);
  await before();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' Typed last.');
  await clearData(page, app);
}
const returnFile = (page: Page) => page.evaluate(() => atob(window.__vault['Taxes/Return.md']!));

test('what a guest typed just before clearing this browser’s data is in the vault’s file, the only copy', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await typedThenCleared(page, app);
  await expect(left(page)).toContainText('may then be the only copies', { timeout: 60_000 });
  expect(await returnFile(page)).toContain('Typed last.');
});

for (const [what, why, before] of [
  ['its file can’t be written', 'No space left on device', (page: Page) => fake(page, { full: true })],
  // (Only what is typed from now on; the vault's own memory is another database.)
  ['it can’t be saved', 'can’t reach your vault folder', (page: Page) =>
    page.evaluate(() => {
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
        if (this.transaction.db.name === 'word') throw new Error('storage is broken');
        return put.apply(this, args);
      };
    })],
] as const) {
  test(`what a guest typed just before clearing isn’t taken to be in the vault when ${what}`, { tag: '@heavy' }, async ({ page, app }) => {
    test.setTimeout(180_000);
    await typedThenCleared(page, app, () => before(page));
    await expect(left(page)).toBeVisible({ timeout: 60_000 });
    expect(await returnFile(page)).not.toContain('Typed last.');
    await expect(left(page)).not.toContainText('only copies');
    await expect(left(page)).toContainText(why);
    await expect(left(page)).toContainText('what you typed last may not be in your vault folder');
    await expect(left(page).getByRole('listitem')).toHaveText(['Taxes/Return.md']);
  });
}

test('with nothing encrypted, signing out asks nothing more and leaves the vault’s files', async ({ page, app }) => {
  await start(page, app, { 'Plan.md': '# Plan\n' });
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await aFewLooks(page);
  const seen = await atSignOut(page);
  await signOut(page);
  await expect.poll(() => seen, { timeout: 10_000 }).toEqual([['Plan.md']]);
  await signedOut(page);
  await expect(left(page)).toHaveCount(0);
});

test('a vault folder that can’t be reached: the files known to be left are named; once let go of, the next folder is chosen without a word of it', { tag: '@heavy' }, async ({ page, app }) => {
  test.setTimeout(180_000);
  await decrypted(page, app);
  await fake(page, { stuck: true });
  const press = async (button: string) => {
    await app.menu('File', 'Vault Folder…');
    await vaultFolder(page).getByRole('button', { name: button }).click();
  };
  await press('Stop Syncing');
  await expect(left(page).getByRole('listitem')).toHaveText(['Taxes/Return.md'], { timeout: 60_000 });
  await left(page).getByRole('button', { name: 'OK' }).click();
  await fake(page, { away: true });
  await press('Stop Syncing');
  await expect(left(page)).toContainText('can’t reach your vault folder', { timeout: 60_000 });
  await expect(left(page).getByRole('listitem')).toHaveText(['Taxes/Return.md']);
  await left(page).getByRole('button', { name: 'Go On Anyway' }).click();
  const count = (key: 'forgot' | 'chose') => page.evaluate((k) => (window as unknown as { fake: Fake }).fake[k], key);
  await expect.poll(() => count('forgot')).toBe(1);

  await expect(vaultFolder(page).getByRole('button', { name: 'Choose Folder…' })).toBeVisible();
  await vaultFolder(page).getByRole('button', { name: 'Choose Folder…' }).click();
  await expect.poll(() => count('chose'), { timeout: 10_000 }).toBe(1);
  await expect(left(page)).toHaveCount(0);
});
