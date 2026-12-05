// What changed since the person last looked (docs/unread.md): the note's controls have names and roles, and F6 reaches it.

import { test, expect } from '../fixtures';
import { newPerson, openCloud } from '../collab/helpers';
import { CLIENT_ORIGIN } from '../ports.ts';

test('the note about what changed is reachable with F6 and its buttons are named', async ({ browser }) => {
  const person = await newPerson(browser, 'changed-since-a11y');
  const { page } = person;
  const headers = { origin: CLIENT_ORIGIN };
  expect((await page.request.post('/api/seen', { data: {}, headers })).ok()).toBe(true);
  const first = (await (await page.request.post('/api/documents?name=Note.md', { data: Buffer.from('# Note\n\nOne line.\n'), headers })).json()) as { id: string; updatedAt: number };
  const app = await openCloud(page, first.id);
  await expect.poll(() => app.text()).toContain('One line.');
  await expect.poll(async () => ((await (await page.request.get('/api/seen')).json()) as { marks: Record<string, number> }).marks[first.id], { timeout: 15_000 }).toBe(first.updatedAt);
  await app.blank();
  expect((await page.request.put(`/api/documents/${first.id}?base=${first.updatedAt}`, { data: Buffer.from('# Note\n\nOne line.\n\nA second line.\n'), headers })).ok()).toBe(true);
  // Opened from the Files sidebar once it shows the note as unread, as the person would.
  const files = page.locator('.wm-files');
  const row = files.getByRole('treeitem', { name: /^Note/ });
  if (!(await files.isVisible())) await app.menu('Window', 'Files Sidebar');
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(row).toHaveAttribute('aria-description', 'Unread');
  }).toPass({ timeout: 20_000, intervals: [500, 1000] });
  // Marked unread by hand on top (as a comment not seen yet holds it): the version last seen is still what it is compared with.
  expect((await page.request.post('/api/seen', { data: { unread: [first.id] }, headers })).ok()).toBe(true);
  await row.click();
  await expect.poll(() => app.text(), { timeout: 15_000 }).toContain('A second line.');
  const notice = page.getByRole('complementary', { name: 'What changed' });
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice).toContainText('Since you last looked, 1 section changed.');
  for (const name of ['Previous Change', 'Next Change', 'Review Changes…', 'Hide Changes']) await expect(notice.getByRole('button', { name })).toBeVisible();
  await expect(async () => {
    await page.keyboard.press('F6');
    expect(await notice.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }).toPass({ timeout: 10_000 });
  // From the keyboard: Next reads the section out, and Review Changes… opens the copy, which Escape closes, giving the focus back.
  await notice.getByRole('button', { name: 'Next Change' }).press('Enter');
  await expect(page.locator('.wm-sr-only[role="status"]')).toHaveText('1 of 1. New: A second line.');
  const review = notice.getByRole('button', { name: 'Review Changes…' });
  await review.press('Enter');
  const dialog = page.getByRole('dialog', { name: /^Changes in Note/ });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(review).toBeFocused();
  await page.keyboard.press('Escape');
  await person.context.close();
});
