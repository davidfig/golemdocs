// A document made with New is in the Files sidebar from the start: it is stored as it opens, not once typing pauses.

import type { Page } from '@playwright/test';
import { expect, test, type App } from './fixtures';
import { waitForSaved } from './helpers';
import { newPerson, openCloud, roomOf, signInAs, waitForCloudDoc } from '../collab/helpers';

/** New ▸ the type `option`, from the list beside the toolbar's New. */
async function newOfType(page: Page, search: string, option: string): Promise<void> {
  await page.getByRole('button', { name: 'New options' }).click();
  await page.getByRole('searchbox', { name: 'Search types' }).fill(search);
  await page.getByRole('option', { name: option }).click();
}

for (const [search, option, ext] of [
  ['docx', 'Word Document (.docx)', '.docx'],
  ['markdown', 'Markdown (.md)', '.md'],
  ['txt', 'Plain Text (.txt)', '.txt'],
  ['xlsx', 'Excel Workbook (.xlsx)', '.xlsx'],
] as const)
  test(`New › ${ext} is listed while it is still being typed in, once, and keeps what was typed`, async ({ app, page }) => {
    await app.blank();
    await page.evaluate(() => window.golem.panes.show('files'));
    await app.type('before');
    await waitForSaved(page);
    const rows = page.locator('.wm-files .wm-files-file');
    await expect(rows).toHaveCount(1);
    await newOfType(page, search, option);
    // Typed without a pause as long as a save waits for: nothing but New itself saves it.
    const typed = page.keyboard.type('one two three four five six seven eight nine ten', { delay: 90 });
    await expect(page).toHaveTitle(/^Document2/, { timeout: 10_000 });
    await expect(rows.filter({ hasText: `Document2${ext}` })).toHaveCount(1, { timeout: 900 });
    await typed;
    if (ext === '.xlsx') await page.keyboard.press('Enter');
    await waitForSaved(page);
    await expect(rows).toHaveCount(2);
    await page.reload();
    await app.ready();
    await app.idle();
    if (ext === '.xlsx') {
      const a1 = () => page.evaluate(async () => (await (window as unknown as { sheetEditor: { cell(r: number, c: number): Promise<{ input: string } | null> } }).sheetEditor.cell(0, 0))?.input);
      await expect.poll(() => a1().catch(() => undefined), { timeout: 10_000 }).toContain('nine ten');
    } else expect(await app.text()).toContain('one two three four five six seven eight nine ten');
  });

for (const [search, option, ext] of [
  ['png', 'PNG Image (.png)', '.png'],
  ['svg', 'SVG Drawing (.svg)', '.svg'],
] as const)
  test(`New › ${ext} is listed as soon as it is open, once, and opens again`, async ({ app, page }) => {
    await app.blank();
    await page.evaluate(() => window.golem.panes.show('files'));
    await app.type('before');
    await waitForSaved(page);
    const rows = page.locator('.wm-files .wm-files-file');
    // When the title first says it is open, and when it is first listed.
    await page.evaluate((ext) => {
      const seen = window as unknown as { opened?: number; listed?: number };
      setInterval(() => {
        if (new RegExp(`^Document2\\${ext}|^Document2 `).test(document.title) && document.querySelector('.wm-loading:not([hidden])') === null) seen.opened ??= performance.now();
        if ([...document.querySelectorAll('.wm-files .wm-files-file')].some((row) => row.textContent?.includes(`Document2${ext}`))) seen.listed ??= performance.now();
      }, 10);
    }, ext);
    await newOfType(page, search, option);
    await expect(rows.filter({ hasText: `Document2${ext}` })).toHaveCount(1);
    const { opened, listed } = await page.evaluate(() => {
      const { opened, listed } = window as unknown as { opened: number; listed: number };
      return { opened, listed };
    });
    expect(listed - opened).toBeLessThan(700);
    await waitForSaved(page, `Document2${ext}`);
    await expect(rows).toHaveCount(2);
    await page.reload();
    await app.ready();
    await app.idle();
    await expect(page).toHaveTitle(new RegExp(`^Document2\\${ext}`));
    await expect(rows).toHaveCount(2);
  });

