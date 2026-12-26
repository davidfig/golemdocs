// A text file keeps the name it came with, whatever its extension: one the app doesn't know (config.env, data.xyz) or none at all
// (Makefile). Saved under it, it opens as text again after a reload, from the account too, and downloads under it.

import type { Page } from '@playwright/test';
import { newPerson, openCloud, uploadDoc } from '../collab/helpers';
import { MOD, expect, test } from './fixtures';
import { importFile, text, waitForSaved } from './helpers';

/** The names of the documents kept in this browser. */
const storedNames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('word');
        open.onsuccess = () => {
          const all = open.result.transaction('meta').objectStore('meta').getAll();
          all.onsuccess = () => {
            open.result.close();
            resolve((all.result as { name: string }[]).map((d) => d.name));
          };
        };
      }),
  );

const SMALL = 'KEY=one\nTWO=2\n';
/** Over 8 MB: opens as a large text file. */
const LARGE = 'KEY=one two three four five\n'.repeat(330_000);

for (const [name, content] of [
  ['config.env', SMALL],
  ['data.xyz', SMALL],
  ['Makefile', SMALL],
  ['main.py', SMALL],
  ['config.env', LARGE],
] as const) {
  test(`${name} (${content === LARGE ? 'large' : 'small'}) keeps its name when it is edited, saved, opened again and downloaded`, async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.menu('Window', 'Files Sidebar');
    await importFile(app, text(name, content));
    await expect.poll(() => app.inTextEditor()).toBe(true);
    await app.type('X');
    await waitForSaved(page, name.replace('.', '\\.'));
    expect(await storedNames(page)).toEqual([name]);
    await expect(page.locator('.wm-files .wm-files-file')).toHaveText([name]);
    expect((await app.download(() => app.menu('File', 'Download'))).name).toBe(name);

    await page.reload();
    await app.ready();
    await expect.poll(() => app.inTextEditor()).toBe(true);
    await expect(page).toHaveTitle(`${name} - Golem Docs`);
    const file = await app.download(() => app.menu('File', 'Download'));
    expect(file.name).toBe(name);
    expect(file.text === `X${content}`).toBe(true);
  });
}

test('renamed in the Files sidebar, a text file takes a new extension, and Enter on the name as it is changes nothing', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.menu('Window', 'Files Sidebar');
  await importFile(app, text('jquery.min.js', SMALL));
  await waitForSaved(page, 'jquery\\.min\\.js');
  const row = page.locator('.wm-files .wm-files-file');
  const field = page.locator('.wm-files-rename');
  const rename = async (typed: string | null) => {
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    if (typed !== null) await field.fill(typed);
    await field.press('Enter');
    await expect(field).toHaveCount(0);
  };
  await rename(null);
  await expect(row).toHaveText(['jquery.min.js']);
  await rename('config.env');
  await expect(row).toHaveText(['config.env']);
  await rename('config.json');
  await expect(row).toHaveText(['config.json']);
  await expect.poll(() => storedNames(page)).toEqual(['config.json']);
});

test('a text file with an unknown extension opens again after everything in it is deleted', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await importFile(app, text('config.env', 'KEY=one'));
  await expect.poll(() => app.inTextEditor()).toBe(true);
  await app.focus();
  await app.press(`${MOD}+a`);
  await app.press('Backspace');
  await waitForSaved(page, 'config\\.env');
  await page.reload();
  await app.ready();
  await expect.poll(() => app.inTextEditor()).toBe(true);
  expect(await app.text()).toBe('');
  await expect(page).toHaveTitle('config.env - Golem Docs');
});

test('a binary file with an unknown extension is still not opened', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), app.menu('File', 'Import…')]);
  await chooser.setFiles({ name: 'data.xyz', mimeType: 'application/octet-stream', buffer: Buffer.from([1, 2, 0, 0, 7, 9, 200, 0, 65, 66]) });
  await expect(page.getByText('Opening XYZ files isn’t supported yet (data.xyz)').first()).toBeVisible();
  expect(await app.inTextEditor()).toBe(false);
  expect(await storedNames(page)).toEqual([]);
});

test('a text file with an unknown extension in the account opens as text and keeps its name when edited', async ({ browser }) => {
  const person = await newPerson(browser, 'text-names');
  const { page } = person;
  const doc = await uploadDoc(page, 'config.env', Buffer.from(SMALL));
  const app = await openCloud(page, doc.id);
  await expect.poll(() => app.inTextEditor()).toBe(true);
  await app.type('X');
  const account = async () => ((await (await page.request.get('/api/documents')).json()) as { id: string; name: string }[]).map((d) => d.name);
  await expect.poll(async () => (await page.request.get(`/api/documents/${doc.id}`)).text(), { timeout: 30_000 }).toBe(`X${SMALL}`);
  expect(await account()).toEqual(['config.env']);
  await person.context.close();
});
