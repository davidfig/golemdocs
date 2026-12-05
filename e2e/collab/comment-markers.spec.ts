import { test, expect } from '../fixtures';
import { addComment, documentWithComments, selectForward } from './helpers';

// With the Comments pane closed, a marker beside each commented line shows the thread when pointed at, and opens it in the pane when clicked.

const markers = (page: import('@playwright/test').Page) => page.locator('.wm-comment-marker');
const hoverCard = (page: import('@playwright/test').Page) => page.getByRole('tooltip');
/** How many rectangles mark the text of the thread being looked at (the canvas can't be read). */
const strongMarks = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { selectionState: { strongCommentMarks: number } }).selectionState.strongCommentMarks);

test.describe('comment markers', () => {
  test('hidden while the Comments pane is open; shown in the margin once it is closed', async ({ app, page }) => {
    await documentWithComments(app);
    await expect(markers(page)).toBeHidden();
    await page.getByRole('button', { name: /^Close Comments/ }).first().click();
    await expect(markers(page)).toHaveCount(1);
    await expect(markers(page)).toBeVisible();
    await expect(markers(page)).toHaveAccessibleName('1 comment');
  });

  test('pointing at a marker shows its thread; clicking it opens the Comments pane on it', async ({ app, page }) => {
    await documentWithComments(app);
    await page.getByRole('button', { name: /^Close Comments/ }).first().click();
    await markers(page).hover();
    await expect(hoverCard(page)).toBeVisible();
    await expect(hoverCard(page)).toContainText('note on alpha');
    await page.mouse.move(5, 5);
    await expect(hoverCard(page)).toBeHidden();
    await markers(page).click();
    await expect(page.locator('.wm-comments')).toBeVisible();
    await expect(page.locator('.wm-comments .wm-comment-active')).toContainText('note on alpha');
    await expect(markers(page)).toBeHidden();
  });

  test('pointing at a marker draws its thread’s text stronger, until the pointer leaves', async ({ app, page }) => {
    await documentWithComments(app, true);
    await page.getByRole('button', { name: /^Close Comments/ }).first().click();
    // Away from both comments' text, so neither is the active thread.
    await app.press('Home');
    await app.press('ArrowRight');
    await app.press('ArrowRight');
    await app.press('ArrowRight');
    await app.press('ArrowRight');
    await app.press('ArrowRight');
    await app.press('ArrowRight');
    await app.press('ArrowRight');
    await expect.poll(() => strongMarks(page)).toBe(0);
    await markers(page).first().hover();
    await expect.poll(() => strongMarks(page)).toBe(1);
    await page.mouse.move(5, 5);
    await expect.poll(() => strongMarks(page)).toBe(0);
  });

  test('a thread open in the pane: its text is drawn stronger, and a line joins its card to it', async ({ app, page }) => {
    await documentWithComments(app, true);
    await page.locator('.wm-comments .wm-comment').filter({ hasText: 'note on gamma' }).click();
    await expect.poll(() => strongMarks(page)).toBe(1);
    await expect(page.locator('.wm-comment-connector')).toBeVisible();
    // The line ends at the open card.
    const card = (await page.locator('.wm-comments .wm-comment-active').boundingBox())!;
    const points = (await page.locator('.wm-comment-connector polyline').getAttribute('points'))!.split(' ').map((p) => p.split(',').map(Number));
    expect(Math.abs(points[points.length - 1][0] - card.x)).toBeLessThan(2);
    // Closing the pane takes the line away.
    await page.getByRole('button', { name: /^Close Comments/ }).first().click();
    await expect(page.locator('.wm-comment-connector')).toBeHidden();
  });

  test('links in a comment: a [[wikilink]] opens the document it names, a web address is a link; in the pane and the hover card', async ({ app, page }) => {
    await app.blank();
    await app.type('alpha beta');
    await app.press('Home');
    await selectForward(app, 5);
    await addComment(app, 'Done. Full note: [[Missing Note]], source https://example.com/a.');
    const card = page.locator('.wm-comments .wm-comment').filter({ hasText: 'Full note' });
    await expect(card.getByRole('link', { name: 'Missing Note' })).toHaveAttribute('href', 'doc:Missing Note');
    await expect(card.getByRole('link', { name: 'https://example.com/a' })).toHaveAttribute('href', 'https://example.com/a');
    // The hover card has the same links.
    await page.getByRole('button', { name: /^Close Comments/ }).first().click();
    await markers(page).hover();
    await expect(hoverCard(page).getByRole('link', { name: 'Missing Note' })).toBeVisible();
    // Following it asks, as a document's link does, whether to make the note that isn't there.
    await hoverCard(page).getByRole('link', { name: 'Missing Note' }).click();
    const ask = page.locator('dialog.wm-dialog', { hasText: 'Document not found' });
    await expect(ask).toContainText('“Missing Note”');
    await ask.getByRole('button', { name: 'Cancel' }).click();
  });

  test('the right-click menu shows Comment with its shortcut', async ({ app, page }) => {
    await app.blank();
    await app.type('alpha beta');
    const box = (await app.canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width / 3, box.y + box.height / 3, { button: 'right' });
    const row = page.getByRole('menu', { name: 'Edit' }).first().getByRole('menuitem', { name: 'Comment', exact: true });
    await expect(row.locator('.wm-shortcut')).toHaveText(/M$/);
  });
});