test('the blank a new document is listed with is not kept as a version of it: the first is what was first typed', async ({ app, page }) => {
  await app.blank();
  await app.type('first draft');
  await waitForSaved(page);
  await app.type(' and more');
  const versions = page.locator('.wm-history-row');
  await expect(async () => {
    await app.menu('File', 'Version History');
    await expect(versions.first()).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
  await expect(versions).toHaveCount(1);
  await versions.first().getByRole('button', { name: 'Open as New Document' }).click();
  await expect.poll(() => app.text(), { timeout: 20_000 }).toBe('first draft');
});

/** How many versions this browser keeps of the open document. */
const versionsHere = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const id = new URLSearchParams(location.search).get('doc')!.replace('local:', '');
        const opening = indexedDB.open('word');
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const asked = opening.result.transaction('history').objectStore('history').get(id);
          asked.onsuccess = () => {
            opening.result.close();
            resolve(((asked.result as unknown[] | undefined) ?? []).length);
          };
        };
      }),
  );

/** How the open document is marked in this browser's store (`SavedInfo.blank`), its name and its size. */
const stored = (page: Page): Promise<{ name: string; blank?: string; size: number } | null> =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const id = (new URLSearchParams(location.search).get('doc') ?? '').replace('local:', '');
        const opening = indexedDB.open('word');
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const asked = opening.result.transaction('meta').objectStore('meta').get(id);
          asked.onsuccess = () => {
            opening.result.close();
            const info = asked.result as { name: string; blank?: string; size: number } | undefined;
            resolve(info ? { name: info.name, blank: info.blank, size: info.size } : null);
          };
        };
      }),
  );

/** Types, and waits until that is what is stored: a save of something that is no blank. */
async function typeFirst(app: App, page: Page, text: string): Promise<void> {
  await app.type(text);
  await expect.poll(async () => { const now = await stored(page); return now !== null && now.blank === undefined; }, { timeout: 15_000 }).toBe(true);
}

for (const [search, option] of [
  ['docx', 'Word Document (.docx)'],
  ['markdown', 'Markdown (.md)'],
  ['txt', 'Plain Text (.txt)'],
  ['xlsx', 'Excel Workbook (.xlsx)'],
] as const)
  test(`${option} left alone, saved blank, and only then typed in: the blank is no version of it`, async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await newOfType(page, search, option);
    await expect.poll(async () => (await stored(page))?.blank, { timeout: 15_000 }).toBe('saved');
    await app.idle();
    await page.keyboard.type('first');
    await page.keyboard.press('Enter');
    await expect.poll(async () => { const now = await stored(page); return now !== null && now.blank === undefined; }, { timeout: 15_000 }).toBe(true);
    expect(await versionsHere(page)).toBe(0);
  });

test('converted straight after New: the blank is no version of what it became', async ({ app, page }) => {
  await app.blank();
  await expect.poll(async () => (await stored(page))?.blank, { intervals: [20] }).toBe('listed');
  await app.run('file.convertTo.md');
  await expect(page).toHaveTitle(/\.md/, { timeout: 10_000 });
  await app.idle();
  expect(await versionsHere(page)).toBe(0);
  await typeFirst(app, page, 'first');
  expect(await versionsHere(page)).toBe(0);
});

test('renamed before anything is typed: the blank is no version of it', async ({ app, page }) => {
  await app.blank();
  await page.getByRole('textbox', { name: 'Document name' }).fill('Plan');
  await page.keyboard.press('Enter');
  await waitForSaved(page, 'Plan.docx');
  expect((await stored(page))?.blank).toBe('saved');
  await app.focus();
  await typeFirst(app, page, 'first');
  expect(await versionsHere(page)).toBe(0);
});

for (const [search, option] of [
  ['odt', 'OpenDocument Text (.odt)'],
  ['docx', 'Word Document (.docx)'],
] as const)
  test(`${option} made, reloaded and renamed before anything is typed: the blank is no version of it`, async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await newOfType(page, search, option);
    await expect.poll(async () => (await stored(page))?.blank, { timeout: 15_000 }).toBe('saved');
    if (search === 'docx') {
      await page.reload();
      await app.ready();
    }
    await app.idle();
    await page.getByRole('textbox', { name: 'Document name' }).fill('Plan');
    await page.keyboard.press('Enter');
    await expect(page).toHaveTitle(/^Plan/);
    await waitForSaved(page, 'Plan.*');
    expect((await stored(page))?.blank).toBe('saved');
    await app.focus();
    await typeFirst(app, page, 'first');
    expect(await versionsHere(page)).toBe(0);
  });

