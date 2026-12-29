// A document open on two computers while its file changes in the vault folder of one (client/src/desktop/vaultSync.ts): the server refuses the
// folder's save while it is edited together, and the edits made meanwhile are kept with the file's once it takes it. With a stand-in shell.

import type { Browser, Page } from '@playwright/test';
import { cloudDocs, openCloud, roomOf, signInAs, waitForCloudDoc } from '../collab/helpers';
import { expect, test } from '../fixtures';
import { vaultShell } from './vaultShell';

const NOTE = '# Acts\n\nFirst line.\n\nSecond line.\n\nLast line.\n';

const file = (page: Page, path: string) => page.evaluate((p) => (p in window.__vault ? new TextDecoder().decode(Uint8Array.from(atob(window.__vault[p]!), (c) => c.charCodeAt(0))) : null), path);
const names = async (page: Page) => (await cloudDocs(page)).map((d) => d.name).sort();
/** Changes the file as another program would: with a new time, which the stand-in gives a write. */
const change = (page: Page, path: string, text: string) =>
  page.evaluate(([p, t]) => (window as unknown as { __TAURI__: { core: { invoke(c: string, a: object): Promise<unknown> } } }).__TAURI__.core.invoke('vault_write_base64', { path: p, data: btoa(t!) }), [path, text]);

/** The note open on this computer (`page`, with the folder) and on another, edited together. */
async function openOnBoth(browser: Browser, page: Page) {
  const email = await vaultShell(page, { 'Acts.md': NOTE });
  await page.goto('/?doc=welcome');
  const doc = await waitForCloudDoc(page, (docs) => docs.find((d) => d.name === 'Acts.md'));
  const here = await openCloud(page, doc.id);
  await expect.poll(async () => (await roomOf(page)) !== null, { timeout: 30_000 }).toBe(true);
  const context = await browser.newContext();
  await signInAs(context, email);
  const there = await openCloud(await context.newPage(), doc.id);
  await expect.poll(async () => (await roomOf(page))?.people.length ?? 0, { timeout: 30_000 }).toBe(2);
  return { here, there, context, doc };
}

test('newer edits made on another computer are merged with the file’s once the document is no longer open on both', async ({ browser, page }) => {
  test.setTimeout(180_000);
  const { here, there, context, doc } = await openOnBoth(browser, page);
  await there.press('ControlOrMeta+Home');
  await there.press('End');
  await there.type(', newer');
  await expect.poll(() => here.text()).toContain('Acts, newer');
  const refused = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes(`/api/documents/${doc.id}`) && r.status() === 423, { timeout: 90_000 });
  await change(page, 'Acts.md', `${NOTE}\nAdded by an agent.\n`);
  await refused;
  // The app is started again meanwhile: what the two last shared is remembered.
  await page.addInitScript((vault) => void Object.assign(window.__vault, vault), await page.evaluate(() => ({ ...window.__vault })));
  await page.reload();
  await here.ready();
  await expect.poll(async () => (await roomOf(page))?.people.length ?? 0, { timeout: 30_000 }).toBe(2);
  // Still edited there while the file waits.
  await there.press('ControlOrMeta+Home');
  await there.press('ArrowDown');
  await there.press('End');
  await there.type(' More.');
  await expect.poll(() => here.text()).toContain('First line. More.');
  await context.close();

  const all = '# Acts, newer\n\nFirst line. More.\n\nSecond line.\n\nLast line.\n\nAdded by an agent.\n';
  await expect.poll(() => file(page, 'Acts.md'), { timeout: 130_000, intervals: [1000] }).toBe(all);
  await expect.poll(() => here.text(), { timeout: 15_000 }).toContain('Added by an agent.');
  expect(await here.text()).toContain('First line. More.');
  expect((await names(page)).filter((n) => n.includes('conflicted'))).toEqual([]);
});

