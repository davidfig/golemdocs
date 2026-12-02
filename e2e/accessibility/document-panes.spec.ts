// Several document panes from the keyboard and to a screen reader (docs/panes-stage-4.md, step 12): Split Right is in the Window
// menu, a document pane other than the first is a region named after its document, F6 reaches it and gives it the keyboard, and
// typing goes to the document in the pane with the keyboard.

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';

const documentPanes = (page: Page) => page.evaluate(() => window.golem.panes.list().filter((p) => p.kind === 'document'));
const said = (page: Page) => page.locator('.wm-sr-only[aria-live="polite"]');

test.describe('Several document panes', () => {
  test('a second document pane is a region named after its document, and F6 gives it the keyboard', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.focus();
    // From the keyboard: Window › Split Right, which says it opened a pane.
    await app.menu('Window', 'Split Right');
    await expect(said(page)).toContainText('Document');
    await expect.poll(async () => (await documentPanes(page)).length).toBe(2);
    await page.evaluate(() => window.golem.doc.open('changelog'));
    await app.idle();
    // The first pane is the page's main landmark; the second a region with its document's name.
    const second = page.getByRole('region', { name: 'What’s New in Golem Docs' });
    await expect(second).toBeVisible();
    await expect(page.getByRole('region', { name: 'Welcome to Golem Docs' })).toHaveCount(0);

    // The first pane has the keyboard again; F6 goes round to the second pane, which then has it.
    const first = (await documentPanes(page))[0]!;
    await page.evaluate((id) => window.golem.panes.focus(id), first.id);
    await expect.poll(async () => (await documentPanes(page))[0]!.active).toBe(true);
    let reached = false;
    for (let i = 0; i < 16 && !reached; i++) {
      await page.keyboard.press('F6');
      reached = await second.evaluate((el) => el.contains(document.activeElement));
    }
    expect(reached).toBe(true);
    await expect.poll(async () => (await documentPanes(page))[1]!.active).toBe(true);
    await expect(page).toHaveTitle(/^What’s New/);
    // Seen too: the header of the pane with the keyboard is marked (tinted, with a line along its bottom), and only that one.
    await expect(page.locator('.wm-pane-header.wm-pane-active')).toHaveCount(1);
    await expect(page.locator('.wm-pane-header.wm-pane-active')).toContainText('What’s New in Golem Docs');
  });

  test('typing goes to the document in the pane with the keyboard, and golem.doc.in reads each pane’s own', async ({ app, page }) => {
    await app.goto('?doc=welcome');
    await app.blank();
    await app.type('Left pane words');
    await app.menu('Window', 'Split Right');
    await expect.poll(async () => (await documentPanes(page)).length).toBe(2);
    await page.evaluate(() => window.golem.doc.open('welcome'));
    await app.idle();
    const [left, right] = await documentPanes(page);
    // The new pane has the keyboard: what is typed goes in its document only.
    await app.type('Right pane words ');
    await app.idle();
    const textIn = (id: string) => page.evaluate((pane) => window.golem.doc.in(pane).text(), id);
    expect(await textIn(right!.id)).toContain('Right pane words');
    expect(await textIn(left!.id)).toContain('Left pane words');
    expect(await textIn(left!.id)).not.toContain('Right pane words');
  });
});