for (const typed of [true, false])
  test(`a new document ${typed ? 'with words in it' : 'still blank'}, converted to a picture: the picture is ${typed ? 'no blank' : 'one'}`, async ({ app, page }) => {
    await app.blank();
    if (typed) await typeFirst(app, page, 'real words');
    else await expect.poll(async () => (await stored(page))?.blank, { timeout: 15_000 }).toBe('saved');
    await app.menu('File', 'Convert To', 'PNG Image (.png)');
    await expect(page).toHaveTitle(/\.png|^Document\d+ /, { timeout: 15_000 });
    await waitForSaved(page, '.*\\.png');
    expect((await stored(page))?.blank).toBe(typed ? undefined : 'saved');
  });

test('reloaded before its first save: the words come back, and the blank is no version of it', async ({ app, page }) => {
  await app.blank();
  await expect.poll(async () => (await stored(page))?.blank, { intervals: [20] }).toBe('listed');
  await app.type('kept');
  // Its edits are noted as they are made (docs/edit-journal.md), a moment after the key.
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((key) => key.includes('journal'))), { intervals: [10] }).toBe(true);
  expect((await stored(page))?.blank).toBe('listed'); // not saved yet, or this test shows nothing
  await page.reload();
  await app.ready();
  await expect.poll(() => app.text()).toContain('ke');
  await typeFirst(app, page, ' more');
  expect(await versionsHere(page)).toBe(0);
});

test('signed in, a sync just after New sends no blank; the account keeps none as a version either', async ({ browser }) => {
  const { app, page, context } = await newPerson(browser);
  await app.blank();
  const made: number[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/api\/documents(\/batch)?(\?|$)/.test(r.url())) made.push(Date.now());
  });
  await expect.poll(async () => (await stored(page))?.blank, { intervals: [20] }).toBe('listed');
  // Typed without a pause while the connection comes back again and again: each time, what the account hasn't got is sent.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.type('ab ', { delay: 60 });
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
  }
  expect(made).toEqual([]);
  const doc = await waitForCloudDoc(page);
  // A second one, blank when it is uploaded.
  await app.menu('File', 'New');
  const blank = await waitForCloudDoc(page, (docs) => docs.find((d) => d.id !== doc.id));
  await app.idle();
  await app.type('first');
  await expect.poll(async () => (await waitForCloudDoc(page, (docs) => docs.find((d) => d.id === blank.id))).updatedAt, { timeout: 20_000 }).toBeGreaterThan(blank.updatedAt);
  expect(await (await page.request.get(`/api/documents/${blank.id}/versions`)).json()).toEqual([]);
  await context.close();
});

test('a blank opened again while another device types in it: what comes from there is no blank', async ({ browser }) => {
  const { app, page, context, email } = await newPerson(browser);
  await app.blank();
  // Renamed, still blank: saved and uploaded.
  await page.getByRole('textbox', { name: 'Document name' }).fill('Plan');
  await page.keyboard.press('Enter');
  const cloud = await waitForCloudDoc(page, (docs) => docs.find((d) => d.name.startsWith('Plan')));
  await expect.poll(async () => (await stored(page))?.blank).toBe('saved');
  const url = page.url();
  await app.goto('?doc=welcome');
  const other = await browser.newContext();
  await signInAs(other, email);
  const b = await openCloud(await other.newPage(), cloud.id);
  await b.type('words from the other device');
  await page.goto(url);
  await app.ready();
  await expect.poll(() => app.text(), { timeout: 30_000 }).toContain('words from the other device');
  await expect.poll(async () => (await roomOf(page))?.people.length ?? 0, { timeout: 30_000 }).toBe(2);
  await page.getByRole('textbox', { name: 'Document name' }).fill('Plan B');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await stored(page))?.name, { timeout: 20_000 }).toMatch(/^Plan B/);
  expect((await stored(page))?.blank).toBe(undefined);
  await other.close();
  await context.close();
});

for (const [search, option] of [
  ['txt', 'Plain Text (.txt)'],
  ['xlsx', 'Excel Workbook (.xlsx)'],
] as const)
  test(`${option} left blank and converted to Word: the blank is no version of it`, async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await newOfType(page, search, option);
    await expect.poll(async () => (await stored(page))?.blank, { timeout: 15_000 }).toBe('saved');
    // Stored a moment before it opens: until then the menus are those of the Word blank it is made from.
    await expect.poll(() => page.evaluate(() => window.golem.state().kind as string)).not.toBe('docx');
    await app.idle();
    await app.menu('File', 'Convert To', 'Word Document (.docx)');
    await expect.poll(async () => (await stored(page))?.name, { timeout: 15_000 }).toMatch(/\.docx$/);
    expect((await stored(page))?.blank).toBe('saved');
  });
