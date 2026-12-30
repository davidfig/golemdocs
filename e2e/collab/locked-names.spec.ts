// A document encrypted on another device leaves this one's copy as it was: readable, with its name, and not marked encrypted. While locked, that name
// must not show in the Files sidebar: not when a save comes in while the account is asked for its list, nor while a start waits for the account.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { CLIENT_ORIGIN } from '../ports.ts';
import { clickPane, panes } from '../panes/helpers';
import { cloudDocs, newPerson, saveNewKey, signInAs, unlockWith } from './helpers';

const NAMES = ['Alpha', 'Beta', 'Gamma'];

/** From here on, or from the next load on, every list of rows the sidebar shows: `text@level`. */
const watchRows = () => {
  const seen = ((window as unknown as { rowsSeen: string[] }).rowsSeen = [] as string[]);
  const note = () => {
    const rows = [...document.querySelectorAll('.wm-files-file')].map((row) => `${row.textContent!.trim()}@${row.getAttribute('aria-level')}${row.querySelector('.wm-files-lock') ? ' padlock' : ''}`).join(' | ');
    if (seen.at(-1) !== rows) seen.push(rows);
  };
  new MutationObserver(note).observe(document, { childList: true, subtree: true, characterData: true });
};
const rowsSeen = (page: Page) => page.evaluate(() => (window as unknown as { rowsSeen: string[] }).rowsSeen);
const real = (seen: string[]) => seen.filter((rows) => NAMES.some((n) => rows.includes(n)));

/** What this browser keeps of its documents, as text: names, files, versions, pictures of pages and search indexes. */
const keptHere = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('word');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const all = (store: string) => new Promise<unknown[]>((resolve) => (db.transaction(store).objectStore(store).getAll().onsuccess = (e) => resolve((e.target as IDBRequest).result)));
    const text = (value: unknown): string => (value instanceof ArrayBuffer ? new TextDecoder('latin1').decode(value) : JSON.stringify(value, (_, v) => (v instanceof ArrayBuffer ? new TextDecoder('latin1').decode(v) : v)));
    const out: Record<string, string> = {};
    for (const store of ['meta', 'bytes', 'history', 'historyData', 'bases', 'search', 'undoData']) out[store] = (await all(store)).map(text).join('\n');
    db.close();
    return out;
  });

/** The edits kept for the page's next start (docs/edit-journal.md), as text. */
const journals = (page: Page) => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('golemdocs.journal.')).map(([k, v]) => `${k}=${v}`).join('\n'));

/** Saves of documents to this browser fail, as when its storage is full, until `storageBack`. */
const storageFull = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { storagePut?: IDBObjectStore['put'] };
    const put = (w.storagePut = IDBObjectStore.prototype.put);
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...given: Parameters<IDBObjectStore['put']>) {
      if (this.name !== 'bytes') return put.apply(this, given);
      this.transaction.abort();
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
const storageBack = (page: Page) => page.evaluate(() => void (IDBObjectStore.prototype.put = (window as unknown as { storagePut: IDBObjectStore['put'] }).storagePut));

/** Opens Taxes in the Files sidebar, if it is closed (as it is after a lock). */
async function openTaxes(page: Page): Promise<void> {
  const taxes = page.locator('.wm-files-folder', { hasText: 'Taxes' });
  await expect(taxes.locator('.wm-files-unlocked')).toBeVisible();
  if ((await taxes.getAttribute('aria-expanded')) === 'false') await taxes.click();
  await expect(taxes).toHaveAttribute('aria-expanded', 'true');
}

/**
 * This device has opened the documents in Taxes; then another device encrypts the folder; then this one starts again, locked, with a note open
 * (or, with `open`, goes on with that document of Taxes open, `typed` typed at its end and not sent yet, after `saved`, which is saved here; `full`: `typed` is not saved here either, as this browser's storage is full; `leave`: and left so,
 * for a new start).
 */
async function encryptedOnAnother(browser: Parameters<typeof newPerson>[0], { open, saved, typed, full, leave }: { open?: string; saved?: string; typed?: string; full?: boolean; leave?: boolean } = {}) {
  const { page, app, context, email } = await newPerson(browser, 'locked-names');
  const headers = { origin: CLIENT_ORIGIN };
  const folderId = crypto.randomUUID();
  expect((await page.request.put(`/api/folders/${folderId}`, { data: { name: 'Taxes', parentId: null }, headers })).status()).toBe(201);
  for (const name of NAMES) expect((await page.request.post(`/api/documents?name=${name}.md&folder=${folderId}`, { data: Buffer.from(`# Text of ${name}\n`), headers })).status()).toBe(201);
  expect((await page.request.post('/api/documents?name=Note.md', { data: Buffer.from('A note\n'), headers })).status()).toBe(201);
  await app.goto('?doc=welcome');
  const taxes = (p: Page) => p.locator('.wm-files-folder', { hasText: 'Taxes' });
  await taxes(page).click();
  for (const name of NAMES) {
    await page.locator('.wm-files-file', { hasText: name }).click();
    await expect.poll(() => app.text()).toContain(`Text of ${name}`);
  }
  await page.locator('.wm-files-file', { hasText: open ?? 'Note' }).click();
  await expect.poll(() => app.text()).toContain(open ? `Text of ${open}` : 'A note');

  if (typed) {
    await page.route('**/api/documents/*', (route) => (route.request().method() === 'PUT' ? route.abort() : route.fallback()));
    if (saved) {
      await app.type(saved);
      await expect.poll(() => journals(page)).toContain('insertText');
      await expect.poll(() => journals(page), { timeout: 15_000 }).toBe(''); // saved here
    }
    if (full) await storageFull(page);
    await app.type(typed);
    await expect.poll(() => app.text()).toContain(typed);
    if (full) await expect.poll(() => journals(page)).toContain('insertText');
  }
  if (leave) {
    await app.goto('?doc=welcome');
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    expect(await journals(page)).toContain('insertText');
  }

  const other = await browser.newContext();
  await signInAs(other, email);
  const there = await other.newPage();
  await there.goto(`${CLIENT_ORIGIN}/?doc=welcome`);
  await taxes(there).click({ button: 'right' });
  await there.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await there.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  const key = await saveNewKey(there);
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => d.name.startsWith('gde1.')).length, { timeout: 30_000 }).toBe(3);
  await other.close();
  if (open && !leave) return { page, app, context, key };

  await page.reload();
  await app.ready();
  await expect(taxes(page).locator('.wm-files-lock:not(.wm-files-unlocked)')).toBeVisible();
  if (!leave) await expect.poll(() => app.text()).toContain('A note');
  return { page, app, context, key };
}

