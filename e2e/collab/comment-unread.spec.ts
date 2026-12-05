import { test, expect, type App } from '../fixtures';
import { documentWithComments, commentsTitle } from './helpers';

// Comments not seen yet: "New" on the comment, a count in the Comments pane's title, a dot on the margin marker, and Next going to
// them first; a thread counts as seen once it has been open in the pane, or its hover card up, for a second. The account's record
// is not wired in yet, so these use the one kept in memory (development only), which takes nobody's comments as the person's own.

async function withRecord(app: App): Promise<void> {
  await app.page.evaluate(() => (window as unknown as { useMemoryCommentRecord: () => void }).useMemoryCommentRecord());
}

test.describe('unread comments', () => {
  test('new comments say so; a thread open in the pane for a second counts as seen', async ({ app, page }) => {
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

  test('a quick pass over a marker does not count as seen', async ({ app, page }) => {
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
