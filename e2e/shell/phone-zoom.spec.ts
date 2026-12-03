// On a phone the page fits the screen: Flow by default, and Print Layout zoomed out to the page's width (QA 6.09).

import { expect, test } from '../fixtures';
import { resize, zoom } from './helpers';

const PHONE = { width: 390, height: 844 };

const pageFits = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const g = window.golem as unknown as { state(): { viewMode: string } };
    const c = (window as unknown as { camera: { zoom: number } }).camera;
    return { view: g.state().viewMode, zoom: c.zoom };
  });

test('the welcome document on a phone opens readable, not at 100% running off the edge', async ({ app, page }) => {
  await page.setViewportSize(PHONE);
  await app.goto('?doc=welcome');
  await app.idle();
  const { view, zoom: z } = await pageFits(page);
  // Flow reflows the text to the screen; Print Layout must have zoomed out so the 8.5in page (816 CSS px at 100%) fits.
  if (view !== 'flow') expect(z * 816).toBeLessThanOrEqual(PHONE.width);
});

test('opened on a desktop first and then on a phone-sized window, the page still fits', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.idle();
  // Print Layout chosen for Word documents (so the phone doesn't start in Flow), and the document left at 100%.
  await app.run('view.flow');
  await app.idle();
  await app.run('view.print');
  await app.idle();
  expect(await zoom(page)).toBeGreaterThan(0.9);
  await resize(page, PHONE.width, PHONE.height);
  await page.reload();
  await app.ready();
  await app.idle();
  const { view, zoom: z } = await pageFits(page);
  expect(view).toBe('print');
  if (view !== 'flow') expect(z * 816).toBeLessThanOrEqual(PHONE.width);
});

test('a desktop window narrowed to a phone keeps the page in view', async ({ app, page }) => {
  await app.goto('?doc=welcome');
  await app.idle();
  await app.run('view.print');
  await app.idle();
  await resize(page, PHONE.width, PHONE.height);
  await app.idle();
  const { view, zoom: z } = await pageFits(page);
  if (view !== 'flow') expect(z * 816).toBeLessThanOrEqual(PHONE.width);
});