test('typing in a note while the account is slow never shows the names of documents encrypted on another device', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context } = await encryptedOnAnother(browser);
  await page.waitForTimeout(2000);
  await page.evaluate(watchRows);
  let saves = 0;
  let across = 0;
  page.on('response', (r) => void (r.request().method() === 'PUT' && /^\/api\/documents\/[0-9a-f-]{36}$/.test(new URL(r.url()).pathname) && saves++));
  await page.route('**/api/documents', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const before = saves;
    for (let i = 0; i < 200 && saves === before; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (saves > before) across++;
    await route.fulfill({ response });
  });
  await app.focus();
  for (const until = Date.now() + 60_000; across < 2 && Date.now() < until; ) {
    await page.keyboard.type(' more');
    await page.waitForTimeout(700);
  }
  expect(across, 'lists that answered after a save').toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(1000);
  expect(real(await rowsSeen(page))).toEqual([]);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();
});

test('starting with no list kept from before never shows the names of documents encrypted on another device', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, app, context } = await encryptedOnAnother(browser);
  await page.evaluate(() => localStorage.removeItem('wm.catalogue'));
  await page.addInitScript(watchRows);
  await page.route('**/api/documents', async (route) => {
    if (route.request().method() === 'GET') await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.fallback();
  });
  await page.reload();
  await app.ready();
  // Nor is a name that isn't known yet offered to be changed.
  const waiting = page.locator('.wm-files-file', { hasText: 'Document' }).first();
  await waiting.click({ button: 'right' });
  await expect(page.getByRole('menuitem').first()).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(5000);
  const seen = await rowsSeen(page);
  expect(seen.some((rows) => rows.includes('Note'))).toBe(true);
  expect(real(seen)).toEqual([]);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await context.close();
});

test('a document open here that is encrypted on another device is put away, and what was typed in it is kept, encrypted, once unlocked', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context, key } = await encryptedOnAnother(browser, { open: 'Alpha', typed: ' typed here' });
  await expect.poll(async () => (await panes(page))[0]!.title, { timeout: 15_000 }).not.toContain('Alpha');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await expect(page).not.toHaveTitle(/Alpha/);
  await expect(page.locator('.wm-files-file', { hasText: 'Alpha' })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('Alpha');

  await app.run('file.unlockEncrypted');
  await unlockWith(page, key);
  await openTaxes(page);
  // Beside the version the other device encrypted, as changes made in two places are kept; and nothing readable stays here.
  await expect(page.locator('.wm-files-file', { hasText: 'Alpha (conflicted copy)' })).toHaveCount(1, { timeout: 30_000 });
  await expect.poll(async () => (await cloudDocs(page)).filter((d) => !d.name.startsWith('gde1.')).map((d) => d.name), { timeout: 30_000 }).toEqual(['Note.md']);
  await expect.poll(async () => {
    const kept = JSON.stringify(await keptHere(page));
    // (`mimetype`: an app file as it is saved while it is readable, with its text packed.)
    return [...NAMES, 'mimetypeapplication'].filter((text) => kept.includes(text));
  }, { timeout: 20_000 }).toEqual([]);
  await page.locator('.wm-files-file', { hasText: 'Alpha (conflicted copy)' }).click();
  await expect.poll(() => app.text()).toContain('typed here');
  await context.close();
});

