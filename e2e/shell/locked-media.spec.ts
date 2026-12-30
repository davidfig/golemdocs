// Audio and video over 50 MB in an encrypted folder decrypted into the vault are in the vault only (docs/encrypted-folders.md). When the folder locks while
// the vault can't sync, they are not listed: they used to move to the top level of the Files sidebar, with their names and no padlock.

import { expect, test } from '../fixtures';
import { vaultShell } from './vaultShell';
import { saveNewKey } from '../collab/helpers';

test('a video kept in a locked folder’s subfolder is not listed at the top level when the vault can’t sync', async ({ page, app }) => {
  test.setTimeout(180_000);
  await vaultShell(page, { 'Taxes/Inner/Return.md': '# Return\n' });
  await page.addInitScript(() => {
    const { core } = (window as unknown as { __TAURI__: { core: { invoke(c: string, a?: object): Promise<unknown> } } }).__TAURI__;
    const { invoke } = core;
    core.invoke = async (command, args) => {
      if (command === 'vault_check' && (window as unknown as { stuck?: boolean }).stuck) throw 'not permitted';
      const out = await invoke(command, args);
      return command === 'vault_scan' && (window as unknown as { clip?: boolean }).clip ? [...(out as object[]), { path: 'Taxes/Inner/Secret clip.mp4', size: 60 * 1024 * 1024, mtimeMs: 5 }] : out;
    };
  });
  await app.goto('?doc=welcome');
  if (!(await page.locator('.wm-files').isVisible())) await app.menu('Window', 'Files Sidebar');
  const folder = (name: string) => page.locator('.wm-files-folder', { hasText: name });
  await expect(folder('Taxes')).toHaveCount(1, { timeout: 30_000 });
  await folder('Taxes').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Encrypt folder…' }).click();
  await page.getByRole('dialog', { name: 'Encrypt “Taxes”?' }).getByRole('button', { name: 'Encrypt' }).click();
  await saveNewKey(page);
  await expect(folder('Taxes').locator('.wm-files-lock')).toHaveCount(1, { timeout: 30_000 });
  await page.waitForTimeout(4000);
  await folder('Taxes').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Decrypt into vault folder…' }).click();
  await page.evaluate(() => void ((window as unknown as { clip?: boolean }).clip = true));
  await page.getByRole('dialog', { name: 'Decrypt “Taxes” into your vault folder?' }).getByRole('button', { name: 'Decrypt into vault folder' }).click();
  await page.waitForTimeout(9000);
  const rows = () => page.evaluate(() => [...document.querySelectorAll('.wm-files-file, .wm-files-folder')].map((r) => `${r.textContent!.trim()}@${r.getAttribute('aria-level')}`));
  await page.evaluate(() => void ((window as unknown as { stuck?: boolean }).stuck = true));
  await app.menu('File', 'Encryption', 'Lock encrypted documents');
  await page.waitForTimeout(6000);
  const after = await rows();
  expect(after).toEqual(['Taxes@1']);
});
