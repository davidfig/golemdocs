// Every kind of file has the same File and Tools menus around what it can do: a workbook and a text file keep
// Version History and Trash in the group with Rename (not run into Print), and Tools still ends with Options (QA 6.04, 4.19).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, type App } from '../fixtures';
import { choose, openMenu } from './helpers';

async function importFile(app: App, file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const chooser = app.page.waitForEvent('filechooser');
  await choose(app, 'File', 'Import…');
  await (await chooser).setFiles(file);
}

/** The open drop-down's rows, split into its groups at each divider. */
const groups = (page: Page, title: string): Promise<string[][]> =>
  page.evaluate((title) => {
    const menu = [...document.querySelectorAll<HTMLElement>('.wm-menu[role=menu]')].find((m) => m.getAttribute('aria-label') === title);
    const out: string[][] = [[]];
    for (const child of menu?.children ?? []) {
      if (child.classList.contains('wm-sep')) out.push([]);
      else if (child.classList.contains('wm-item')) out[out.length - 1].push(child.querySelector('span.label')?.textContent ?? '');
    }
    return out;
  }, title);

async function menuGroups(app: App, title: string): Promise<string[][]> {
  await openMenu(app, title);
  const found = await groups(app.page, title);
  await app.page.keyboard.press('Escape');
  return found;
}

async function expectSameShell(app: App): Promise<void> {
  const file = await menuGroups(app, 'File');
  const renameGroup = file.find((g) => g.includes('Rename…'));
  expect(renameGroup, JSON.stringify(file)).toBeDefined();
  expect(renameGroup).toContain('Version History…');
  expect(renameGroup).toContain('Trash');
  expect(renameGroup).not.toContain('Print…');
  const tools = (await menuGroups(app, 'Tools')).flat();
  expect(tools.at(-1)).toBe('Options…');
}

test('a Word document: Rename, Version History and Trash share a group, and Tools ends with Options', async ({ app }) => {
  await app.blank();
  await expectSameShell(app);
});

test('a text file keeps Version History, Trash and Options', async ({ app }) => {
  await app.blank();
  await importFile(app, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('plain words') });
  await expect.poll(() => app.text(), { timeout: 20_000 }).toBe('plain words');
  await expectSameShell(app);
});

test('a workbook keeps Version History, Trash and Options', async ({ app, page }) => {
  await app.blank();
  await importFile(app, { name: 'lookup.xlsx', mimeType: 'application/octet-stream', buffer: readFileSync(resolve(process.cwd(), 'client/test/fixtures/sheets/oracle/lookup.xlsx')) });
  await expect.poll(() => page.evaluate(() => (window as unknown as { sheetEditor?: { state(): { loaded: boolean } | null } | null }).sheetEditor?.state()?.loaded ?? false), { timeout: 20_000 }).toBe(true);
  await expectSameShell(app);
  // The command works there too: Version History opens.
  await choose(app, 'File', 'Version History…');
  await expect(page.getByRole('dialog', { name: /Version History/ })).toBeVisible();
});