test('a document open here and not changed, encrypted on another device, is put away, and no second copy of it is made', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context, key } = await encryptedOnAnother(browser, { open: 'Alpha' });
  await expect.poll(async () => (await panes(page))[0]!.title, { timeout: 15_000 }).not.toContain('Alpha');
  await app.run('file.unlockEncrypted');
  await unlockWith(page, key);
  await openTaxes(page);
  await expect.poll(async () => {
    const kept = JSON.stringify(await keptHere(page));
    return NAMES.filter((n) => kept.includes(n));
  }, { timeout: 20_000 }).toEqual([]);
  await page.waitForTimeout(3000); // longer than an upload waits
  await expect(page.locator('.wm-files-file', { hasText: 'Alpha' })).toHaveText([/^Alpha(\.md)?$/]);
  expect((await cloudDocs(page)).length).toBe(4);
  await context.close();
});

test('Unlocking encrypts the copies here of documents encrypted on another device, and Lock puts away what is open in every pane at once', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context, key } = await encryptedOnAnother(browser);
  await expect.poll(async () => (await keptHere(page)).meta).toContain('Alpha.md'); // still readable, and hidden
  await app.run('file.unlockEncrypted');
  await unlockWith(page, key);
  const row = (name: string) => page.locator('.wm-files-file', { hasText: name });
  await openTaxes(page);
  await expect(row('Alpha')).toHaveCount(1);
  await expect.poll(async () => {
    const kept = JSON.stringify(await keptHere(page));
    return NAMES.filter((n) => kept.includes(n));
  }, { timeout: 20_000 }).toEqual([]);

  await row('Alpha').click();
  await expect.poll(() => app.text()).toContain('Text of Alpha');
  await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await app.idle();
  await clickPane(page, 1);
  await row('Beta').click();
  await expect.poll(async () => (await panes(page))[1]!.title, { timeout: 15_000 }).toContain('Beta');
  await app.idle();
  await app.press('ControlOrMeta+End');
  await app.type(' last words');

  // The account answers nothing from here on.
  await page.route('**/api/documents', (route) => (route.request().method() === 'GET' ? new Promise(() => undefined) : route.fallback()));
  await app.run('file.lockEncrypted');
  await expect.poll(async () => (await panes(page)).map((p) => p.title).join(), { timeout: 5000 }).not.toMatch(/Alpha|Beta/);
  await expect(page).not.toHaveTitle(/Alpha|Beta/);
  for (const name of NAMES) await expect(row(name)).toHaveCount(0);
  const shown = await page.evaluate(() => document.body.innerText + JSON.stringify(sessionStorage));
  for (const name of NAMES) expect(shown).not.toContain(name);

  // What was typed just before is there, once unlocked.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await app.run('file.unlockEncrypted');
  await unlockWith(page, key);
  await openTaxes(page);
  await row('Beta').click();
  await expect.poll(() => app.text()).toContain('last words');
  await context.close();
});

