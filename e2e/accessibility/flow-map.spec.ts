import { expect, test } from '../fixtures';

// Flow's map is one scroll bar for the document: named, reachable by keyboard, and moving the document with the keys.
test("Flow's map is a scroll bar the keyboard can move", async ({ app, page }) => {
  await page.setViewportSize({ width: 1400, height: 600 });
  await app.goto('?doc=welcome');
  await app.run('view.flow');
  await app.idle();
  if (!(await page.locator('.wm-pages').isVisible())) await app.press('Alt+p');
  const map = page.getByRole('scrollbar', { name: 'Document map' });
  await expect(map).toBeVisible();
  await expect(map).toHaveAttribute('aria-orientation', 'vertical');
  await expect(map).toHaveAttribute('aria-valuenow', '0');
  // F6 reaches the map itself (not the panel's Close button).
  await app.focus();
  for (let i = 0; i < 12 && !(await map.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('F6');
  await expect(map).toBeFocused();
  await page.keyboard.press('End');
  await app.idle();
  await expect(map).toHaveAttribute('aria-valuenow', '100');
  await page.keyboard.press('PageUp');
  await app.idle();
  await expect.poll(async () => Number(await map.getAttribute('aria-valuenow'))).toBeLessThan(100);
  await page.keyboard.press('Home');
  await app.idle();
  await expect(map).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('ArrowDown');
  await app.idle();
  await expect.poll(async () => Number(await map.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
  // Escape gives the keyboard back to the document.
  await page.keyboard.press('Escape');
  await expect(map).not.toBeFocused();
});

test("Tab in the pages panel moves the focus on and types nothing into the document", async ({ app, page }) => {
  await page.setViewportSize({ width: 1400, height: 600 });
  await app.goto('?doc=welcome');
  await app.run('view.flow');
  await app.idle();
  if (!(await page.locator('.wm-pages').isVisible())) await app.press('Alt+p');
  const before = await app.text();
  await page.getByRole('complementary', { name: 'Map' }).getByRole('button', { name: 'Close' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('scrollbar', { name: 'Document map' })).toBeFocused();
  await app.idle();
  expect(await app.text()).toBe(before);
});
