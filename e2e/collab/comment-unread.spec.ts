import type { Page } from '@playwright/test';
import { test, expect, type App } from '../fixtures';
import { CLIENT_ORIGIN } from '../ports.ts';
import { documentWithComments, commentsTitle, newPerson, openCloud } from './helpers';

// Comments not seen yet: "New" on the comment, a count in the Comments pane's title, a dot on the margin marker, and Next going to
// them first; a thread counts as seen once it has been open in the pane, or its hover card up, for a second. The UI tests below use
// the record kept in memory (development only, nobody's comments are the person's own); the last one uses the account's record.

async function withRecord(app: App): Promise<void> {
  await app.page.evaluate(() => (window as unknown as { useMemoryCommentRecord: () => void }).useMemoryCommentRecord());
}

test.describe('unread comments', () => {
  test('new comments say so; a thread open in the pane for a second counts as seen', { tag: '@heavy' }, async ({ app, page }) => {
    await documentWithComments(app, true);
    // Away from both comments' text, and no thread open, before the record comes in.
    await app.press('Home');
    for (let i = 0; i < 7; i++) await app.press('ArrowRight');
    await withRecord(app);
    await expect(commentsTitle(page)).toHaveText('Comments (2 · 2 new)');
    await expect(page.locator('.wm-comments .wm-comment-badge-new')).toHaveCount(2);
    // Next goes to the first new thread; after a second it is seen.
    await page.getByRole('button', { name: 'Next comment' }).click();
    await expect(page.locator('.wm-comments .wm-comment-active')).toContainText('note on alpha');
    await expect(commentsTitle(page)).toHaveText('Comments (2 · 1 new)', { timeout: 5000 });
    await expect(page.locator('.wm-comments .wm-comment').filter({ hasText: 'note on alpha' }).locator('.wm-comment-badge-new')).toHaveCount(0);
    // Next from there goes to the one still new.
    await page.getByRole('button', { name: 'Next comment' }).click();
    await expect(page.locator('.wm-comments .wm-comment-active')).toContainText('note on gamma');
    await expect(commentsTitle(page)).toHaveText('Comments (2)', { timeout: 5000 });
  });

  test('a marker with new comments has a dot and says so; its hover card shown for a second counts as seen', async ({ app, page }) => {
    await documentWithComments(app);
    await page.getByRole('button', { name: /^Close Comments/ }).first().click();
    await app.press('End');
    await withRecord(app);
    const marker = page.locator('.wm-comment-marker');
    await expect(marker).toHaveAccessibleName('1 comment, 1 new');
    await expect(marker).toHaveClass(/wm-comment-marker-unread/);
    await marker.hover();
    await expect(page.getByRole('tooltip').locator('.wm-comment-badge-new')).toHaveCount(1);
    await expect(marker).toHaveAccessibleName('1 comment', { timeout: 5000 });
    await expect(marker).not.toHaveClass(/wm-comment-marker-unread/);
  });

  test('a quick pass over a marker does not count as seen', { tag: '@heavy' }, async ({ app, page }) => {
    await documentWithComments(app);
    await page.getByRole('button', { name: /^Close Comments/ }).first().click();
    await app.press('End');
    await withRecord(app);
    const marker = page.locator('.wm-comment-marker');
    await marker.hover();
    await page.mouse.move(5, 5);
    await page.waitForTimeout(1500);
    await expect(marker).toHaveAccessibleName('1 comment, 1 new');
  });
});

/** A Markdown note saved straight to the account, as the vault sync saves an agent's edit. */
async function saveFromOutside(page: Page, name: string, markdown: string, id?: string, base?: number): Promise<{ id: string; updatedAt: number }> {
  const headers = { origin: CLIENT_ORIGIN };
  const response = id
    ? await page.request.put(`/api/documents/${id}?base=${base}`, { data: Buffer.from(markdown), headers })
    : await page.request.post(`/api/documents?name=${encodeURIComponent(name)}`, { data: Buffer.from(markdown), headers });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as { id: string; updatedAt: number };
}

test('the account’s record: an agent’s reply is new until looked at, on every visit, and its edited answer is new again', async ({ browser }) => {
  const person = await newPerson(browser, 'comment-unread');
  const { page } = person;
  // The account starts keeping what was seen.
  expect((await page.request.post('/api/seen', { data: {}, headers: { origin: CLIENT_ORIGIN } })).ok()).toBe(true);
  const asked = '2026-01-01T10:00:00Z';
  const note = (reply: string, at: string) =>
    `# Trip\n\nWe should {==book the ferry==}{>>@${person.name} (${asked}): @ai what are the times?<<}{>>↳ @Claude (${at}): ${reply}<<} early.\n`;
  const doc = await saveFromOutside(page, 'Trip.md', note('On it.', new Date().toISOString()));

  let app = await openCloud(page, doc.id);
  await expect.poll(() => app.text()).toContain('We should book the ferry early.');
  // The person's own question is not new; the agent's reply is.
  await expect(commentsTitle(page)).toHaveText('Comments (2 · 1 new)', { timeout: 15_000 });
  // Opening the document is not looking at the comment: still new after a reload.
  await page.waitForTimeout(1500);
  app = await openCloud(page, doc.id);
  await expect(commentsTitle(page)).toHaveText('Comments (2 · 1 new)', { timeout: 15_000 });

  await page.getByRole('button', { name: 'Next comment' }).click();
  await expect(commentsTitle(page)).toHaveText('Comments (2)', { timeout: 5000 });
  // Kept in the account: seen on the next visit too.
  await expect.poll(async () => ((await (await page.request.get(`/api/seen/comments?doc=${doc.id}`)).json()) as { keys: string[] }).keys.length, { timeout: 10_000 }).toBeGreaterThan(0);
  app = await openCloud(page, doc.id);
  await expect.poll(() => app.text()).toContain('We should book the ferry early.');
  await page.waitForTimeout(1500);
  await expect(commentsTitle(page)).toHaveText('Comments (2)');

  // The agent turns "On it." into its answer while the note is open (it arrives through the document's room): new again.
  const listed = ((await (await page.request.get('/api/documents')).json()) as { id: string; updatedAt: number }[]).find((d) => d.id === doc.id)!;
  await saveFromOutside(page, 'Trip.md', note('Ferries leave at 7:30 and 11:00.', new Date().toISOString()), doc.id, listed.updatedAt);
  await expect.poll(() => page.evaluate(() => (window as unknown as { golem: { doc: { markdown(): Promise<string> } } }).golem.doc.markdown()), { timeout: 15_000 }).toContain('Ferries leave at 7:30');
  await expect(commentsTitle(page)).toHaveText('Comments (2 · 1 new)', { timeout: 15_000 });
  await person.context.close();
});
