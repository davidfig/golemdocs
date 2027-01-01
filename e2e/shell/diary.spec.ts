// Today's diary entry in the desktop app: one an agent wrote into the vault folder a moment ago is opened, not made a second time.

import { expect, test } from '../fixtures';
import { cloudDocs } from '../collab/helpers';
import { vaultShell } from './vaultShell';

test('an entry just put in the vault folder is today’s', async ({ app, page }) => {
  await vaultShell(page, { 'Diary/Old.md': 'old\n' });
  await app.goto('?doc=welcome');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await app.idle();
  const name = await page.evaluate(() => {
    const d = new Date();
    const name = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    localStorage.setItem('golem.diary', JSON.stringify({ folder: 'Diary', file: 'YYYY-MM-DD.md' }));
    window.__vault[`Diary/${name}.md`] = btoa('From the folder\n');
    window.golem.commands.run('file.today');
    return name;
  });
  await expect(page).toHaveTitle(new RegExp(name), { timeout: 30_000 });
  await app.idle();
  expect(await app.text()).toContain('From the folder'); // as it opened, not merged into a blank one later
  await page.waitForTimeout(3000);
  expect((await cloudDocs(page)).map((d) => d.name).sort()).toEqual([`${name}.md`, 'Old.md']);
  expect(await page.evaluate(() => Object.keys(window.__vault).filter((p) => p.startsWith('Diary/')).length)).toBe(2);
});

test('an entry in the vault folder that can’t be taken in yet gets no second one, and the words are offered', async ({ app, page }) => {
  test.setTimeout(90_000);
  await vaultShell(page, { 'Diary/Old.md': 'old\n' });
  await app.goto('?doc=welcome');
  await expect.poll(async () => (await cloudDocs(page)).length, { timeout: 30_000 }).toBe(1);
  await app.idle();
  await app.focus();
  await page.evaluate(() => {
    const d = new Date();
    const path = `Diary/${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.md`;
    localStorage.setItem('golem.diary', JSON.stringify({ folder: 'Diary', file: 'YYYY-MM-DD.md' }));
    // It is there, but can't be read (another program has it, say).
    const { core } = (window as unknown as { __TAURI__: { core: { invoke: (command: string, args?: { path?: string }) => Promise<unknown> } } }).__TAURI__;
    const { invoke } = core;
    core.invoke = async (command, args) => {
      if (/^vault_read/.test(command) && args?.path === path) throw 'Resource busy (os error 16)';
      return invoke(command, args);
    };
    window.__vault[path] = btoa('From the folder\n');
  });
  await page.keyboard.press('Control+Meta+J');
  await page.keyboard.type('Noon');
  await expect(page.getByRole('dialog', { name: 'What You Typed' }).getByRole('textbox')).toHaveValue('Noon', { timeout: 45_000 });
  await expect(page.locator('.wm-toast', { hasText: 'vault folder' })).toBeVisible();
  expect((await cloudDocs(page)).map((d) => d.name)).toEqual(['Old.md']);
  expect(await page.evaluate(() => atob(Object.entries(window.__vault).find(([p]) => /Diary\/\d/.test(p))![1]))).toBe('From the folder\n');
});