test('the same words changed on another computer and in the file: the document keeps the newer edits, and the file’s text is a conflicted copy', async ({ browser, page }) => {
  test.setTimeout(180_000);
  const { here, there, context } = await openOnBoth(browser, page);
  await there.press('ControlOrMeta+Home');
  await there.press('End');
  await there.type(', from the laptop');
  await expect.poll(() => here.text()).toContain('Acts, from the laptop');
  const mine = NOTE.replace('Acts', 'Acts, from the file');
  await change(page, 'Acts.md', mine);
  await expect.poll(() => file(page, 'Acts (conflicted copy).md'), { timeout: 130_000, intervals: [1000] }).toBe(mine);
  await context.close();
  await expect.poll(() => file(page, 'Acts.md'), { timeout: 130_000, intervals: [1000] }).toBe(NOTE.replace('Acts', 'Acts, from the laptop'));
  // The page that has it open saves again once it is alone: nothing more comes of that.
  await page.waitForTimeout(45_000);
  expect(await here.text()).toContain('Acts, from the laptop');
  expect((await names(page)).filter((n) => n.startsWith('Acts'))).toEqual(['Acts (conflicted copy).md', 'Acts.md']);
});

test('a file still being written when its document changed is put together with it soon after it is left alone', async ({ page }) => {
  test.setTimeout(120_000);
  await vaultShell(page, { 'log.csv': 'a,b\n' });
  await page.goto('/?doc=welcome');
  const doc = await waitForCloudDoc(page, (docs) => docs.find((d) => d.name === 'log.csv'));
  const { status } = await page.evaluate(async (id) => ({ status: (await fetch(`/api/documents/${id}`, { method: 'PUT', body: 'a,c\n' })).status }), doc.id);
  expect(status).toBe(200);
  let text = 'a,b\n';
  for (let i = 0; i < 6; i++) {
    await change(page, 'log.csv', (text += `${i},${i}\n`));
    await page.waitForTimeout(2000);
    expect((await names(page)).filter((n) => n.includes('conflicted'))).toEqual([]);
  }
  // (Not only with the next look at the account, a minute later.)
  await expect.poll(() => file(page, 'log (conflicted copy).csv'), { timeout: 20_000, intervals: [500] }).toBe(text);
  await expect.poll(() => file(page, 'log.csv')).toBe('a,c\n');
});

test('a file that is never left alone: the person is told once that it and its changed document wait', async ({ page }) => {
  test.setTimeout(120_000);
  await vaultShell(page, { 'log.csv': 'a,b\n' });
  // (So that minutes can pass.)
  await page.addInitScript(() => {
    const { now } = Date;
    Object.assign(window, { ahead: 0 });
    Date.now = () => now() + (window as unknown as { ahead: number }).ahead;
  });
  await page.goto('/?doc=welcome');
  const doc = await waitForCloudDoc(page, (docs) => docs.find((d) => d.name === 'log.csv'));
  await page.evaluate(async (id) => void (await fetch(`/api/documents/${id}`, { method: 'PUT', body: 'a,c\n' })), doc.id);
  await page.evaluate(() => {
    const counts = { told: 0 };
    Object.assign(window, { counts });
    new MutationObserver((changes) => {
      for (const node of changes.flatMap((c) => [...c.addedNodes])) if (node.textContent?.includes('keeps writing to the file')) counts.told++;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const told = () => page.evaluate(() => (window as unknown as { counts: { told: number } }).counts.told);
  let text = 'a,b\n';
  const write = async (times: number) => {
    for (let i = 0; i < times; i++) {
      await change(page, 'log.csv', (text += `${i},${i}\n`));
      await page.waitForTimeout(2000);
    }
  };
  await write(4);
  expect(await told()).toBe(0);
  // (At most half a minute counts between two looks.)
  for (let i = 0; i < 8 && !(await told()); i++) {
    await page.evaluate(() => void ((window as unknown as { ahead: number }).ahead += 30_000));
    await write(3);
  }
  await expect(page.getByText('Something keeps writing to the file “log.csv”').first()).toBeVisible();
  const once = await told();
  expect(once).toBeGreaterThan(0);
  await write(5);
  expect(await told()).toBe(once);
  expect((await names(page)).filter((n) => n.includes('conflicted'))).toEqual([]);
});
