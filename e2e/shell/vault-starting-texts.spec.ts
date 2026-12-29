// The files as last synced, kept in this browser to merge from (client/src/desktop/vaultMemory.ts): what is stored in a real IndexedDB, and that
// it goes when the folder is no longer kept or the person clears this browser's data, while the vault's memory stays. With a stand-in shell.

import type { Page } from '@playwright/test';
import { waitForCloudDoc } from '../collab/helpers';
import { expect, test } from '../fixtures';
import { VAULT_ROOT, vaultShell } from './vaultShell';

/** The folders whose files' texts are kept, one for each text, and those the vault remembers. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('golemdocs-vault');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const request = db.transaction('state').objectStore('state').getAllKeys();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return { texts: keys.filter(Array.isArray).map((k) => String(k[0])), remembered: keys.filter((k) => typeof k === 'string') };
  });

/** A signed-in page whose folder has two notes, synced. */
async function synced(page: Page): Promise<void> {
  await vaultShell(page, { 'One.md': 'First note.\n', 'Two.md': 'Second note.\n' });
  await page.goto('/?doc=welcome');
  await waitForCloudDoc(page, (docs) => docs.find((d) => d.name === 'Two.md'));
  await expect.poll(async () => (await stored(page)).texts.filter((root) => root === VAULT_ROOT).length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
}

const vaultDialog = async (page: Page) => {
  await page.evaluate(() => void window.golem.commands.run('file.vault'));
  return page.getByRole('dialog', { name: 'Vault Folder' });
};

test('texts are kept by folder and hash, and go with their folder and its shared copies', async ({ page }) => {
  await page.goto('/?doc=welcome');
  const seen = await page.evaluate(async () => {
    const { vaultMemory, forgetTexts } = await import('/src/desktop/vaultMemory.ts' as string);
    const bytes = (s: string) => new TextEncoder().encode(s);
    const [a, shared, other] = ['/a', '/a\nshare', '/ab'].map((root) => vaultMemory(root));
    const keys = async () => [await a.baseKeys(), await shared.baseKeys(), await other.baseKeys()].map((k: string[]) => k.sort());
    for (const memory of [a, shared, other]) {
      await memory.save('{}');
      await memory.keepBase('h1', bytes('xone').subarray(1));
      await memory.keepBase('h2', bytes('two'));
    }
    const text = new TextDecoder().decode((await a.base('h1'))!);
    const none = await a.base('h3');
    await a.dropBases(['h2']);
    const dropped = await keys();
    await forgetTexts('/a');
    const forgotten = await keys();
    const memories = [await a.load(), await shared.load(), await other.load()];
    await other.save('');
    return { text, none, dropped, forgotten, memories, emptied: await keys() };
  });
  expect(seen).toEqual({ text: 'one', none: null, dropped: [['h1'], ['h1', 'h2'], ['h1', 'h2']], forgotten: [[], [], ['h1', 'h2']], memories: ['{}', '{}', '{}'], emptied: [[], [], []] });
});

test('File › Clear Local Data leaves none of the vault’s texts in the browser', async ({ page }) => {
  await synced(page);
  await page.evaluate(() => void window.golem.commands.run('file.clearLocalData'));
  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Delete Everything' }).click();
  await reloaded;
  const { texts, remembered } = await stored(page);
  expect(texts).toEqual([]);
  expect(remembered).toContain(VAULT_ROOT);
});

test('a folder that is no longer used leaves no texts behind', async ({ page }) => {
  await synced(page);
  await (await vaultDialog(page)).getByRole('button', { name: 'Stop Syncing' }).click();
  await expect.poll(() => stored(page)).toEqual({ texts: [], remembered: expect.arrayContaining([VAULT_ROOT]) });
});

test('another folder picked: the first one’s texts go', async ({ page }) => {
  await synced(page);
  await page.evaluate(() => {
    const core = (window as unknown as { __TAURI__: { core: { invoke(c: string, a?: object): Promise<unknown> } } }).__TAURI__.core;
    const { invoke } = core;
    core.invoke = async (command, args) => (command === 'vault_choose' ? '/Users/someone/Another' : invoke(command, args));
  });
  await (await vaultDialog(page)).getByRole('button', { name: /Change/ }).click();
  await expect.poll(async () => (await stored(page)).remembered, { timeout: 60_000 }).toContain('/Users/someone/Another');
  expect((await stored(page)).texts).not.toContain(VAULT_ROOT);
});

test('nothing is synced any more while the browser’s documents are being deleted', async ({ page }) => {
  await synced(page);
  await page.evaluate(() => {
    const core = (window as unknown as { __TAURI__: { core: { invoke(c: string, a?: object): Promise<unknown> } } }).__TAURI__.core;
    const { invoke } = core;
    let clearing = false;
    core.invoke = (command, args) => {
      if (clearing && command.startsWith('vault_')) sessionStorage.setItem('synced', command);
      return invoke(command, args);
    };
    // Deleting takes longer than two looks at the folder, which has something new.
    const { deleteDatabase } = IDBFactory.prototype;
    IDBFactory.prototype.deleteDatabase = function (name) {
      if (name !== 'word') return deleteDatabase.call(this, name);
      clearing = true;
      window.__vault['New.md'] = btoa('New.');
      const slow = { result: undefined, error: null, onsuccess: null as (() => void) | null };
      const request = deleteDatabase.call(this, name);
      request.onsuccess = () => setTimeout(() => slow.onsuccess?.(), 9000);
      return slow as unknown as IDBOpenDBRequest;
    };
    void window.golem.commands.run('file.clearLocalData');
  });
  const reloaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Delete Everything' }).click();
  await reloaded;
  expect(await page.evaluate(() => sessionStorage.getItem('synced'))).toBeNull();
});
