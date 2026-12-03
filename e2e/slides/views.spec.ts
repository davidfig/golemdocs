// A deck's views (QA 4.14): the slides and the Slide Sorter. A document's views, ruler and formatting marks do nothing to
// a deck, so they are not offered; the status bar's Page Grid button is the Slide Sorter, and Print Layout the slides.

import type { Page } from '@playwright/test';
import { expect, test } from '../files/fixtures';
import { dropFile, fixture, waitForOpen } from '../files/helpers';

const sorter = (page: Page): Promise<boolean> => page.evaluate(() => (window as unknown as { slidesEditor: { state(): { sorter?: boolean } } }).slidesEditor.state().sorter ?? false);

test('a deck offers no ruler, formatting marks or document views; the status bar’s Page Grid is its Slide Sorter', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await dropFile(page, { ...fixture('slides/review.pptx'), name: 'review.pptx' });
  await waitForOpen(app, 'review.pptx');
  await page.getByRole('menubar').getByRole('menuitem', { name: 'View', exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Slide Sorter/ }).or(menu.getByRole('menuitem', { name: /^Slide Sorter/ })).first()).toBeVisible();
  for (const name of [/^Ruler/, /^Formatting Marks/, /^Flow/, /^Page Grid/, /^Print Layout/]) await expect(menu.getByRole('menuitemradio', { name }).or(menu.getByRole('menuitemcheckbox', { name }))).toHaveCount(0);
  await page.keyboard.press('Escape');
  await app.menu('View', 'Status Bar');
  const views = page.locator('#footer').getByRole('group', { name: 'Views' });
  await views.getByRole('button', { name: 'Page Grid', exact: true }).click();
  await expect.poll(() => sorter(page)).toBe(true);
  await expect(views.getByRole('button', { name: 'Page Grid', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await views.getByRole('button', { name: 'Print Layout', exact: true }).click();
  await expect.poll(() => sorter(page)).toBe(false);
});
