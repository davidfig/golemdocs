// File › Import… several times in quick succession: every file is kept, whatever it opens in.

import { expect, test } from './fixtures';
import { text } from './helpers';

test('spreadsheets imported one right after another are all kept in the library', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const stamp = Date.now().toString(36);
  const names = ['a', 'b', 'c', 'd'].map((n) => `quick-${stamp}-${n}.csv`);
  for (const name of names) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), app.menu('File', 'Import…')]);
    await chooser.setFiles({ name, mimeType: 'text/csv', buffer: text(name, `name,count\n${name},1\n`).buffer });
    // Opened, and the next one asked for at once: well within the autosave's pause.
    await page.waitForFunction((stem) => document.title.startsWith(stem), name.replace(/\.csv$/, ''));
  }
  await app.menu('Window', 'Files Sidebar');
  for (const name of names) await expect(page.locator('.wm-files .wm-files-file', { hasText: name.replace(/\.csv$/, '') })).toHaveCount(1, { timeout: 15_000 });
  // Still there after a reload: they were saved, not only listed.
  await page.reload();
  await app.ready();
  for (const name of names) await expect(page.locator('.wm-files .wm-files-file', { hasText: name.replace(/\.csv$/, '') })).toHaveCount(1, { timeout: 15_000 });
});