test('a document open here whose last words could not be saved when it was encrypted on another device is put away as soon as they are', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context, key } = await encryptedOnAnother(browser, { open: 'Alpha', typed: ' typed here', full: true });
  // It is tried again and again, and said once.
  await page.evaluate(() => {
    const w = window as unknown as { told: number };
    w.told = 0;
    new MutationObserver((changes) => {
      if (changes.some((c) => c.addedNodes.length && (c.target as Element).closest('.wm-toast'))) w.told++;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.waitForTimeout(6000);
  expect(await page.evaluate(() => (window as unknown as { told: number }).told)).toBeLessThanOrEqual(1);
  expect((await panes(page))[0]!.title).toContain('Alpha'); // not closed: its words are nowhere else
  await storageBack(page);
  // Nothing more is typed.
  await expect.poll(async () => (await panes(page))[0]!.title, { timeout: 30_000 }).not.toContain('Alpha');
  expect(await journals(page)).toBe('');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await app.run('file.unlockEncrypted');
  await unlockWith(page, key);
  await openTaxes(page);
  await page.locator('.wm-files-file', { hasText: 'Alpha (conflicted copy)' }).click({ timeout: 30_000 });
  await expect.poll(() => app.text()).toContain('typed here');
  await context.close();
});

for (const saved of [undefined, ' saved here']) {
  test(`edits kept from a page that went away${saved ? ', over changes not sent,' : ''} are sealed with their document once unlocked, and go back in once`, async ({ browser }) => {
    test.setTimeout(150_000);
    const { page, app, context, key } = await encryptedOnAnother(browser, { open: 'Alpha', saved, typed: ' typed here', full: true, leave: true });
    await app.run('file.unlockEncrypted');
    await unlockWith(page, key);
    await expect.poll(() => journals(page), { timeout: 20_000 }).toContain('.sealed=');
    expect(await journals(page)).not.toContain('insertText');
    await openTaxes(page);
    const rows = page.locator('.wm-files-file', { hasText: 'Alpha' });
    const copy = rows.filter({ hasText: 'conflicted' });
    // Not sent, the changes made here before are a conflicted copy already (as whenever two devices change a document), which these go back into.
    if (saved) await copy.click({ timeout: 30_000 });
    else await rows.first().click();
    await expect.poll(() => journals(page), { timeout: 20_000 }).toBe('');
    await expect(copy).toHaveCount(1);
    for (let again = 0; again < 2; again++) {
      await page.locator('.wm-files-file', { hasText: 'Beta' }).click();
      await expect.poll(() => app.text()).toContain('Text of Beta');
      await copy.click();
      await expect.poll(() => app.text()).toMatch(saved ? /^\W*Text of Alpha saved here typed here\W*$/ : /^\W*Text of Alpha typed here\W*$/);
      await page.waitForTimeout(2000);
      await expect(rows).toHaveCount(2);
    }
    await context.close();
  });
}

/** Signed in with Alpha and Beta in Taxes, open side by side (Beta with the keyboard). `encrypt` encrypts Taxes, and `held` is there once the account has been asked to and waits for `release`. */
async function sideBySideInTaxes(browser: Parameters<typeof newPerson>[0]) {
  const { page, app, context } = await newPerson(browser, 'converting-panes');
  const headers = { origin: CLIENT_ORIGIN };
  const folderId = crypto.randomUUID();
  expect((await page.request.put(`/api/folders/${folderId}`, { data: { name: 'Taxes', parentId: null }, headers })).status()).toBe(201);
  for (const name of ['Alpha', 'Beta']) expect((await page.request.post(`/api/documents?name=${name}.md&folder=${folderId}`, { data: Buffer.from(`# Text of ${name}\n`), headers })).status()).toBe(201);
  await app.goto('?doc=welcome');
  const taxes = page.locator('.wm-files-folder', { hasText: 'Taxes' });
  const row = (name: string) => page.locator('.wm-files-file', { hasText: name });
  await taxes.click();
  await row('Alpha').click();
  await expect.poll(() => app.text()).toContain('Text of Alpha');
  await page.evaluate((id) => window.golem.panes.split(id), (await panes(page))[0]!.id);
  await expect.poll(async () => (await panes(page)).length).toBe(2);
  await app.idle();
  await clickPane(page, 1);
  await row('Beta').click();
  await expect.poll(async () => (await panes(page))[1]!.title, { timeout: 15_000 }).toContain('Beta');
  await app.idle();

  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let asked!: () => void;
  const held = new Promise<void>((resolve) => (asked = resolve));
  await page.route('**/api/documents/*encrypt=*', async (route) => {
    asked();
    await released;
    await route.fallback();
  });
  const encrypt = async () => {
    await taxes.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
    await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
    await saveNewKey(page);
    await held;
  };
  /** Once it is done: what is in the account is sealed, there is no second copy of anything, and nothing readable is left here. */
  const encrypted = async () => {
    await expect(page.locator('.wm-encryption-progress')).toHaveCount(0, { timeout: 30_000 });
    await expect(taxes.locator('.wm-files-unlocked')).toBeVisible();
    await expect.poll(async () => (await cloudDocs(page)).map((d) => d.name.startsWith('gde1.')), { timeout: 30_000 }).toEqual([true, true]);
    await expect.poll(async () => (await keptHere(page)).meta).not.toMatch(/Alpha|Beta/);
  };
  return { page, app, context, encrypt, release, encrypted };
}

test('encrypting a folder saves and puts away its documents in every pane, and opens each again in its own', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, app, context, encrypt, release, encrypted } = await sideBySideInTaxes(browser);
  await app.press('ControlOrMeta+End');
  await app.type(' typed in the other pane');
  await clickPane(page, 0);
  await encrypt();
  expect((await panes(page)).map((p) => p.title).join()).not.toMatch(/Alpha|Beta/);
  release();
  await encrypted();
  await expect.poll(async () => (await panes(page)).map((p) => p.title.replace(/.*(Alpha|Beta).*/s, '$1')), { timeout: 20_000 }).toEqual(['Alpha', 'Beta']);
  await expect.poll(async () => (await panes(page))[0]!.active).toBe(true);
  await expect.poll(() => app.text()).toContain('Text of Alpha');
  await clickPane(page, 1);
  await expect.poll(() => app.text()).toContain('typed in the other pane');
  await context.close();
});
