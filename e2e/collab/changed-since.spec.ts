// What changed since the person last looked (docs/unread.md, "What changed"): a note saved from outside the app over a version they had
// seen keeps that version in the account, and opening the note shows the new text highlighted and says what is gone.

import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { newPerson, openCloud } from './helpers';
import { CLIENT_ORIGIN } from '../ports.ts';

/** A Markdown note saved straight to the account, as the vault sync saves an agent's edit. */
async function saveFromOutside(page: Page, name: string, markdown: string, id?: string, base?: number): Promise<{ id: string; updatedAt: number }> {
  const headers = { origin: CLIENT_ORIGIN };
  const response = id
    ? await page.request.put(`/api/documents/${id}?base=${base}`, { data: Buffer.from(markdown), headers })
    : await page.request.post(`/api/documents?name=${encodeURIComponent(name)}`, { data: Buffer.from(markdown), headers });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as { id: string; updatedAt: number };
}

/** The app looks for changes in the account when it comes back to the front: this plays that until `check` passes. */
async function untilLooked(page: Page, check: () => Promise<void>): Promise<void> {
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await check();
  }).toPass({ timeout: 20_000, intervals: [500, 1000] });
}

const files = (page: Page) => page.locator('.wm-files');
const fileRow = (page: Page, name: string) => files(page).getByRole('treeitem', { name: new RegExp(`^${name}`) });

const seenMark = async (page: Page, id: string) => ((await (await page.request.get('/api/seen')).json()) as { marks: Record<string, number> }).marks[id];

test('an outside edit to a note already read: its new text is highlighted, and what is gone is a click away', async ({ browser }) => {
  const person = await newPerson(browser, 'changed-since');
  const { page } = person;
  expect((await page.request.post('/api/seen', { data: {}, headers: { origin: CLIENT_ORIGIN } })).ok()).toBe(true);
  const first = await saveFromOutside(page, 'Plan.md', '# Plan\n\nPack the bags.\n\nBook the ferry.\n\nCall the hotel.\n');
  let app = await openCloud(page, first.id);
  await expect.poll(() => app.text()).toContain('Call the hotel.');
  // Opened, so read: no note about changes.
  await expect.poll(() => seenMark(page, first.id), { timeout: 15_000 }).toBe(first.updatedAt);
  const notice = page.getByRole('complementary', { name: 'What changed' });
  await expect(notice).toBeHidden();

  // An agent edits it while it isn't open.
  await app.blank();
  const second = await saveFromOutside(page, 'Plan.md', '# Plan\n\nPack the bags tonight.\n\nBook the ferry.\n\nRent a car at the port.\n', first.id, first.updatedAt);
  // The account kept the version last seen.
  const versions = (await (await page.request.get(`/api/documents/${first.id}/versions`)).json()) as { version: number }[];
  expect(versions.map((v) => v.version)).toContain(first.updatedAt);

  // Opened from the Files sidebar once it shows the note as unread, as the person would.
  if (!(await files(page).isVisible())) await app.menu('Window', 'Files Sidebar');
  await untilLooked(page, async () => expect(fileRow(page, 'Plan')).toHaveAttribute('aria-description', 'Unread'));
  await fileRow(page, 'Plan').click();
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('Rent a car at the port.');
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice).toContainText('2 changes are highlighted');
  await expect(notice).toContainText('1 passage was removed.');
  // The keyboard's way through the highlights: each is selected and read out, going round at the end.
  const next = notice.getByRole('button', { name: 'Next Change' });
  await next.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => app.selectedText()).toBe('tonight');
  await expect(page.locator('.wm-sr-only[role="status"]')).toHaveText('Change 1 of 2: tonight');
  await page.keyboard.press('Enter');
  await expect.poll(() => app.selectedText()).toBe('Rent a car at the port.');
  await notice.getByRole('button', { name: 'Previous Change' }).click();
  await expect.poll(() => app.selectedText()).toBe('tonight');
  await notice.getByRole('button', { name: 'Show Removed Text…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Removed Since You Last Looked' });
  await expect(dialog.getByRole('listitem')).toHaveText(['Call the hotel.']);
  await dialog.getByRole('button', { name: 'OK' }).click();
  await notice.getByRole('button', { name: 'Hide Changes' }).click();
  await expect(notice).toBeHidden();

  // Seen now: opening it again shows nothing new.
  await expect.poll(() => seenMark(page, first.id), { timeout: 15_000 }).toBe(second.updatedAt);
  await app.blank();
  app = await openCloud(page, first.id);
  await expect.poll(() => app.text()).toContain('Rent a car at the port.');
  await page.waitForTimeout(1500);
  await expect(notice).toBeHidden();
  await person.context.close();
});
