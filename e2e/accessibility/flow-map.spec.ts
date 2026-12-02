import { expect, test } from '../fixtures';
import { dropFile, text, waitForOpen } from '../files/helpers';

// Flow's map is one scroll bar for the document: named, reachable by keyboard, and moving the document with the keys.
test("Flow's map is a scroll bar the keyboard can move", async ({ app, page }) => {
  await page.setViewportSize({ width: 1400, height: 600 });
  await app.goto('?doc=welcome');
  await app.run('view.flow');
  await app.idle();
  await page.evaluate(() => window.golem.panes.show('pages'));
  await app.idle();
  const map = page.getByRole('scrollbar', { name: 'Document overview' });
  await expect(map).toBeVisible();
  await expect(map).toHaveAttribute('aria-orientation', 'vertical');
  await expect(map).toHaveAttribute('aria-valuenow', '0');
  // F6 reaches the map itself.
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

test('Tab in the Overview moves the focus on and types nothing into the document', async ({ app, page }) => {
  await page.setViewportSize({ width: 1400, height: 600 });
  await app.goto('?doc=welcome');
  await page.evaluate(() => window.golem.panes.show('pages'));
  await app.idle();
  const before = await app.text();
  // In Print Layout, from a page in the list.
  const first = page.getByRole('listbox', { name: 'Pages' }).getByRole('option').first();
  await first.focus();
  await page.keyboard.press('Tab');
  await expect(first).not.toBeFocused();
  await app.idle();
  expect(await app.text()).toBe(before);
  // In Flow, from the map.
  await app.run('view.flow');
  await app.idle();
  const map = page.getByRole('scrollbar', { name: 'Document overview' });
  await map.focus();
  await page.keyboard.press('Tab');
  await expect(map).not.toBeFocused();
  await app.idle();
  expect(await app.text()).toBe(before);
});

// A text file's map is the same kind of scroll bar, named for what it shows: F6 reaches it and the keys move the file.
test("a text file's map is a scroll bar the keyboard can move too", async ({ app, page }) => {
  await page.setViewportSize({ width: 1400, height: 600 });
  await app.goto('?doc=welcome');
  const lines = Array.from({ length: 2000 }, (_, i) => `Line ${i + 1} of the file`).join('\n');
  await dropFile(page, text('Keyboard map.txt', lines));
  await waitForOpen(app, 'Keyboard map.txt');
  await page.evaluate(() => window.golem.panes.show('pages'));
  await app.idle();
  const map = page.getByRole('scrollbar', { name: 'File overview' });
  await expect(map).toBeVisible();
  await expect(map).toHaveAttribute('aria-valuenow', '0');
  await app.focus();
  for (let i = 0; i < 12 && !(await map.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('F6');
  await expect(map).toBeFocused();
  await page.keyboard.press('End');
  await app.idle();
  await expect(map).toHaveAttribute('aria-valuenow', '100');
  await page.keyboard.press('Home');
  await app.idle();
  await expect(map).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('Escape');
  await expect(map).not.toBeFocused();
});
