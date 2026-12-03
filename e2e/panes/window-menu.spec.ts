// The Window menu ticks only the panes on the screen, and greys out the ones with nothing to show for this document
// (Comments with no comments, Layers outside a picture or drawing) rather than ticking them and doing nothing (QA 6.03).

import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures';
import { documentWithComments } from '../collab/helpers';
import { menuRow, openMenu } from '../shell/helpers';

const visible = (page: Page, kind: string): Promise<boolean> => page.evaluate((k) => window.golem.panes.list().some((p) => p.id === k && p.visible), kind);

test('Comments and Layers are neither ticked nor clickable when the document has none', async ({ app, page }) => {
  await app.blank();
  expect(await visible(page, 'comments')).toBe(false);
  expect(await visible(page, 'layers')).toBe(false);
  await openMenu(app, 'Window');
  for (const label of ['Comments', 'Layers']) {
    const row = menuRow(page, label);
    await expect(row).toHaveAttribute('aria-checked', 'false');
    await expect(row).toHaveAttribute('aria-disabled', 'true');
  }
  await page.keyboard.press('Escape');
});

test('Comments is ticked once the document has a comment and its pane shows', async ({ app, page }) => {
  await documentWithComments(app);
  await expect.poll(() => visible(page, 'comments'), { timeout: 10_000 }).toBe(true);
  await openMenu(app, 'Window');
  await expect(menuRow(page, 'Comments')).toHaveAttribute('aria-checked', 'true');
  await expect(menuRow(page, 'Comments')).toHaveAttribute('aria-disabled', 'false');
  // Clicking it hides the pane, and the tick goes with it.
  await menuRow(page, 'Comments').click();
  await expect.poll(() => visible(page, 'comments')).toBe(false);
  await openMenu(app, 'Window');
  await expect(menuRow(page, 'Comments')).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
});
