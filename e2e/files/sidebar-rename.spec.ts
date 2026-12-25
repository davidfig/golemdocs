// Renaming in the Files sidebar (and on the Documents screen): a text file takes the extension typed, as it does from its title.

import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { buildDocx, importFile, text, waitForSaved } from './helpers';

const row = (page: Page, name: string) => page.locator('.wm-files .wm-files-file').filter({ hasText: name });
const names = (page: Page) => page.locator('.wm-files .wm-files-file .wm-files-name').allTextContents();
const title = (page: Page) => page.getByLabel('Document name');

async function renameInSidebar(page: Page, name: string, typed: string): Promise<void> {
  await row(page, name).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.locator('.wm-files-rename').fill(typed);
  await page.keyboard.press('Enter');
}

test('a text file that is not open takes the extension typed in the sidebar, and keeps its own when only a name is typed', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('main.py', 'print("hello")'), text('other.txt', 'elsewhere')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  await app.menu('Window', 'Files Sidebar');
  await renameInSidebar(page, 'main.py', 'tool');
  await expect.poll(async () => (await names(page)).sort()).toEqual(['other.txt', 'tool.py']);
  await renameInSidebar(page, 'tool.py', 'util.js');
  await expect.poll(async () => (await names(page)).sort()).toEqual(['other.txt', 'util.js']);
  // The list shows it at once, a moment before it is stored.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<string[]>((resolve) => {
            const request = indexedDB.open('word');
            request.onsuccess = () => {
              const all = request.result.transaction('meta').objectStore('meta').getAll();
              all.onsuccess = () => (request.result.close(), resolve((all.result as { name: string }[]).map((d) => d.name)));
            };
          }),
      ),
    )
    .toContain('util.js');
  // Kept, and still the same text when it is opened.
  await page.reload();
  await app.ready();
  await expect.poll(async () => (await names(page)).sort()).toEqual(['other.txt', 'util.js']);
  await row(page, 'util.js').click();
  await expect(title(page)).toHaveValue('util');
  await expect.poll(() => app.text()).toContain('hello');
});

test('the open text file takes the extension typed in the sidebar, and its title follows', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await importFile(app, text('main.py', 'print("hello")'));
  await waitForSaved(page, 'main.py');
  await app.menu('Window', 'Files Sidebar');
  await renameInSidebar(page, 'main.py', 'util.js');
  await waitForSaved(page, 'util.js');
  await expect.poll(() => names(page)).toEqual(['util.js']);
  await expect(title(page)).toHaveValue('util');
  await expect(page.locator('.wm-doctitle .wm-format-chip .wm-dropdown-name')).toHaveText('.js');
});

test('a Word document keeps .docx whatever is typed, and a text file is not made one', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await importFile(app, { name: 'Report.docx', buffer: buildDocx(['The report']) });
  await waitForSaved(page, 'Report.docx');
  await importFile(app, text('main.py', 'print("hello")'));
  await waitForSaved(page, 'main.py');
  await app.menu('Window', 'Files Sidebar');
  await renameInSidebar(page, '.docx', 'Budget.txt');
  await expect.poll(async () => (await names(page)).sort()).toEqual(['Budget.txt.docx', 'main.py']);
  await renameInSidebar(page, 'main.py', 'tool.docx');
  await expect.poll(async () => (await names(page)).sort()).toEqual(['Budget.txt.docx', 'tool.docx.py']);
});

test('a text file’s card on the Documents screen takes the extension typed', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  for (const file of [text('main.py', 'print("hello")'), text('other.txt', 'elsewhere')]) {
    await importFile(app, file);
    await waitForSaved(page, file.name);
  }
  await app.menu('File', 'Open…');
  const cards = page.locator('.wm-dashboard article.wm-card');
  const card = cards.filter({ hasText: 'main.py' });
  await card.hover();
  await card.getByRole('button', { name: 'Rename' }).click();
  await page.locator('.wm-dashboard .wm-card-name-input').fill('util.js');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cards.locator('.wm-card-name').allTextContents()).sort()).toEqual(['other.txt', 'util.js']);
});

test('an .xml that is a book keeps .xml, and one that is plain text takes the extension typed', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await page.evaluate(async () => {
    const vault = (window as unknown as { golem: { vault: { store(name: string, text: string): Promise<unknown> } } }).golem.vault;
    await vault.store('Book.xml', '<?xml version="1.0"?><book xmlns="http://docbook.org/ns/docbook"><title>Book</title><chapter><title>One</title><para>The words.</para></chapter></book>');
    await vault.store('data.xml', '<?xml version="1.0"?><data><row>1</row></data>');
  });
  await app.menu('Window', 'Files Sidebar');
  await expect.poll(async () => (await names(page)).sort()).toEqual(['Book.xml', 'data.xml']);
  await renameInSidebar(page, 'Book.xml', 'Book.md');
  await expect.poll(async () => (await names(page)).sort()).toEqual(['Book.md.xml', 'data.xml']);
  await renameInSidebar(page, 'data.xml', 'data.md');
  await expect.poll(async () => (await names(page)).sort()).toEqual(['Book.md.xml', 'data.md']);
  await row(page, 'Book.md.xml').click();
  await expect.poll(() => app.text()).toContain('The words.');
  expect(await app.text()).not.toContain('<para>');
});
